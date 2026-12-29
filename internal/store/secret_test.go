package store

import (
	"bytes"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zalando/go-keyring"
)

func expectProfileLocked(t *testing.T) {
	t.Helper()
	st, err := Open()
	if err == nil {
		st.Close()
		t.Fatal("accepted a profile without its original key")
	}
	if !strings.Contains(err.Error(), "original") {
		t.Fatalf("missing recovery instructions: %v", err)
	}
}

func TestProfileKeepsFileKeyWhenKeychainReturns(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("AGENTMUX_DATA_DIR", dir)
	keyring.MockInitWithError(errors.New("headless service"))
	t.Cleanup(keyring.MockInit)
	st, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	post, err := st.PostRoomMessage(0, "all", "from service")
	if err != nil {
		t.Fatal(err)
	}
	st.Close()
	path := filepath.Join(dir, masterKeyFile)
	original, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	keyring.MockInit()
	foreign := base64.StdEncoding.EncodeToString(make([]byte, 32))
	if err := keyring.Set(keyringService, keyringUser, foreign); err != nil {
		t.Fatal(err)
	}
	st, err = Open()
	if err != nil {
		t.Fatal(err)
	}
	if msg, err := st.RoomMessage("all", post.ID); !st.KeyInFile || err != nil || msg.Text != post.Text {
		t.Fatal("lost original file key", err)
	}
	if _, err = st.PostRoomMessage(0, "all", "from desktop"); err != nil {
		t.Fatal(err)
	}
	st.Close()
	if key, err := keyring.Get(keyringService, keyringUser); err != nil || key != foreign {
		t.Fatal("replaced another profile's key")
	}
	if key, err := os.ReadFile(path); err != nil || !bytes.Equal(key, original) {
		t.Fatal("replaced original file key")
	}
	keyring.MockInit() // Even a now-empty keychain must not get a new entry.
	st, err = Open()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, err := keyring.Get(keyringService, keyringUser); !errors.Is(err, keyring.ErrNotFound) {
		t.Fatal("created a needless OS key")
	}
	pub, key, err := NewRecoveryKey()
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := st.WriteBackup(t.Context(), &buf, pub); err != nil {
		t.Fatal(err)
	}
	if info, err := VerifyBackup(t.Context(), &buf, key); err != nil || info.Messages != 2 {
		t.Fatal(info, err)
	}
}

func TestProfileRequiresOriginalKeychainOrMatchingFile(t *testing.T) {
	st, _, _ := backupFixture(t)
	phrase := "ssh passphrase"
	server, err := st.SaveServer(ServerInput{Name: "host", Host: "example.invalid", Username: "user", Passphrase: &phrase})
	if err != nil {
		t.Fatal(err)
	}
	st.Close()
	path := filepath.Join(st.Dir, masterKeyFile)
	original, err := keyring.Get(keyringService, keyringUser)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(keyring.MockInit)
	keyring.MockInitWithError(errors.New("locked"))
	expectProfileLocked(t)
	if _, err := os.Lstat(path); !os.IsNotExist(err) {
		t.Fatal("generated a fallback over a protected profile")
	}
	keyring.MockInit()
	expectProfileLocked(t)
	if _, err := keyring.Get(keyringService, keyringUser); !errors.Is(err, keyring.ErrNotFound) {
		t.Fatal("generated a new OS key")
	}
	foreign := base64.StdEncoding.EncodeToString(make([]byte, 32))
	if err := os.WriteFile(path, []byte(foreign), 0600); err != nil {
		t.Fatal(err)
	}
	if err := keyring.Set(keyringService, keyringUser, "malformed"); err != nil {
		t.Fatal(err)
	}
	expectProfileLocked(t)
	if key, err := keyring.Get(keyringService, keyringUser); err != nil || key != "malformed" {
		t.Fatal("overwrote malformed OS key")
	}
	if key, err := os.ReadFile(path); err != nil || string(key) != foreign {
		t.Fatal("overwrote foreign file key")
	}
	if err := keyring.Set(keyringService, keyringUser, original); err != nil {
		t.Fatal(err)
	}
	st, err = Open()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, pass, err := st.Secrets(server.ID); st.KeyInFile || err != nil || pass != phrase {
		t.Fatal("lost keychain secret", err)
	}
}

func TestProfileRejectsMixedKeySamples(t *testing.T) {
	st, _, _ := backupFixture(t)
	if _, err := st.PostRoomMessage(0, "all", "original"); err != nil {
		t.Fatal(err)
	}
	other := make([]byte, 32)
	if err := os.WriteFile(filepath.Join(st.Dir, masterKeyFile), []byte(base64.StdEncoding.EncodeToString(other)), 0600); err != nil {
		t.Fatal(err)
	}
	st.cipher, _ = NewCipher(other)
	if _, err := st.PostRoomMessage(0, "all", "under a different key"); err != nil {
		t.Fatal(err)
	}
	st.Close()
	expectProfileLocked(t)
}

func TestProfileAllowsUnsealedLegacyData(t *testing.T) {
	st, _, _ := backupFixture(t)
	if _, err := st.db.Exec("ALTER TABLE room_messages DROP COLUMN reactions; INSERT INTO settings VALUES ('theme','dark')"); err != nil {
		t.Fatal(err)
	}
	st.Close()
	keyring.MockInitWithError(errors.New("headless service"))
	t.Cleanup(keyring.MockInit)
	st, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if !st.KeyInFile || st.GetSetting("theme", "") != "dark" {
		t.Fatal("legacy profile settings unavailable")
	}
}
