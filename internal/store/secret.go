package store

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/zalando/go-keyring"
)

const (
	keyringService = "AgentMux"
	keyringUser    = "master-key"
	masterKeyFile  = "master.key"
)

// Cipher protects SSH credentials, room history, collaboration and knowledge.
type Cipher struct {
	aead cipher.AEAD
	// FellBackToFile reports file-based key storage. This also applies to
	// independent restore profiles, even when the OS keychain is available.
	FellBackToFile bool
}

// NewCipher derives an AES-256-GCM cipher from a 32 byte master key.
func NewCipher(key []byte) (*Cipher, error) {
	if len(key) != 32 {
		return nil, fmt.Errorf("master key must be 32 bytes, got %d", len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Cipher{aead: aead}, nil
}

// Seal returns nonce||ciphertext. An empty plaintext seals to nil so callers can
// treat "no secret" and "empty secret" identically.
func (c *Cipher) Seal(plain string) ([]byte, error) {
	if plain == "" {
		return nil, nil
	}
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return c.aead.Seal(nonce, nonce, []byte(plain), nil), nil
}

// Open reverses Seal.
func (c *Cipher) Open(blob []byte) (string, error) {
	if len(blob) == 0 {
		return "", nil
	}
	ns := c.aead.NonceSize()
	if len(blob) < ns {
		return "", errors.New("ciphertext too short")
	}
	out, err := c.aead.Open(nil, blob[:ns], blob[ns:], nil)
	if err != nil {
		return "", fmt.Errorf("decrypt failed (master key changed?): %w", err)
	}
	return string(out), nil
}

// Only these columns are sealed with Store.cipher. Startup samples and
// full backup checks use the same list. The last field identifies tables
// with a two-part primary key instead of rowid.
var protectedColumns = []struct{ table, columns, secondKey string }{
	{"servers", "secret_password secret_passphrase", ""},
	{"room_directory", "payload", ""},
	{"room_plugins", "payload", ""},
	{"room_messages", "body sticker reactions", ""},
	{"room_file_chunks", "data", "number"},
	{"room_artwork", "image", ""},
	{"team_runs", "goal payload room_reply", ""},
	{"room_workflows", "payload", ""},
	{"knowledge_files", "metadata", ""},
	{"knowledge_chunks", "body vector", "number"},
	{"knowledge_index", "postings", "bucket"},
}

// Read at most one sealed value from each end of each table. This catches
// a switch of key providers without decrypting entire histories on startup.
// Use only columns present before migrations. SQL identifiers always come
// from protectedColumns, never from the input database.
func keySamples(db *sql.DB) ([][]byte, error) {
	rows, err := db.Query("SELECT m.name, c.name FROM sqlite_schema m JOIN pragma_table_info(m.name) c WHERE m.type='table'")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	present := map[string]bool{}
	for rows.Next() {
		var table, column string
		if err := rows.Scan(&table, &column); err != nil {
			return nil, err
		}
		present[table+"."+column] = true
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var samples [][]byte
	for _, target := range protectedColumns {
		var expr string
		for _, col := range strings.Fields(target.columns) {
			if present[target.table+"."+col] {
				expr += " WHEN length(" + col + ")>0 THEN " + col
			}
		}
		if expr == "" {
			continue
		}
		order := []string{"rowid", "rowid DESC"}
		if target.secondKey != "" {
			order = []string{"file_id," + target.secondKey, "file_id DESC," + target.secondKey + " DESC"}
		}
		for _, by := range order {
			var b []byte
			query := "SELECT CASE" + expr + " END AS sample FROM " + target.table + " WHERE sample IS NOT NULL ORDER BY " + by + " LIMIT 1"
			err := db.QueryRow(query).Scan(&b)
			if err == sql.ErrNoRows {
				break
			}
			if err != nil {
				return nil, err
			}
			samples = append(samples, b)
		}
	}
	return samples, nil
}

func matchingKey(encoded string, samples [][]byte) []byte {
	key, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(key) != 32 {
		return nil
	}
	c, err := NewCipher(key)
	if err != nil {
		return nil
	}
	for _, blob := range samples {
		if _, err := c.Open(blob); err != nil {
			return nil
		}
	}
	return key
}

func readMasterKeyFile(path string) ([]byte, error) {
	st, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() || st.Size() > 128 {
		return nil, errors.New("invalid master.key file")
	}
	return os.ReadFile(path)
}

// LoadOrCreateMasterKey initializes a profile with no protected data.
// Open always supplies ciphertext samples for existing profiles.
func LoadOrCreateMasterKey(appDir string) (key []byte, usedFile bool, err error) {
	return loadProfileKey(appDir, nil)
}

func loadProfileKey(dir string, samples [][]byte) ([]byte, bool, error) {
	osKey, keyErr := keyring.Get(keyringService, keyringUser)
	if keyErr == nil {
		if key := matchingKey(osKey, samples); key != nil {
			return key, false, nil
		}
	}
	path := filepath.Join(dir, masterKeyFile)
	fileKey, fileErr := readMasterKeyFile(path)
	if fileErr == nil {
		if key := matchingKey(string(fileKey), samples); key != nil {
			return key, true, nil
		}
	}
	if len(samples) > 0 {
		return nil, false, errors.New("cannot decrypt existing data, unlock the original OS keychain or restore this profile's original master.key")
	}
	if !errors.Is(fileErr, os.ErrNotExist) {
		return nil, false, errors.New("unreadable or invalid master.key, restore the original file")
	}
	// An empty profile may initialize a missing key, never replace a
	// corrupt entry that another profile could still need.
	fresh := make([]byte, 32)
	if _, err := rand.Read(fresh); err != nil {
		return nil, false, err
	}
	encoded := base64.StdEncoding.EncodeToString(fresh)
	if errors.Is(keyErr, keyring.ErrNotFound) && keyring.Set(keyringService, keyringUser, encoded) == nil {
		return fresh, false, nil
	}
	if err := writeProfileFile(path, strings.NewReader(encoded), int64(len(encoded))); err != nil {
		return nil, false, err
	}
	return fresh, true, nil
}

// A restored database has its own key. Do not read, replace or mint an OS
// keychain entry for it, even if the key file was lost during a move. Putting
// this marker in SQLite keeps the requirement attached to the database.
func profileCipher(db *sql.DB, dir string) (*Cipher, error) {
	var restored bool
	if err := db.QueryRow("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='recovery_profile')").Scan(&restored); err != nil {
		return nil, err
	}
	if !restored {
		samples, err := keySamples(db)
		if err != nil {
			return nil, err
		}
		key, fromFile, err := loadProfileKey(dir, samples)
		if err != nil {
			return nil, err
		}
		c, err := NewCipher(key)
		if err != nil {
			return nil, err
		}
		c.FellBackToFile = fromFile
		return c, nil
	}
	errInvalid := errors.New("restored profile requires its original master.key")
	raw, err := readMasterKeyFile(filepath.Join(dir, masterKeyFile))
	if err != nil {
		return nil, errInvalid
	}
	c, err := NewCipher(matchingKey(string(raw), nil))
	if err != nil || !validProfileKey(db, c) {
		return nil, errInvalid
	}
	c.FellBackToFile = true
	return c, nil
}

const recoveryKeyCheck = "AgentMux recovery profile v1"

func validProfileKey(db *sql.DB, c *Cipher) bool {
	var blob []byte
	if err := db.QueryRow("SELECT key_check FROM recovery_profile WHERE id=1").Scan(&blob); err != nil {
		return false
	}
	plain, err := c.Open(blob)
	return err == nil && plain == recoveryKeyCheck
}
