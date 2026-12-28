package store

import (
	"bytes"
	"testing"
)

func TestRoomStickerLibraryRetainsOnlyReferencedImages(t *testing.T) {
	s := newRoomStore(t)
	if err := s.SaveRoomDirectory(0, "directory", nil); err != nil {
		t.Fatal(err)
	}
	id, err := s.AddRoomSticker("private image data")
	if err != nil {
		t.Fatal(err)
	}
	var sealed []byte
	if err := s.db.QueryRow("SELECT image FROM room_artwork WHERE id=?", id).Scan(&sealed); err != nil || bytes.Contains(sealed, []byte("private image")) {
		t.Fatal("image not encrypted", err)
	}
	ids, err := s.ListRoomStickers()
	if err != nil || len(ids) != 1 || ids[0] != id {
		t.Fatal(ids, err)
	}
	for _, room := range []string{"a", "b"} {
		if _, err := s.PostRoomSticker(1, room, id); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.RemoveRoomSticker(id); err != nil {
		t.Fatal(err)
	}
	if ids, err := s.ListRoomStickers(); err != nil || len(ids) != 0 {
		t.Fatal(ids, err)
	}
	if _, err := s.PostRoomSticker(1, "a", id); err == nil {
		t.Fatal("posted unlisted sticker")
	}
	if rows, err := s.RoomMessages("a", 0); err != nil || len(rows) != 1 {
		t.Fatal("rejected message was not rolled back", err)
	}
	if err := s.SaveRoomDirectory(1, "directory", []string{"a"}); err != nil {
		t.Fatal(err)
	}
	if image, err := s.GetRoomSticker(id); err != nil || image != "private image data" {
		t.Fatal(image, err)
	}
	if err := s.SaveRoomDirectory(2, "directory", []string{"b"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetRoomSticker(id); err == nil {
		t.Fatal("orphaned sticker")
	}
	for range 64 {
		if _, err := s.AddRoomSticker("png"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.AddRoomSticker("png"); err == nil {
		t.Fatal("store exceeded active limit")
	}
}
