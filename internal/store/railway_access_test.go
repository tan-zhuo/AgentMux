package store

import (
	"bytes"
	"errors"
	"testing"
)

func TestRailwayAccessEncryptedAndGuarded(t *testing.T) {
	s := newRoomStore(t)
	const grant = `{"Token":"private-railway-token"}`
	if err := s.SaveRoomPlugins(RailwayAccessID, 0, 0, grant); err != nil {
		t.Fatal(err)
	}
	var sealed []byte
	if err := s.db.QueryRow("SELECT payload FROM room_plugins WHERE room_id=?", RailwayAccessID).Scan(&sealed); err != nil || len(sealed) == 0 || bytes.Contains(sealed, []byte("private-railway-token")) {
		t.Fatal("expected an encrypted credential", err)
	}
	if _, err := s.SaveAssistantTurn(RailwayAccessID, 0, 1, "room", "question", "reply", RoomAssistant{ID: "bot"}); err == nil {
		t.Fatal("assistant overwrote reserved grant")
	}
	guard := RoomPluginGuard{RailwayRevision: 1}
	if err := s.SaveGuardedRoomPlugins("all", 0, 0, "reference", guard); err != nil {
		t.Fatal(err)
	}
	if !s.RailwayBindingCurrent("all", 1, 0, 1, "") || s.RailwayBindingCurrent("all", 1, 0, 1, "deleted") || s.RailwayBindingCurrent("all", 1, 1, 1, "") || s.RailwayBindingCurrent("all", 2, 0, 1, "") {
		t.Fatal("incorrect binding guard")
	}
	if err := s.SaveRoomPlugins(RailwayAccessID, 1, 0, "{}"); err != nil {
		t.Fatal(err)
	}
	if s.RailwayBindingCurrent("all", 1, 0, 1, "") {
		t.Fatal("grant still active")
	}
	if err := s.SaveGuardedRoomPlugins("all", 1, 0, "late deployment", guard); !errors.Is(err, ErrRoomPluginsChanged) {
		t.Fatal("stale write", err)
	}
	if rev, data, err := s.RoomPlugins("all"); rev != 1 || data != "reference" || err != nil {
		t.Fatal("rejected write changed snapshot", err)
	}
}

func TestRailwayAccessRejectsConcurrentCredentialReuse(t *testing.T) {
	s := newRoomStore(t)
	if err := s.CheckRailwayCredential("other-private-key"); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveRoomPlugins("another-room", 0, 0, `{"Key":"other-private-key"}`); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveRoomPlugins(RailwayAccessID, 0, 0, `{"Token":"other-private-key"}`); err == nil {
		t.Fatal("another platform's key copied during grant verification")
	}
	if err := s.SaveRoomPlugins(RailwayAccessID, 0, 0, `{"Token":"authorized-railway-key"}`); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveRoomPlugins("another-room", 1, 0, `{"Key":"authorized-railway-key"}`); !errors.Is(err, errRailwayCredentialInUse) {
		t.Fatal("late private write reused the newly granted key", err)
	}
}
