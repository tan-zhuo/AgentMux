package store

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
)

func TestRoomPluginsConcurrentSavesAndDeletion(t *testing.T) {
	st := newRoomStore(t)
	if err := st.SaveRoomPlugins("all", 0, 0, "private company config"); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveRoomDirectory(0, "groups", nil); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveRoomPlugins("group", 0, 0, "stale"); !errors.Is(err, ErrRoomDirectoryChanged) {
		t.Fatalf("accepted stale initial save: %v", err)
	}
	for rev := range 2 {
		var wg sync.WaitGroup
		results := make(chan error, 2)
		for i := range 2 {
			wg.Go(func() {
				results <- st.SaveRoomPlugins("group", rev, 1, fmt.Sprintf("private config %d.%d", rev, i))
			})
		}
		wg.Wait()
		a, b := <-results, <-results
		if a != nil {
			a, b = b, a
		}
		if a != nil || !errors.Is(b, ErrRoomPluginsChanged) {
			t.Fatalf("revision %d: expected one winner, got %v and %v", rev, a, b)
		}
	}
	var raw []byte
	if err := st.db.QueryRow("SELECT payload FROM room_plugins WHERE room_id='group'").Scan(&raw); err != nil || len(raw) == 0 || bytes.Contains(raw, []byte("private")) {
		t.Fatalf("expected encrypted plugin data: %v", err)
	}
	if err := st.SaveRoomPlugins("group", 2, 0, "stale edit"); !errors.Is(err, ErrRoomDirectoryChanged) {
		t.Fatalf("accepted stale update: %v", err)
	}
	if _, err := st.PostRoomMessage(1, "group", "keep on rollback"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`CREATE TRIGGER fail_delete BEFORE DELETE ON room_plugins
		BEGIN SELECT RAISE(ABORT, 'fixture'); END`); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveRoomDirectory(1, "deleted", []string{"group"}); err == nil {
		t.Fatal("ignored plugin deletion error")
	}
	if msgs, err := st.RoomMessages("group", 0); err != nil || len(msgs) != 1 {
		t.Fatalf("lost messages on rollback: %v", err)
	}
	if rev, _, err := st.RoomPlugins("group"); err != nil || rev != 2 {
		t.Fatalf("lost plugin revision on rollback: %v", err)
	}
	if _, err := st.db.Exec("DROP TRIGGER fail_delete"); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveRoomDirectory(1, "deleted", []string{"group"}); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveRoomPlugins("group", 0, 1, "late"); !errors.Is(err, ErrRoomDirectoryChanged) {
		t.Fatalf("late write restored deleted config: %v", err)
	}
	if rev, body, err := st.RoomPlugins("group"); err != nil || rev != 0 || body != "" {
		t.Fatalf("removed group has plugin data: %v", err)
	}
	if rev, body, err := st.RoomPlugins("all"); err != nil || rev != 1 || body != "private company config" {
		t.Fatalf("unrelated configuration lost: %v", err)
	}
}

// Exercise the v1 verification and restore path just after age decryption.
func TestRoomPluginsLegacyBackup(t *testing.T) {
	st, _, _ := backupFixture(t)
	if err := st.SaveRoomDirectory(0, "old group", nil); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "legacy.db")
	if _, err := st.db.Exec("VACUUM INTO ?", path); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", databaseURI(path))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	key := make([]byte, 32)
	c, err := NewCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	if err := rekeySnapshot(t.Context(), db, st.cipher, c); err != nil {
		t.Fatal(err)
	}
	for _, restore := range []bool{false, true} {
		if _, err := db.Exec("DROP TABLE room_plugins"); err != nil {
			t.Fatal(err)
		}
		if _, err := prepareSnapshot(t.Context(), path, key, nil, restore); err != nil {
			t.Fatal(err)
		}
		legacy := &Store{db: db, cipher: c}
		if rev, body, err := legacy.RoomDirectory(); err != nil || rev != 1 || body != "old group" {
			t.Fatalf("lost legacy directory: %v", err)
		}
		if rev, body, err := legacy.RoomPlugins("all"); err != nil || rev != 0 || body != "" {
			t.Fatalf("expected empty plugin table: %v", err)
		}
	}
	if _, err := db.Exec("ALTER TABLE room_plugins DROP COLUMN revision"); err != nil {
		t.Fatal(err)
	}
	if _, err := prepareSnapshot(t.Context(), path, key, nil, true); err == nil {
		t.Fatal("partial plugin table accepted as a legacy archive")
	}
}
