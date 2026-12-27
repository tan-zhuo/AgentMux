package store

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"sync"
	"testing"
)

func newRoomStore(t *testing.T) *Store {
	t.Helper()
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	// Exercise an upgrade from a database with team records but no rooms.
	if _, err := db.Exec(`CREATE TABLE team_runs (
		id TEXT PRIMARY KEY, revision INTEGER NOT NULL, status TEXT NOT NULL,
		updated_at INTEGER NOT NULL, goal BLOB NOT NULL, payload BLOB NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	cipher, err := NewCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	enc, err := cipher.Seal("legacy")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO team_runs VALUES('old',1,'accepted',1,?,?)", enc, enc); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(schema); err != nil {
		t.Fatal(err)
	}
	migrate(db)
	return &Store{db: db, cipher: cipher}
}

func TestRoomMessagesAndTeamTransaction(t *testing.T) {
	db := newRoomStore(t)
	old, body, err := db.GetTeam("old")
	if err != nil || old.RoomID != "" || body != "legacy" {
		t.Fatalf("legacy team: %+v, %q, %v", old, body, err)
	}
	if _, err := db.PostRoomMessage(0, "all", "private message"); err != nil {
		t.Fatal(err)
	}
	if err := db.SaveRoomDirectory(0, "private directory", nil); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{"SELECT payload FROM room_directory", "SELECT body FROM room_messages"} {
		var raw []byte
		if err := db.db.QueryRow(q).Scan(&raw); err != nil || len(raw) == 0 || bytes.Contains(raw, []byte("private")) {
			t.Fatalf("unencrypted room data: %v", err)
		}
	}
	info := TeamInfo{ID: "run", RoomID: "group", Status: "draft", Goal: "private goal"}
	if _, err := db.SaveTeamForRoom(info, "private plan", 0); !errors.Is(err, ErrRoomDirectoryChanged) {
		t.Fatalf("stale planning completed: %v", err)
	}
	if _, _, err := db.GetTeam(info.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("draft without a message: %v", err)
	}
	if _, err := db.PostRoomMessage(0, "group", "stale"); !errors.Is(err, ErrRoomDirectoryChanged) {
		t.Fatalf("stale note: %v", err)
	}
	draft, err := db.SaveTeamForRoom(info, "private plan", 1)
	if err != nil {
		t.Fatal(err)
	}
	draft.Status = "running"
	if _, err := db.SaveTeam(draft, "progress"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.SaveTeamForRoom(info, "duplicate", 1); err == nil {
		t.Fatal("duplicate team saved")
	}
	m, err := db.RoomMessages("group", 0)
	if err != nil || len(m) != 1 || m[0].RunID != info.ID || m[0].RunRevision != 2 || m[0].Text != info.Goal || m[0].CreatedAt != draft.UpdatedAt {
		t.Fatalf("messages=%+v err=%v", m, err)
	}
	if err := db.SaveRoomDirectory(0, "stale delete", []string{"group"}); !errors.Is(err, ErrRoomDirectoryChanged) {
		t.Fatalf("stale deletion: %v", err)
	}
	if m, err := db.RoomMessages("group", 0); err != nil || len(m) != 1 {
		t.Fatal("lost group history")
	}
	if err := db.SaveRoomDirectory(1, "new directory", []string{"group"}); err != nil {
		t.Fatal(err)
	}
	if m, err := db.RoomMessages("group", 0); err != nil || len(m) != 0 {
		t.Fatal("removed group still has messages")
	}
	if m, err := db.RoomMessages("all", 0); err != nil || len(m) != 1 || m[0].Text != "private message" {
		t.Fatal("unrelated room changed")
	}
	got, _, err := db.GetTeam(draft.ID)
	if err != nil || got.RoomID != info.RoomID || got.Revision != 2 {
		t.Fatalf("lost provenance %+v %v", got, err)
	}
	teams, err := db.ListTeams()
	if err != nil || len(teams) != 2 || teams[0] != got || teams[1] != old {
		t.Fatalf("teams=%+v %v", teams, err)
	}
}

func TestRoomDirectoryConcurrentSavesAndMessageCursor(t *testing.T) {
	db := newRoomStore(t)
	for version := range 2 {
		var wg sync.WaitGroup
		results := make(chan error, 2)
		for i := range 2 {
			wg.Go(func() { results <- db.SaveRoomDirectory(version, fmt.Sprint("client", i), nil) })
		}
		wg.Wait()
		a, b := <-results, <-results
		if a != nil {
			a, b = b, a
		}
		if a != nil || !errors.Is(b, ErrRoomDirectoryChanged) {
			t.Fatalf("expected one winner for revision %d: %v and %v", version, a, b)
		}
	}
	var ids []int64
	for i := range 54 {
		item, err := db.PostRoomMessage(2, "a", fmt.Sprint(i))
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, item.ID)
		if _, err := db.PostRoomMessage(2, "b", "other room"); err != nil {
			t.Fatal(err)
		}
	}
	latest, err := db.RoomMessages("a", 0)
	if err != nil || len(latest) != 50 || latest[0].ID != ids[4] || latest[49].ID != ids[53] {
		t.Fatalf("latest page: %d messages, %v", len(latest), err)
	}
	prev, err := db.RoomMessages("a", latest[0].ID)
	if err != nil || len(prev) != 4 {
		t.Fatalf("previous page: %d messages, %v", len(prev), err)
	}
	for i, m := range append(prev, latest...) {
		if m.RoomID != "a" || m.ID != ids[i] || m.Text != fmt.Sprint(i) {
			t.Fatalf("wrong message at %d: %+v", i, m)
		}
	}
}
