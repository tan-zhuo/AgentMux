package store

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

func teamProjects(t *testing.T) (*Store, string, string) {
	t.Helper()
	s := newRoomStore(t)
	add := func(name string) string {
		p, err := s.SaveProject(Project{Name: name})
		if err != nil {
			t.Fatal(err)
		}
		return p.ID
	}
	return s, add("left"), add("right")
}

func saveProjectRun(t *testing.T, s *Store, dir int, room, id, status string, chat bool) TeamInfo {
	t.Helper()
	i, err := s.SaveTeamForRoom(TeamInfo{
		ID: id, Goal: "private " + id, RoomID: room, ProjectID: "untrusted", Status: status, Chat: chat,
	}, "private payload", dir)
	if err != nil || i.ProjectID != "" {
		t.Fatal("initial scope must come from the directory", i, err)
	}
	return i
}

func TestProjectTeamsFullCountsAndScopedHistory(t *testing.T) {
	s, left, right := teamProjects(t)
	d := fmt.Sprintf(`{"groups":[{"id":"a","projectId":%q},{"id":"b","projectId":%q,"scopeStamp":"second"},
		{"id":"c","projectId":%q,"scopeStamp":"third"},{"id":"unbound"}]}`, left, left, right)
	if err := s.SaveRoomDirectory(0, d, nil); err != nil {
		t.Fatal(err)
	}
	expected := map[ProjectTeamCount]bool{}
	for _, status := range []string{"draft", "todo", "scheduling", "queued", "scheduled", "running", "review", "failed", "accepted", "cancelled"} {
		saveProjectRun(t, s, 1, "a", status, status, false)
		expected[ProjectTeamCount{RoomID: "a", ProjectID: left, Status: status, Count: 1}] = true
	}
	for i := 0; i < 105; i++ {
		saveProjectRun(t, s, 1, "b", fmt.Sprint(i), "running", false)
	}
	expected[ProjectTeamCount{RoomID: "b", ProjectID: left, Status: "running", Count: 105}] = true
	saveProjectRun(t, s, 1, "c", "right", "failed", false)
	expected[ProjectTeamCount{RoomID: "c", ProjectID: right, Status: "failed", Count: 1}] = true
	for _, room := range []string{"", "all", "unbound", "unknown"} {
		saveProjectRun(t, s, 1, room, "ignored-"+room, "running", false)
	}
	saveProjectRun(t, s, 1, "a", "unanswered", "failed", true)
	saveProjectRun(t, s, 1, "a", "answered", "accepted", true)
	// Equal timestamps must sort by insertion order. Payloads are never
	// needed by either projection, and counts do not load goals either.
	if _, err := s.db.Exec("UPDATE team_runs SET updated_at=1,payload=randomblob(8)"); err != nil {
		t.Fatal(err)
	}
	counts, err := s.ProjectTeamCounts()
	if err != nil || len(counts) != len(expected) {
		t.Fatal(counts, err)
	}
	for _, c := range counts {
		if !expected[c] {
			t.Fatal("incorrect count", c)
		}
		delete(expected, c)
	}
	for _, tc := range []struct {
		project, room, bucket string
		n                     int
		first                 string
	}{
		{"", "", "", 100, "right"}, {left, "", "", 100, "104"}, {"", "b", "running", 100, "104"},
		{"", "a", "", 10, "cancelled"}, {left, "a", "pending", 5, "scheduled"}, {"", "", "failed", 2, "right"},
		{left, "", "failed", 1, "failed"}, {right, "a", "", 0, ""}, {right, "", "failed", 1, "right"},
		{"", "a", "running", 1, "running"}, {"", "a", "review", 1, "review"}, {"", "a", "accepted", 1, "accepted"}, {"", "a", "cancelled", 1, "cancelled"},
	} {
		rows, err := s.ProjectTeams(tc.project, tc.room, tc.bucket)
		if err != nil || rows == nil || len(rows) != tc.n || tc.n > 0 && rows[0].ID != tc.first {
			t.Fatalf("filters %+v got %d %v", tc, len(rows), err)
		}
		for _, r := range rows {
			want := left
			if r.RoomID == "c" {
				want = right
			}
			if r.ProjectID != want || r.Chat || r.Goal != "private "+r.ID || tc.room != "" && tc.room != r.RoomID {
				t.Fatal(r)
			}
		}
	}
	if _, err := s.ProjectTeams("", "", "draft"); err == nil {
		t.Fatal("accepted unknown bucket")
	}
	if _, err := s.db.Exec("UPDATE team_runs SET goal=randomblob(8)"); err != nil {
		t.Fatal(err)
	}
	if rows, err := s.ProjectTeamCounts(); err != nil || len(rows) != len(counts) {
		t.Fatal("count needed goals", err)
	}
}

func TestProjectTeamsRejectChangedBindings(t *testing.T) {
	s, left, right := teamProjects(t)
	revision := 0
	bind := func(project, stamp string) {
		t.Helper()
		d := fmt.Sprintf(`{"groups":[{"id":"group","projectId":%q,"scopeStamp":%q}]}`, project, stamp)
		var removed []string
		if project == "" {
			d = `{"groups":[]}`
			removed = []string{"group"}
		}
		if err := s.SaveRoomDirectory(revision, d, removed); err != nil {
			t.Fatal(err)
		}
		revision++
	}
	check := func(id, project, status string) {
		t.Helper()
		rows, err := s.ProjectTeams("", "", "")
		if err != nil {
			t.Fatal(err)
		}
		counts, err := s.ProjectTeamCounts()
		if err != nil {
			t.Fatal(err)
		}
		if id == "" {
			if len(rows) != 0 || len(counts) != 0 {
				t.Fatal("leaked old room or project", rows, counts)
			}
		} else if len(rows) != 1 || rows[0].ID != id || rows[0].ProjectID != project || rows[0].Status != status ||
			len(counts) != 1 || counts[0] != (ProjectTeamCount{RoomID: "group", ProjectID: project, Status: status, Count: 1}) {
			t.Fatal(rows, counts)
		}
	}
	check("", "", "")
	bind(left, "first")
	original := saveProjectRun(t, s, revision, "group", "job", "draft", false)
	bind(left, "first") // unrelated room directory change
	check("job", left, "draft")
	original.Status = "review"
	original, err := s.SaveTeam(original, "review")
	if err != nil {
		t.Fatal(err)
	}
	check("job", left, "review")
	bind(right, "second")
	check("", "", "")
	original.Status = "accepted"
	if _, err := s.SaveTeam(original, "late result"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveTeamForRoom(TeamInfo{ID: "late draft", RoomID: "group"}, "stale", revision-1); !errors.Is(err, ErrRoomDirectoryChanged) {
		t.Fatal(err)
	}
	check("", "", "")
	saveProjectRun(t, s, revision, "group", "other", "failed", false)
	check("other", right, "failed")
	bind(left, "third")
	check("", "", "") // A -> B -> A cannot revive the old A generation
	saveProjectRun(t, s, revision, "group", "before-delete", "running", false)
	bind("", "")
	bind(left, "third") // even a replayed stamp cannot resurrect detached orders
	check("", "", "")
	saveProjectRun(t, s, revision, "group", "last", "review", false)
	check("last", left, "review")
	if err := s.DeleteProject(left); err != nil {
		t.Fatal(err)
	}
	check("", "", "")
	if all, err := s.ListTeams(); err != nil || len(all) != 5 {
		t.Fatal("lost global history", all, err)
	} else {
		for _, i := range all {
			if i.ProjectID != "" {
				t.Fatal("service history assigned current project")
			}
		}
	}
}

func TestProjectTeamsLegacySnapshot(t *testing.T) {
	for _, oldPlugins := range []bool{false, true} {
		s, project, _ := teamProjects(t)
		d := fmt.Sprintf(`{"groups":[{"id":"group","projectId":%q}]}`, project)
		if err := s.SaveRoomDirectory(0, d, nil); err != nil {
			t.Fatal(err)
		}
		old := saveProjectRun(t, s, 1, "group", "old-linked", "running", false)
		var scope string
		if err := s.db.QueryRow("SELECT project_scope FROM team_runs WHERE id=?", old.ID).Scan(&scope); err != nil || scope == "" || strings.Contains(scope, project) {
			t.Fatal("invalid project projection", err)
		}
		if _, err := s.db.Exec("DROP INDEX idx_team_project_scope; ALTER TABLE team_runs DROP COLUMN project_scope"); err != nil {
			t.Fatal(err)
		}
		if oldPlugins {
			if _, err := s.db.Exec("DROP TABLE room_plugins"); err != nil {
				t.Fatal(err)
			}
		}
		if err := checkSnapshot(t.Context(), s.db, false); err == nil {
			t.Fatal("partial new backup accepted")
		}
		if err := checkSnapshot(t.Context(), s.db, true); err != nil {
			t.Fatal(err)
		}
		migrate(s.db)
		old.Status = "accepted"
		if _, err := s.SaveTeam(old, "done"); err != nil {
			t.Fatal(err)
		}
		if rows, err := s.ProjectTeams(project, "", ""); err != nil || len(rows) != 0 {
			t.Fatal("reconstructed unproven legacy binding", rows, err)
		}
		saveProjectRun(t, s, 1, "group", "new-linked", "running", false)
		if rows, err := s.ProjectTeams(project, "", ""); err != nil || len(rows) != 1 || rows[0].ID != "new-linked" {
			t.Fatal(rows, err)
		}
		if all, err := s.ListTeams(); err != nil || len(all) != 3 {
			t.Fatal("legacy records lost", all, err)
		}
	}
}
