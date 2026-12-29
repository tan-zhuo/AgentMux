package store

import (
	"bytes"
	"database/sql"
	"testing"
)

func TestTeamSnapshots(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		t.Fatal(err)
	}
	key, err := NewCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	s := &Store{db: db, cipher: key}

	draft, err := s.SaveTeam(TeamInfo{ID: "draft", Goal: "private objective", Status: "draft"}, "private instructions")
	if err != nil {
		t.Fatal(err)
	}
	var title, body []byte
	if err := db.QueryRow("SELECT goal,payload FROM team_runs WHERE id='draft'").Scan(&title, &body); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(title, []byte("private")) || bytes.Contains(body, []byte("private")) {
		t.Fatal("unencrypted team data")
	}

	draft.Status = "running"
	running, err := s.SaveTeam(draft, "new assignments")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveTeam(draft, "second browser tab"); err == nil {
		t.Fatal("stale approval succeeded")
	}
	if ids, err := s.RunningTeamIDs(); err != nil || len(ids) != 1 || ids[0] != running.ID {
		t.Fatal(ids, err)
	}
	cancelled := running
	cancelled.Status = "cancelled"
	if _, err := s.SaveTeam(cancelled, "new assignments"); err != nil {
		t.Fatal(err)
	}
	info, payload, err := s.GetTeam(draft.ID)
	if err != nil || info.Status != "cancelled" || info.Revision != running.Revision+1 || payload != "new assignments" {
		t.Fatalf("%+v %q %v", info, payload, err)
	}
	if _, err := s.SaveTeam(running, "late output"); err == nil {
		t.Fatal("interrupted process overwrote recovery")
	}
	list, err := s.ListTeams()
	if err != nil || len(list) != 1 || list[0] != info || info.Goal != draft.Goal {
		t.Fatalf("list %v, %v", list, err)
	}
}
