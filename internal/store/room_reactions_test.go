package store

import (
	"bytes"
	"database/sql"
	"errors"
	"slices"
	"sync"
	"testing"
)

func TestRoomReactionMigration(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer db.Close()
	cipher, err := NewCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	body, err := cipher.Seal("legacy message")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE room_messages (
		id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, body BLOB NOT NULL,
		run_id TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO room_messages VALUES (1, 'all', ?, '', 10)", body); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(schema); err != nil {
		t.Fatal(err)
	}
	migrate(db)
	s := &Store{db: db, cipher: cipher}
	m, err := s.RoomMessage("all", 1)
	if err != nil || m.Text != "legacy message" || m.Sticker != "" || m.ReactionRevision != 0 || len(m.Reactions) != 0 {
		t.Fatalf("legacy message: %+v %v", m, err)
	}
	if _, changed, err := s.SetRoomReaction("all", 1, RoomReaction{Emoji: "💡"}, true, nil); err != nil || !changed {
		t.Fatalf("failed to react after migration: %v", err)
	}
	migrate(db)
	if m, err := s.RoomMessage("all", 1); err != nil || len(m.Reactions) != 1 || m.Reactions[0].Emoji != "💡" {
		t.Fatalf("reaction lost reopening database: %+v %v", m, err)
	}
}

func TestRoomReactionsConcurrentPagesAndDeletion(t *testing.T) {
	s := newRoomStore(t)
	post, err := s.PostRoomSticker(0, "group", "fox-14")
	if err != nil {
		t.Fatal(err)
	}
	for range 50 {
		if _, err := s.PostRoomMessage(0, "group", "later"); err != nil {
			t.Fatal(err)
		}
	}
	reactions := []string{"👍", "❤️", "😂", "🎉", "🙏", "👀", "✅", "🚀", "🤝", "💡"}
	selectAll := func(selected bool) {
		var wg sync.WaitGroup
		for _, emoji := range reactions {
			for range 3 {
				wg.Go(func() {
					if _, _, err := s.SetRoomReaction("group", post.ID, RoomReaction{Emoji: emoji}, selected, nil); err != nil {
						t.Errorf("concurrent reaction: %v", err)
					}
				})
			}
		}
		wg.Wait()
	}
	selectAll(true)
	recent, err := s.RoomMessages("group", 0)
	if err != nil || len(recent) != 50 || recent[0].ID <= post.ID {
		t.Fatalf("reaction bumped an older post: %v", err)
	}
	page, err := s.RoomMessages("group", recent[0].ID)
	if err != nil || len(page) != 1 || page[0].ID != post.ID || page[0].Sticker != post.Sticker ||
		page[0].CreatedAt != post.CreatedAt || page[0].ReactionRevision != len(reactions) || len(page[0].Reactions) != len(reactions) {
		t.Fatalf("reactions lost or duplicated on older page: %+v %v", page, err)
	}
	var fallback, sticker, raw []byte
	if err := s.db.QueryRow("SELECT body, sticker, reactions FROM room_messages WHERE id=?", post.ID).Scan(&fallback, &sticker, &raw); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(fallback, []byte(post.Sticker)) || bytes.Contains(sticker, []byte(post.Sticker)) || bytes.Contains(raw, []byte("emoji")) {
		t.Fatal("plaintext sticker or reactions in database")
	}
	for _, emoji := range reactions {
		if !slices.Contains(page[0].Reactions, RoomReaction{Emoji: emoji}) || bytes.Contains(raw, []byte(emoji)) {
			t.Fatalf("lost or unencrypted reaction %q", emoji)
		}
	}
	selectAll(false)
	if m, err := s.RoomMessage("group", post.ID); err != nil || m.ReactionRevision != 2*len(reactions) || len(m.Reactions) != 0 {
		t.Fatalf("repeated removal: %+v %v", m, err)
	}
	if err := s.SaveRoomDirectory(0, "other", []string{"group"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.SetRoomReaction("group", post.ID, RoomReaction{Emoji: "🚀"}, true, nil); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deleted sticker resurrected: %v", err)
	}
}
