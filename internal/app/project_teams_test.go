package app

import (
	"path"
	"slices"
	"testing"

	"agentmux/internal/store"
)

// Use the real manual planner and the local employee in newPluginTest. The
// fixture never starts a worker and the intake route below only records a todo.
func projectTeamDraft(t *testing.T, o *OrchService, d RoomDirectory, room, agentID, goal string) TeamRun {
	t.Helper()
	a, err := o.core.Store.GetAgent(agentID)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := o.core.Store.GetWorkspace(a.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	if !path.IsAbs(ws.RemotePath) {
		// The local planner expects a POSIX path even on Windows (WSL).
		ws.RemotePath = "/project-test"
		if _, err = o.core.Store.SaveWorkspace(ws); err != nil {
			t.Fatal(err)
		}
	}
	r, err := o.TeamPlan(TeamRequest{
		Goal: goal, RoomID: room, DirectoryRevision: d.Revision,
		Mode: "parallel", Planner: "manual",
		Members:     []TeamMember{{AgentID: agentID, WorkspaceID: ws.ID, ProjectID: ws.ProjectID, ServerID: ws.ServerID}},
		Assignments: []TeamAssignment{{Instruction: "private planning notes", ReadOnly: true}},
	})
	if err != nil || r.Status != "draft" {
		t.Fatalf("manual draft for %s: %v", room, err)
	}
	return r
}

func TestProjectTeamsIntakeAndChatIsolation(t *testing.T) {
	o, d, _, worker, _ := newPluginTest(t)
	if _, err := o.SaveConfig(OrchConfig{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	group, unbound := d.Groups[0], d.Groups[1]
	r := projectTeamDraft(t, o, d, group.ID, worker, "Review checkout")
	// The same employee also works in a company chat and an unbound room.
	// A workspace project alone does not establish project ownership.
	personal := projectTeamDraft(t, o, d, unbound.ID, worker, "Unassigned work")
	company := projectTeamDraft(t, o, d, "all", worker, "Company work")
	if _, err := o.RoomPost(group.ID, "ordinary room post"); err != nil {
		t.Fatal(err)
	}
	for _, status := range []string{"running", "accepted", "failed"} {
		onboardTask(t, o, group.ID, d.Revision, status, true)
	}
	check := func(run TeamRun, bucket string) {
		t.Helper()
		counts, err := o.ProjectTeamCounts()
		want := store.ProjectTeamCount{ProjectID: group.ProjectID, RoomID: group.ID, Status: run.Status, Count: 1}
		if err != nil || len(counts) != 1 || counts[0] != want {
			t.Fatalf("wrong project counts for %s: %+v, %v", run.Status, counts, err)
		}
		trend, err := o.ProjectTeamTrend(group.ProjectID, 7, "Asia/Shanghai")
		if err != nil || trend.Stale != 0 || len(trend.Days) != 7 {
			t.Fatal("unexpected trend", trend, err)
		}
		var date string
		total := 0
		for _, day := range trend.Days {
			if day.Created != 0 {
				date = day.Date
				total += day.Created
			}
		}
		items, err := o.ProjectTeamDetails(group.ProjectID, group.ID, bucket, date, false, "Asia/Shanghai")
		if err != nil || total != 1 || len(items) != 1 || items[0].ID != run.ID || items[0].CreatedAt <= 0 || items[0].Status != run.Status {
			t.Fatal("trend lost the original creation or included chat", trend, items, err)
		}
		for _, scope := range [][3]string{{"", "", ""}, {group.ProjectID, "", bucket}, {"", group.ID, bucket}, {group.ProjectID, group.ID, bucket}} {
			rows, err := o.ProjectTeams(scope[0], scope[1], scope[2])
			if err != nil || len(rows) != 1 {
				t.Fatalf("wrong task set for %v: %+v, %v", scope, rows, err)
			}
			got := rows[0]
			if got.Chat || got.ID != run.ID || got.ProjectID != group.ProjectID || got.RoomID != group.ID || got.Goal != run.Goal || got.Status != run.Status || got.Revision != run.Revision {
				t.Fatalf("incorrect task projection for %v: %+v", scope, got)
			}
		}
	}
	check(r, "pending")
	todo, err := o.TeamSubmit(r.ID, r.Revision, []TeamAssignment{r.Tasks[0].TeamAssignment}, "todo", "")
	if err != nil || todo.Status != "todo" {
		t.Fatal("save todo", err)
	}
	check(todo, "pending")
	cancelled, err := o.TeamSchedule(todo.ID, todo.Revision, "cancel", 0)
	if err != nil || cancelled.Status != "cancelled" {
		t.Fatal("withdraw todo", err)
	}
	check(cancelled, "cancelled")
	if rows, err := o.ProjectTeams("", "", "pending"); err != nil || len(rows) != 0 {
		t.Fatal("cancelled task still pending", err)
	}
	if _, err := o.ProjectTeams("", "", "invalid"); err == nil {
		t.Fatal("unknown bucket widened the result")
	}
	// Giving a room a project later does not import its earlier drafts.
	d.Groups[1].ProjectID = group.ProjectID
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	check(cancelled, "cancelled")
	second := projectTeamDraft(t, o, d, unbound.ID, worker, "Newly scoped work")
	rows, err := o.ProjectTeams(group.ProjectID, unbound.ID, "")
	if err != nil || len(rows) != 1 || rows[0].ID != second.ID {
		t.Fatal("room filter inherited unrelated drafts", err)
	}
	counts, err := o.ProjectTeamCounts()
	if err != nil || len(counts) != 2 ||
		!slices.Contains(counts, store.ProjectTeamCount{ProjectID: group.ProjectID, RoomID: group.ID, Status: "cancelled", Count: 1}) ||
		!slices.Contains(counts, store.ProjectTeamCount{ProjectID: group.ProjectID, RoomID: unbound.ID, Status: "draft", Count: 1}) {
		t.Fatalf("expected separate counts for two rooms in one project: %+v, %v", counts, err)
	}
	original, err := o.TeamRuns()
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{personal.ID, company.ID, r.ID, second.ID} {
		if !slices.ContainsFunc(original, func(v store.TeamInfo) bool { return v.ID == id }) {
			t.Fatal("task disappeared from collaboration history", id)
		}
	}
}

func TestProjectTeamsKeepOriginalRoomGeneration(t *testing.T) {
	o, d, _, worker, _ := newPluginTest(t)
	if _, err := o.SaveConfig(OrchConfig{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	group := d.Groups[0]
	first := projectTeamDraft(t, o, d, group.ID, worker, "Initial project")
	todo, err := o.TeamSubmit(first.ID, first.Revision, []TeamAssignment{first.Tasks[0].TeamAssignment}, "todo", "")
	if err != nil {
		t.Fatal(err)
	}
	next, err := o.core.Store.SaveProject(store.Project{Name: "New project"})
	if err != nil {
		t.Fatal(err)
	}
	save := func() {
		t.Helper()
		d, err = o.SaveRoomDirectory(d)
		if err != nil {
			t.Fatal(err)
		}
	}
	noTasks := func() {
		t.Helper()
		counts, err := o.ProjectTeamCounts()
		if err != nil || len(counts) != 0 {
			t.Fatalf("stale project count: %+v, %v", counts, err)
		}
		rows, err := o.ProjectTeams("", "", "")
		if err != nil || len(rows) != 0 {
			t.Fatalf("stale project work: %+v, %v", rows, err)
		}
		trend, err := o.ProjectTeamTrend("", 30, "UTC")
		if err != nil || trend.Stale != 0 || slices.ContainsFunc(trend.Days, func(v store.ProjectTeamDay) bool { return v.Created != 0 || v.Accepted != 0 }) {
			t.Fatal("stale project trend", trend, err)
		}
		if details, err := o.ProjectTeamDetails("", "", "", "", false, "UTC"); err != nil || len(details) != 0 {
			t.Fatal("stale project details", details, err)
		}
	}
	d.Groups[0].Name = "Renamed team"
	save()
	if rows, err := o.ProjectTeams(group.ProjectID, group.ID, ""); err != nil || len(rows) != 1 || rows[0].ID != first.ID {
		t.Fatal("rename invalidated the binding", err)
	}
	d.Groups[0].ProjectID = next.ID
	d.Groups[0].Roles = map[string][]string{}
	save()
	noTasks()
	// The owner can withdraw the original assignment from collaboration
	// history. That later status write must not move it into the new project.
	if _, err := o.TeamSchedule(todo.ID, todo.Revision, "cancel", 0); err != nil {
		t.Fatal(err)
	}
	noTasks()
	d.Groups[0] = group // A stale client echoes the old generation stamp.
	save()
	noTasks()
	replacement := projectTeamDraft(t, o, d, group.ID, worker, "Fresh approval")
	if rows, err := o.ProjectTeams(next.ID, group.ID, ""); err != nil || len(rows) != 0 {
		t.Fatal("project and room filters were not intersected", err)
	}
	if rows, err := o.ProjectTeams("", "", ""); err != nil || len(rows) != 1 || rows[0].ID != replacement.ID {
		t.Fatal("old scope reappeared after new work", err)
	}
	d.Groups = d.Groups[1:]
	save()
	d.Groups = append(d.Groups, group)
	save()
	noTasks()
	for _, run := range []TeamRun{first, replacement} {
		if got, err := o.TeamGet(run.ID); err != nil || got.Goal != run.Goal {
			t.Fatal("old work should remain available in collaboration history", err)
		}
	}
}
