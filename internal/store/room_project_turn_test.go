package store

import (
	"bytes"
	"errors"
	"reflect"
	"testing"
)

func projectTurnFixture(t *testing.T) (*Store, ProjectTurn) {
	t.Helper()
	s := newRoomStore(t)
	if err := s.SaveRoomPlugins(SetupAccountID, 0, 0, "private account"); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveRoomPlugins("all", 0, 0, "private previous"); err != nil {
		t.Fatal(err)
	}
	return s, ProjectTurn{
		Room: "all", Revision: 1, AccountRevision: 1,
		Snapshot: "private source", Question: "private question", Answer: "private answer",
		Author: RoomAssistant{ID: "lead", SetupID: "setup", SetupRoom: "child"},
		Child:  "child", Roster: "private roster", ChildSnapshot: "private child",
		ChildAuthor: RoomAssistant{ID: "owner", SetupID: "setup", Joined: []string{"new employee"}},
	}
}

func TestProjectTurnGroups(t *testing.T) {
	s, in := projectTurnFixture(t)
	pair, err := s.SaveProjectTurn(in)
	if err != nil {
		t.Fatal(err)
	}
	if rev, data, err := s.RoomDirectory(); err != nil || rev != 1 || data != in.Roster {
		t.Fatal("roster", rev, err)
	}
	for id, want := range map[string]struct {
		revision int
		payload  string
	}{
		SetupAccountID: {1, "private account"}, in.Room: {2, in.Snapshot}, in.Child: {1, in.ChildSnapshot},
	} {
		rev, payload, err := s.RoomPlugins(id)
		if err != nil || rev != want.revision || payload != want.payload {
			t.Fatal("plugins", id, rev, err)
		}
	}
	for id, author := range map[string]RoomAssistant{in.Room: in.Author, in.Child: in.ChildAuthor} {
		rows, err := s.RoomMessages(id, 0)
		if err != nil || len(rows) != 2 || rows[0].Text != in.Question || rows[0].Assistant != nil ||
			rows[1].Text != in.Answer || !reflect.DeepEqual(rows[1].Assistant, &author) {
			t.Fatal("incorrect project conversation", id, err)
		}
		if id == in.Room && !reflect.DeepEqual(rows, pair) {
			t.Fatal("wrong room returned to caller")
		}
	}
	blobs, err := s.db.Query("SELECT body FROM room_messages UNION ALL SELECT payload FROM room_plugins UNION ALL SELECT payload FROM room_directory")
	if err != nil {
		t.Fatal(err)
	}
	defer blobs.Close()
	var count int
	for blobs.Next() {
		var raw []byte
		if err := blobs.Scan(&raw); err != nil || len(raw) == 0 || bytes.Contains(raw, []byte("private")) {
			t.Fatal("unsealed project data", err)
		}
		count++
	}
	if err := blobs.Err(); err != nil || count != 8 {
		t.Fatal(count, err)
	}
	if _, err := s.SaveProjectTurn(in); !errors.Is(err, ErrRoomPluginsChanged) {
		t.Fatal("replayed turn", err)
	}
}

func TestProjectTurnRollback(t *testing.T) {
	s, in := projectTurnFixture(t)
	check := func(x ProjectTurn, want error) {
		t.Helper()
		got, err := s.SaveProjectTurn(x)
		if got != nil || err == nil || want != nil && !errors.Is(err, want) {
			t.Fatal("unexpected project write", err)
		}
		if rev, d, err := s.RoomDirectory(); err != nil || rev != 0 || d != "" {
			t.Fatal("roster committed", rev, err)
		}
		if rev, d, err := s.RoomPlugins(in.Room); err != nil || rev != 1 || d != "private previous" {
			t.Fatal("source changed", rev, err)
		}
		if rev, d, err := s.RoomPlugins(in.Child); err != nil || rev != 0 || d != "" {
			t.Fatal("child committed", rev, err)
		}
		for _, id := range []string{in.Room, in.Child} {
			if rows, err := s.RoomMessages(id, 0); err != nil || len(rows) != 0 {
				t.Fatal("messages committed", id, err)
			}
		}
	}
	stale := in
	stale.AccountRevision = 0
	check(stale, ErrRoomPluginsChanged)
	stale = in
	stale.Directory++
	check(stale, ErrRoomDirectoryChanged)
	stale = in
	stale.Revision++
	check(stale, ErrRoomPluginsChanged)
	if err := s.SaveRoomPlugins("taken", 0, 0, "existing"); err != nil {
		t.Fatal(err)
	}
	stale = in
	stale.Child = "taken"
	check(stale, ErrRoomPluginsChanged)
	if rev, d, err := s.RoomPlugins("taken"); err != nil || rev != 1 || d != "existing" {
		t.Fatal("existing room overwritten")
	}
	if _, err := s.db.Exec(`CREATE TRIGGER fail_child BEFORE INSERT ON room_messages
  WHEN NEW.room_id='child' AND EXISTS (SELECT 1 FROM room_messages WHERE room_id='child')
  BEGIN SELECT RAISE(ABORT, 'fixture'); END`); err != nil {
		t.Fatal(err)
	}
	check(in, nil)
	if err := s.SaveRoomPlugins(SetupAccountID, 1, 0, "revoked"); err != nil {
		t.Fatal(err)
	}
	check(in, ErrRoomPluginsChanged)
	if _, err := s.db.Exec("DELETE FROM room_plugins WHERE room_id=?", SetupAccountID); err != nil {
		t.Fatal(err)
	}
	check(in, ErrRoomPluginsChanged)
}

func TestProjectTurnInPlace(t *testing.T) {
	s, x := projectTurnFixture(t)
	in := ProjectTurn{
		Room: x.Room, Revision: 1, AccountRevision: 1,
		Snapshot: x.Snapshot, Question: x.Question, Answer: x.Answer, Author: RoomAssistant{ID: "lead", SetupID: "setup"},
	}
	if err := s.SaveRoomPlugins(SetupAccountID, 1, 0, "rotated"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveProjectTurn(in); !errors.Is(err, ErrRoomPluginsChanged) {
		t.Fatal("superseded authority", err)
	}
	in.AccountRevision = 2
	if got, err := s.SaveProjectTurn(in); err != nil || len(got) != 2 {
		t.Fatal(err)
	}
	if rev, d, err := s.RoomDirectory(); err != nil || rev != 0 || d != "" {
		t.Fatal("unexpected group", rev, err)
	}
	if rev, d, err := s.RoomPlugins(in.Room); err != nil || rev != 2 || d != in.Snapshot {
		t.Fatal("missing snapshot", rev, err)
	}
	if _, err := s.SaveAssistantTurn(in.Room, 0, 2, "ordinary", "hello", "hi", in.Author); err != nil {
		t.Fatal("ordinary chat", err)
	}
}

func TestProjectTurnSetupProjectDeleted(t *testing.T) {
	for _, assistant := range []string{"local", "global"} {
		t.Run(assistant, func(t *testing.T) {
			s, in := projectTurnFixture(t)
			project, err := s.SaveProject(Project{Name: "Engineering"})
			if err != nil {
				t.Fatal(err)
			}
			in.AccountProject = project.ID
			in.Room = "engineering"
			if assistant == "local" {
				if err := s.SaveRoomPlugins(in.Room, 0, 0, "local assistant"); err != nil {
					t.Fatal(err)
				}
			} else {
				if err := s.SaveRoomPlugins(DefaultAssistantID, 0, 0, "global assistant"); err != nil {
					t.Fatal(err)
				}
				in.AssistantRevision = 1
				in.Revision = 0 // first use would also create the group's settings
			}
			// The setup grant's revision and room directory both still match
			// the model's plan when its project disappears just before commit.
			if err := s.DeleteProject(project.ID); err != nil {
				t.Fatal(err)
			}
			if _, err := s.SaveProjectTurn(in); !errors.Is(err, ErrRoomPluginsChanged) {
				t.Fatalf("accepted plan after project deletion: %v", err)
			}
			if rev, _, err := s.RoomDirectory(); err != nil || rev != 0 {
				t.Fatal("unexpected project group", rev, err)
			}
			for room, expected := range map[string]int{in.Room: in.Revision, in.Child: 0} {
				if rev, _, err := s.RoomPlugins(room); err != nil || rev != expected {
					t.Fatal("unexpected settings write", room, rev, err)
				}
				if rows, err := s.RoomMessages(room, 0); err != nil || len(rows) != 0 {
					t.Fatal("unexpected messages", room, err)
				}
			}
		})
	}
}
