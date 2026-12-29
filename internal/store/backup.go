package store

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"filippo.io/age"
)

// BackupInfo is derived from the validated database, never a sidecar or a
// filename. Teams counts all team_runs including individual room replies.
type BackupInfo struct {
	CreatedAt int64 `json:"createdAt"`
	Messages  int   `json:"messages"`
	Teams     int   `json:"teams"`
	Files     int   `json:"files"`
}

// An age stream contains one fixed-length header followed by exactly one
// uncompressed SQLite database. The header (including the fresh profile
// key) is inside the authenticated stream. No user-provided archive paths.
const backupFormat = "AgentMux backup/v1\n"
const maxDatabaseSize = 1 << 40

type backupHeader struct {
	CreatedAt int64
	Size      int64
	Key       [32]byte
}

// NewRecoveryKey returns a public recipient for unattended backups and a
// private identity for offline recovery. Never persist the identity in a
// profile alongside its backups.
func NewRecoveryKey() (recipient, identity string, err error) {
	key, err := age.GenerateX25519Identity()
	if err != nil {
		return "", "", err
	}
	return key.Recipient().String(), key.String(), nil
}

func recoveryIdentity(identity string) (*age.X25519Identity, error) {
	key, err := age.ParseX25519Identity(strings.TrimSpace(identity))
	if err != nil {
		return nil, errors.New("invalid backup recovery key")
	}
	return key, nil
}

func RecoveryRecipient(identity string) (string, error) {
	key, err := recoveryIdentity(identity)
	if err != nil {
		return "", err
	}
	return key.Recipient().String(), nil
}

func parseRecipient(recipient string) (*age.X25519Recipient, error) {
	key, err := age.ParseX25519Recipient(recipient)
	if err != nil || key.String() != recipient {
		// The library's parse error quotes the input, possibly a private key.
		return nil, errors.New("invalid public backup recipient")
	}
	return key, nil
}

func ValidateRecipient(recipient string) error {
	_, err := parseRecipient(recipient)
	return err
}

type backupReader struct {
	ctx context.Context
	r   io.Reader
}

func (r backupReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.r.Read(p)
}

// WriteBackup snapshots a live database, including committed WAL changes.
// Only the snapshot is re-keyed. The original OS master key may be shared
// with other installations and must never be exported. The caller publishes
// the destination only after WriteBackup, Sync and Close have succeeded.
func (s *Store) WriteBackup(ctx context.Context, dst io.Writer, recipient string) error {
	pub, err := parseRecipient(recipient)
	if err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(s.Dir, ".snapshot-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	path := filepath.Join(tmp, "agentmux.db")
	header := backupHeader{CreatedAt: time.Now().Unix()}
	if _, err = rand.Read(header.Key[:]); err != nil {
		return err
	}
	if _, err = s.db.ExecContext(ctx, "VACUUM INTO ?", path); err != nil {
		return fmt.Errorf("snapshot database: %w", err)
	}
	if _, err = prepareSnapshot(ctx, path, header.Key[:], s.cipher, false); err != nil {
		return err
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	header.Size = st.Size()
	if header.Size <= 0 || header.Size > maxDatabaseSize {
		return errors.New("invalid backup database size")
	}
	enc, err := age.Encrypt(dst, pub)
	if err != nil {
		return err
	}
	if _, err = io.WriteString(enc, backupFormat); err != nil {
		return err
	}
	if err = binary.Write(enc, binary.BigEndian, header); err != nil {
		return err
	}
	if n, err := io.Copy(enc, backupReader{ctx, f}); err != nil {
		return err
	} else if n != header.Size {
		return errors.New("backup database changed while reading")
	}
	return enc.Close()
}

// VerifyBackup authenticates the entire stream and verifies both the
// database and protected rows in a temporary private directory.
func VerifyBackup(ctx context.Context, src io.Reader, identity string) (BackupInfo, error) {
	dir, err := os.MkdirTemp("", ".agentmux-verify-")
	if err != nil {
		return BackupInfo{}, err
	}
	defer os.RemoveAll(dir)
	return extractBackup(ctx, src, identity, dir, false)
}

// RestoreBackup only publishes a new directory. Never replace a live store,
// touch another profile's keychain, or inherit the original API token.
func RestoreBackup(ctx context.Context, src io.Reader, identity, dest string) (BackupInfo, error) {
	var empty BackupInfo
	if strings.TrimSpace(dest) == "" {
		return empty, errors.New("a new restore directory is required")
	}
	dest, err := filepath.Abs(dest)
	if err != nil {
		return empty, err
	}
	if _, err := os.Lstat(dest); err == nil {
		return empty, fmt.Errorf("restore directory already exists: %w", os.ErrExist)
	} else if !os.IsNotExist(err) {
		return empty, err
	}
	dir, err := os.MkdirTemp(filepath.Dir(dest), ".agentmux-restore-")
	if err != nil {
		return empty, err
	}
	defer os.RemoveAll(dir)
	info, err := extractBackup(ctx, src, identity, dir, true)
	if err != nil {
		return empty, err
	}
	if err = ctx.Err(); err != nil {
		return empty, err
	}
	if err = syncBackupDir(dir); err != nil {
		return empty, err
	}
	if err = publishRestoredProfile(dir, dest); err != nil {
		return empty, err
	}
	if err = syncBackupDir(filepath.Dir(dest)); err != nil {
		return info, fmt.Errorf("restored, but could not sync parent directory: %w", err)
	}
	return info, nil
}

func syncBackupDir(path string) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	return f.Sync()
}

func extractBackup(ctx context.Context, src io.Reader, identity, dir string, restore bool) (BackupInfo, error) {
	var empty BackupInfo
	if err := ctx.Err(); err != nil {
		return empty, err
	}
	private, err := recoveryIdentity(identity)
	if err != nil {
		return empty, err
	}
	plain, err := age.Decrypt(backupReader{ctx, src}, private)
	if err != nil {
		return empty, errors.New("wrong recovery key or damaged backup")
	}
	var magic [len(backupFormat)]byte
	if _, err = io.ReadFull(plain, magic[:]); err != nil || string(magic[:]) != backupFormat {
		return empty, errors.New("invalid or unsupported AgentMux backup")
	}
	var header backupHeader
	if err = binary.Read(plain, binary.BigEndian, &header); err != nil || header.CreatedAt <= 0 || header.Size < 512 || header.Size > maxDatabaseSize {
		return empty, errors.New("invalid backup header")
	}
	path := filepath.Join(dir, "agentmux.db")
	// Read past the expected size to force validation of the final age
	// chunk and reject junk or a second concatenated backup before SQLite
	// ever touches the extracted file.
	if err = writeProfileFile(path, io.LimitReader(plain, header.Size+1), header.Size); err != nil {
		return empty, err
	}
	info, err := prepareSnapshot(ctx, path, header.Key[:], nil, restore)
	if err != nil {
		return empty, err
	}
	if restore {
		key := base64.StdEncoding.EncodeToString(header.Key[:])
		if err = writeProfileFile(filepath.Join(dir, masterKeyFile), strings.NewReader(key), int64(len(key))); err != nil {
			return empty, err
		}
	}
	info.CreatedAt = header.CreatedAt
	return info, nil
}

func writeProfileFile(path string, r io.Reader, size int64) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	n, err := io.Copy(f, r)
	if err == nil && n != size {
		err = errors.New("invalid backup length")
	}
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	return err
}
