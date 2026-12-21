package store

import (
	"database/sql"
	"testing"
)

func TestWaitingSinceTracksInputIndependentlyOfAttention(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		t.Fatal(err)
	}
	// An older profile may already have a waiting agent. Its first observation
	// after migration is the earliest reliable start time.
	if _, err := db.Exec(`
		ALTER TABLE agents DROP COLUMN waiting_since;
		INSERT INTO servers(id, name, host, port, username, auth_type, created_at) VALUES('s','s','host',22,'user','key',1);
		INSERT INTO projects(id, name, created_at) VALUES('p','p',1);
		INSERT INTO workspaces(id, project_id, server_id, name, remote_path) VALUES('w','p','s','w','/');
		INSERT INTO agents(id, workspace_id, name, command, tmux_session, activity, attention, last_seen, created_at)
		VALUES('a','w','a','codex','a','input','input',1,1)`); err != nil {
		t.Fatal(err)
	}
	migrate(db)
	s := &Store{db: db}
	poll := func(activity AgentActivity) Agent {
		t.Helper()
		if err := s.UpdateAgentRuntime("a", StatusRunning, activity, nil, ""); err != nil {
			t.Fatal(err)
		}
		a, err := s.GetAgent("a")
		if err != nil {
			t.Fatal(err)
		}
		return a
	}
	a := poll(ActivityInput)
	if a.WaitingSince == nil || *a.WaitingSince != *a.LastSeen || *a.WaitingSince <= 1 {
		t.Fatalf("first observed wait: %+v", a)
	}

	// Age the wait without sleeping for the next wall-clock second.
	if _, err := db.Exec("UPDATE agents SET waiting_since = 100 WHERE id = 'a'"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetAgentAttention("a", AttentionNone); err != nil {
		t.Fatal(err)
	}
	if a = poll(ActivityInput); a.WaitingSince == nil || *a.WaitingSince != 100 {
		t.Fatal("acknowledging the alert or polling again reset the wait")
	}
	if a = poll(ActivityQuiet); a.WaitingSince != nil {
		t.Fatal("wait survived the end of the prompt")
	}
	if a = poll(ActivityInput); a.WaitingSince == nil || *a.WaitingSince != *a.LastSeen {
		t.Fatal("next prompt did not start a fresh wait")
	}
}
