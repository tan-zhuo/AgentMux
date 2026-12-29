package store

import (
	"errors"
	"testing"
)

func TestDefaultTurnAtomicGuards(t *testing.T) {
	s := newRoomStore(t)
	if err := s.SaveRoomPlugins(DefaultAssistantID, 0, 0, "private assistant"); err != nil {
		t.Fatal(err)
	}
	in := ProjectTurn{Room: "all", AssistantRevision: 1, Snapshot: "private room", Question: "question", Answer: "answer", Author: RoomAssistant{ID: "bot"}}
	reject := func(in ProjectTurn) {
		t.Helper()
		if _, err := s.SaveDefaultTurn(in); !errors.Is(err, ErrRoomPluginsChanged) {
			t.Fatal("unexpected result", err)
		}
	}
	stale := in
	stale.AssistantProject = "deleted"
	reject(stale)
	stale = in
	stale.AssistantRevision = 2
	reject(stale)
	if rev, body, err := s.RoomPlugins(in.Room); err != nil || rev != 0 || body != "" {
		t.Fatal("failed turn initialized room")
	}
	if msgs, err := s.SaveDefaultTurn(in); err != nil || len(msgs) != 2 {
		t.Fatal("first turn", err)
	}
	reject(in)
	in.Revision = 1
	if err := s.SaveRoomPlugins(DefaultAssistantID, 1, 0, "revoked"); err != nil {
		t.Fatal(err)
	}
	reject(in)
	if rows, err := s.RoomMessages("all", 0); err != nil || len(rows) != 2 {
		t.Fatal("late answer was committed")
	}
	if rev, body, err := s.RoomPlugins("all"); err != nil || rev != 1 || body != in.Snapshot {
		t.Fatal("blocked turn modified room")
	}
}
