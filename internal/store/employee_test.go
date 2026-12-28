package store

import (
	"errors"
	"testing"
)

func TestRoomEmployeeNumberMigrationAndRollback(t *testing.T) {
	s := newRoomStore(t)
	if _, err := s.db.Exec(`
		DROP TRIGGER number_employee;
		DROP TABLE employee_ids;
		INSERT INTO servers(id, name, host, port, username, auth_type, created_at) VALUES('s','host','host',22,'user','key',1);
		INSERT INTO projects(id, name, created_at) VALUES('p','p',1);
		INSERT INTO workspaces(id, project_id, server_id, name, remote_path) VALUES('w','p','s','w','/');
		INSERT INTO agents(id,workspace_id,name,command,tmux_session,created_at) VALUES('a','w','duplicate','codex','a',1), ('b','w','duplicate','claude','b',2);`); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := s.db.Exec(schema); err != nil {
			t.Fatal(err)
		}
		a, err := s.GetAgent("a")
		if err != nil || a.EmployeeNo != 1 || a.Archived {
			t.Fatalf("migration: %+v, %v", a, err)
		}
		b, err := s.GetAgent("b")
		if err != nil || b.EmployeeNo != 2 {
			t.Fatalf("migration: %+v, %v", b, err)
		}
	}
	// Foreign key failure after writing the directory must roll back both writes.
	if _, err := s.SaveRoomEmployee(Agent{ID: "bad", WorkspaceID: "missing"}, true, 0, "bad"); err == nil {
		t.Fatal("foreign key accepted")
	}
	if revision, _, err := s.RoomDirectory(); err != nil || revision != 0 {
		t.Fatalf("orphaned directory: %d %v", revision, err)
	}
	hire := Agent{ID: "employee", Name: "new", WorkspaceID: "w", Command: "codex"}
	// Trigger a failure after the first agent and its number have been inserted.
	if saved, err := s.SaveRoomEmployees([]Agent{hire, {ID: "bad", WorkspaceID: "missing"}}, true, 0, "invalid"); saved != nil || err == nil {
		t.Fatal("partial batch accepted")
	}
	if _, err := s.AgentRecord(hire.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("earlier row survived rollback: %v", err)
	}
	if revision, _, err := s.RoomDirectory(); err != nil || revision != 0 {
		t.Fatalf("failed batch consumed revision: %d %v", revision, err)
	}
	added, err := s.SaveRoomEmployee(hire, true, 0, "new")
	if err != nil || added.EmployeeNo != 3 {
		t.Fatalf("new hire: %+v %v", added, err)
	}
	added.Archived = true
	if _, err := s.SaveRoomEmployee(added, false, 0, "changed"); !errors.Is(err, ErrRoomDirectoryChanged) {
		t.Fatalf("stale archive: %v", err)
	}
	if _, err := s.GetAgent(added.ID); err != nil {
		t.Fatalf("archive happened despite conflict: %v", err)
	}
}
