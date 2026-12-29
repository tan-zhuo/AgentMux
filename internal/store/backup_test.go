package store

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	"filippo.io/age"
	"github.com/zalando/go-keyring"
)

func backupFixture(t *testing.T) (*Store, string, string) {
	t.Helper()
	keyring.MockInit()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	st, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	pub, key, err := NewRecoveryKey()
	if err != nil || ValidateRecipient(pub) != nil {
		t.Fatal(err)
	}
	if got, err := RecoveryRecipient(key + "\n"); err != nil || got != pub {
		t.Fatal(err)
	}
	return st, pub, key
}

func TestBackupPortableRoundTrip(t *testing.T) {
	st, pub, key := backupFixture(t)
	for _, k := range []string{"serve.enabled", "orch.enabled", "orch.patrolMinutes", "connect.mode", "connect.proxyPort", "theme"} {
		if err := st.SetSetting(k, "private-value"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := st.db.Exec("INSERT INTO terminal_tabs(id,title) VALUES('saved','shell')"); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveRoomDirectory(0, "private roster", nil); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveRoomPlugins("all", 0, 1, "private plugin history"); err != nil {
		t.Fatal(err)
	}
	msg, err := st.PostRoomMessage(1, "all", "private post")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := st.SetRoomReaction("all", msg.ID, RoomReaction{Emoji: "💡"}, true, nil); err != nil {
		t.Fatal(err)
	}
	if err = st.SaveRoomWorkflows(0, "private template"); err != nil {
		t.Fatal(err)
	}
	sticker, err := st.AddRoomSticker("private artwork")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.PostRoomSticker(1, "all", sticker); err != nil {
		t.Fatal(err)
	}
	team := TeamInfo{ID: "team", RoomID: "all", Status: "running", Goal: "private goal"}
	if _, err = st.SaveTeamForRoom(team, "private details", 1); err != nil {
		t.Fatal(err)
	}
	secret := "fake-ssh-credential"
	server, err := st.SaveServer(ServerInput{Name: "demo", Host: "example.invalid", Username: "abc", AuthType: AuthPassword, Password: &secret, Passphrase: &secret})
	if err != nil {
		t.Fatal(err)
	}
	scope := KnowledgeScope{Scope: "company"}
	f, err := st.AddKnowledgeFile(scope, "private-manual.md", "digest", []KnowledgeChunk{{Text: "private order", Location: "page 1", Vector: []float32{1, 0}}}, "model")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.SetKnowledgeEnabled(scope, f.ID, f.Version, true); err != nil {
		t.Fatal(err)
	}
	oldKey, err := keyring.Get(keyringService, keyringUser)
	if err != nil {
		t.Fatal(err)
	}
	var saved bytes.Buffer
	if err = st.WriteBackup(t.Context(), &saved, pub); err != nil {
		t.Fatal(err)
	}
	for _, leak := range []string{oldKey, key, "SQLite format 3", "private", secret} {
		if strings.Contains(saved.String(), leak) {
			t.Fatal("plaintext in backup")
		}
	}
	expected, err := VerifyBackup(t.Context(), bytes.NewReader(saved.Bytes()), key)
	if err != nil || expected.Messages != 3 || expected.Teams != 1 || expected.Files != 1 || expected.CreatedAt <= 0 {
		t.Fatal(expected, err)
	}
	// Open the backup on a different OS-keychain, with another independent
	// profile still using it. Nothing in that keychain may be overwritten.
	other := base64.StdEncoding.EncodeToString(make([]byte, 32))
	if err = keyring.Set(keyringService, keyringUser, other); err != nil {
		t.Fatal(err)
	}
	name := "restored #100%"
	if runtime.GOOS != "windows" {
		name += "?"
	}
	target := filepath.Join(t.TempDir(), name)
	info, err := RestoreBackup(t.Context(), bytes.NewReader(saved.Bytes()), key, target)
	if err != nil || info != expected {
		t.Fatal(info, err)
	}
	entries, err := os.ReadDir(target)
	if err != nil || len(entries) != 2 {
		t.Fatal(entries, err)
	}
	for _, entry := range entries {
		st, err := entry.Info()
		if err != nil || runtime.GOOS != "windows" && st.Mode().Perm() != 0600 {
			t.Fatal(st, err)
		}
	}
	restoredKey, err := os.ReadFile(filepath.Join(target, masterKeyFile))
	if err != nil || string(restoredKey) == oldKey || string(restoredKey) == other {
		t.Fatal("profile key was reused", err)
	}
	t.Setenv("AGENTMUX_DATA_DIR", target)
	clone, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer clone.Close()
	if !clone.KeyInFile {
		t.Fatal("unexpected keychain scope")
	}
	if k, err := keyring.Get(keyringService, keyringUser); err != nil || k != other {
		t.Fatal("recovery modified OS keychain", err)
	}
	if m, err := clone.RoomMessage("all", msg.ID); err != nil || m.Text != msg.Text || len(m.Reactions) != 1 {
		t.Fatal(m, err)
	}
	if _, body, err := clone.RoomDirectory(); err != nil || body != "private roster" {
		t.Fatal(body, err)
	}
	if revision, body, err := clone.RoomPlugins("all"); err != nil || revision != 1 || body != "private plugin history" {
		t.Fatal("plugin history did not survive re-keying", revision, err)
	}
	if data, err := clone.GetRoomSticker(sticker); err != nil || data != "private artwork" {
		t.Fatal(data, err)
	}
	if _, body, err := clone.RoomWorkflows(); err != nil || body != "private template" {
		t.Fatal(body, err)
	}
	if tm, body, err := clone.GetTeam(team.ID); err != nil || body != "private details" || tm.Goal != team.Goal || tm.Status != "running" {
		t.Fatal(tm, body, err)
	}
	if pw, pp, err := clone.Secrets(server.ID); err != nil || pw != secret || pp != secret {
		t.Fatal("lost SSH secrets", err)
	}
	for _, q := range []string{"order", "unrelated"} {
		var vec []float32
		if q == "unrelated" {
			vec = []float32{1, 0}
		}
		hits, err := clone.SearchKnowledge([]KnowledgeScope{scope}, true, q, "model", vec, 10)
		if err != nil || len(hits) != 1 || hits[0].Text != "private order" || hits[0].ID != f.ID {
			t.Fatal(hits, err)
		}
	}
	if tabs, err := clone.ListTabs(); err != nil || len(tabs) != 0 {
		t.Fatal(tabs, err)
	}
	for _, k := range []string{"serve.enabled", "orch.enabled", "orch.patrolMinutes", "connect.mode", "connect.proxyPort"} {
		if clone.GetSetting(k, "") != "" || st.GetSetting(k, "") != "private-value" {
			t.Fatal("unsafe restored settings", k)
		}
	}
	if clone.GetSetting("theme", "") != "private-value" {
		t.Fatal("lost settings")
	}
	var again bytes.Buffer
	if err = clone.WriteBackup(t.Context(), &again, pub); err != nil {
		t.Fatal(err)
	}
	if _, err = VerifyBackup(t.Context(), &again, key); err != nil {
		t.Fatal(err)
	}
	if err = clone.Close(); err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(filepath.Join(target, masterKeyFile), filepath.Join(target, "missing")); err != nil {
		t.Fatal(err)
	}
	if confused, err := Open(); err == nil {
		confused.Close()
		t.Fatal("silently used a new key")
	}
	if err = os.WriteFile(filepath.Join(target, masterKeyFile), []byte(other), 0600); err != nil {
		t.Fatal(err)
	}
	if confused, err := Open(); err == nil {
		confused.Close()
		t.Fatal("accepted wrong master key")
	}
}

func TestBackupRejectsDamagedAndExisting(t *testing.T) {
	st, pub, key := backupFixture(t)
	if err := ValidateRecipient(key); err == nil || strings.Contains(err.Error(), key) {
		t.Fatal("exposed or accepted private key")
	}
	var saved bytes.Buffer
	if err := st.WriteBackup(t.Context(), &saved, pub); err != nil {
		t.Fatal(err)
	}
	_, wrong, err := NewRecoveryKey()
	if err != nil {
		t.Fatal(err)
	}
	raw := saved.Bytes()
	corrupt := bytes.Clone(raw)
	corrupt[len(corrupt)/2] ^= 1
	var invalid bytes.Buffer
	recipient, _ := age.ParseX25519Recipient(pub)
	w, _ := age.Encrypt(&invalid, recipient)
	io.WriteString(w, "AgentMux backup/v2\n")
	w.Close()
	parent := t.TempDir()
	target := filepath.Join(parent, "target")
	for _, tc := range []struct {
		key  string
		file []byte
	}{
		{wrong, raw}, {key, raw[:len(raw)-1]}, {key, corrupt}, {key, append(bytes.Clone(raw), 0)}, {key, invalid.Bytes()}, {key, raw[:6]},
	} {
		if _, err := VerifyBackup(t.Context(), bytes.NewReader(tc.file), tc.key); err == nil {
			t.Fatal("verify accepted invalid data")
		}
		if _, err := RestoreBackup(t.Context(), bytes.NewReader(tc.file), tc.key, target); err == nil {
			t.Fatal("restored invalid data")
		}
		if entries, err := os.ReadDir(parent); err != nil || len(entries) != 0 {
			t.Fatal("left a partial restore", entries, err)
		}
	}
	if err := os.Mkdir(target, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := RestoreBackup(t.Context(), bytes.NewReader(raw), key, target); !errors.Is(err, os.ErrExist) {
		t.Fatal("existing directory not refused", err)
	}
	if _, err := RestoreBackup(t.Context(), bytes.NewReader(raw), key, st.Dir); !errors.Is(err, os.ErrExist) {
		t.Fatal("live directory not refused", err)
	}
	if _, err := st.PostRoomMessage(0, "all", "private"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec("UPDATE room_messages SET body=randomblob(33)"); err != nil {
		t.Fatal(err)
	}
	var bad bytes.Buffer
	if err := st.WriteBackup(t.Context(), &bad, pub); err == nil || bad.Len() != 0 {
		t.Fatal("saved unreadable backup")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := st.WriteBackup(ctx, io.Discard, pub); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestBackupOnlineWrites(t *testing.T) {
	st, pub, key := backupFixture(t)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 60; i++ {
			_, err := st.SaveTeamForRoom(TeamInfo{ID: fmt.Sprint(i), Goal: "message", RoomID: "all", Status: "accepted"}, "answer", 0)
			if err != nil {
				t.Error(err)
				return
			}
		}
	}()
	defer wg.Wait()
	for i := 0; i < 2; i++ {
		var buf bytes.Buffer
		if err := st.WriteBackup(t.Context(), &buf, pub); err != nil {
			t.Fatal(err)
		}
		info, err := VerifyBackup(t.Context(), &buf, key)
		if err != nil || info.Messages != info.Teams {
			t.Fatal(info, err)
		}
	}
}

func TestBackupRejectsForeignSchema(t *testing.T) {
	for _, sql := range []string{
		"ALTER TABLE memories DROP COLUMN title",
		"DROP TABLE skill_versions",
		"DROP TABLE room_plugins",
		"ALTER TABLE room_plugins DROP COLUMN revision",
		"CREATE TRIGGER surprise AFTER DELETE ON terminal_tabs BEGIN INSERT OR REPLACE INTO settings(k,v) VALUES('serve.enabled','1'); END;",
	} {
		st, pub, _ := backupFixture(t)
		if _, err := st.db.Exec(sql); err != nil {
			t.Fatal(err)
		}
		if err := st.WriteBackup(t.Context(), io.Discard, pub); err == nil {
			t.Fatal("accepted unexpected schema", sql)
		}
	}
}

func TestBackupMigratedLegacyDatabase(t *testing.T) {
	st := newRoomStore(t)
	pub, key, err := NewRecoveryKey()
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err = st.WriteBackup(t.Context(), &buf, pub); err != nil {
		t.Fatal(err)
	}
	if info, err := VerifyBackup(t.Context(), &buf, key); err != nil || info.Teams != 1 {
		t.Fatal(info, err)
	}
}
