package app

import (
	"encoding/json"
	"fmt"
	"maps"
	"strconv"
	"strings"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func globalTestRun(t *testing.T, o *OrchService, room string, rev int, goal, reply string, chat bool) string {
	t.Helper()
	id := uuid.NewString()
	r := teamRecord{TeamRun: TeamRun{
		TeamInfo: store.TeamInfo{ID: id, RoomID: room, Status: "accepted", Goal: goal, Chat: chat},
		Tasks: []TeamTask{{AgentName: "Ming", Result: reply, EndedAtMS: 10, Error: "private-cli-log",
			TeamAssignment: TeamAssignment{Instruction: "private-instruction"}}},
	}, Targets: []string{"private-target"}, Patches: []string{"private-patch"}, directoryRevision: rev}
	if err := persistTeam(o.core.Store, &r); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestGlobalSearchOperatorScopeAndExcerpts(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	db := o.core.Store
	g := d.Groups[0]
	dep := uuid.NewString()
	d.Departments = []RoomDepartment{{ID: dep, Name: "test"}}
	d.Knowledge = []RoomKnowledge{
		{ID: uuid.NewString(), Title: "company", Body: "starfish company"},
		{ID: uuid.NewString(), Title: "department", Body: "starfish group", DepartmentID: dep},
	}
	d.ProjectKnowledge = []RoomProjectDocument{{RoomKnowledge: RoomKnowledge{
		ID: uuid.NewString(), Title: "Starfish project", Body: "old note", ProjectID: g.ProjectID,
	}}}
	d, err := o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	d.ProjectKnowledge[0].Body = "current note"
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	w := WorkflowTemplate{ID: uuid.NewString(), RoomID: g.ID, Name: "QA Workflow", Steps: []WorkflowStep{{
		Name: "test", TeamAssignment: TeamAssignment{ReadOnly: true, Instruction: "Check Starfish"},
	}}}
	if _, err = o.SaveWorkflowCatalog(0, d.Revision, g.ID, []WorkflowTemplate{w}, w.ID); err != nil {
		t.Fatal(err)
	}
	f, err := db.AddKnowledgeFile(store.KnowledgeScope{Scope: "project", ScopeID: g.ProjectID}, "api.md", "digest",
		[]store.KnowledgeChunk{{Text: "start"}, {Text: "Starfish data"}}, "")
	if err != nil {
		t.Fatal(err)
	}
	// The directory must be authoritative even if a stale department row
	// somehow remains in the file index.
	_, err = db.AddKnowledgeFile(store.KnowledgeScope{Scope: "department", ScopeID: uuid.NewString()}, "private-file", "other",
		[]store.KnowledgeChunk{{Text: "Starfish data"}}, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.InsertMemory(store.Memory{Title: "Starfish memory", Body: "private-memory-body", Scope: store.ScopeProject, ProjectID: g.ProjectID}); err != nil {
		t.Fatal(err)
	}
	if _, err = db.InsertSkill(store.Skill{Name: "Starfish skill", Description: "private-skill-body", Scope: store.SkillProject, ProjectIDs: []string{g.ProjectID}}); err != nil {
		t.Fatal(err)
	}
	message, err := o.RoomPost(g.ID, "ｓｔａｒｆｉｓｈ 原型")
	if err != nil {
		t.Fatal(err)
	}
	if err = db.SaveRoomPlugins("all", 0, d.Revision, "{}"); err != nil {
		t.Fatal(err)
	}
	if _, err = db.SaveAssistantTurn("all", d.Revision, 1, "{}", "ask", "Starfish answer", store.RoomAssistant{ID: "bot", Name: "Assistant", Role: "private-role"}); err != nil {
		t.Fatal(err)
	}
	globalTestRun(t, o, g.ID, d.Revision, "What changed?", strings.Repeat("测", 240)+"StarFish reply", true)
	order := globalTestRun(t, o, g.ID, d.Revision, "Build", "Starfish report", false)
	globalTestRun(t, o, "", d.Revision, "starfish advanced", "confirmed", false)
	res, err := o.GlobalSearch("  sTaRfIsH ", "")
	if err != nil || res.Next != "" {
		t.Fatal(res, err)
	}
	counts := map[string]int{}
	seenMessage, seenTask := false, false
	for _, hit := range res.Hits {
		counts[hit.Kind]++
		if hit.RoomID == g.ID && hit.ScopeStamp != g.ScopeStamp {
			t.Fatal("navigation stamp missing", hit)
		}
		if hit.Kind == "message" && hit.ID == strconv.FormatInt(message.ID, 10) {
			seenMessage = true
		}
		if hit.ID == order {
			seenTask = hit.Kind == "task" && hit.Status == "accepted"
		}
		if hit.Kind == "file" && (hit.Part != 2 || hit.Version != 1 || hit.ID != f.ID || hit.ScopeID != g.ProjectID || hit.Scope != "project") {
			t.Fatal("wrong file target", hit)
		}
		if hit.Kind == "knowledge" && hit.Scope == "project" && hit.Version != 2 {
			t.Fatal(hit)
		}
		if hit.Kind == "workflow" && (hit.ID != w.ID || hit.RoomID != g.ID) {
			t.Fatal(hit)
		}
		if !strings.Contains(foldSearch(hit.Title+hit.Detail), "starfish") {
			t.Fatal("excerpt missed match", hit)
		}
		if hit.Kind == "memory" || hit.Kind == "skill" {
			if hit.Detail != "" {
				t.Fatal("unexpected library details", hit)
			}
		}
	}
	if !maps.Equal(counts, map[string]int{"task": 2, "message": 3, "knowledge": 3, "workflow": 1, "file": 1, "skill": 1, "memory": 1}) || !seenTask || !seenMessage {
		t.Fatal(counts, res.Hits)
	}
	for _, q := range []string{"private-", "old note", "%_"} {
		if got, err := o.GlobalSearch(q, ""); err != nil || len(got.Hits) != 0 {
			t.Fatal("unauthorized/private source", q, got, err)
		}
	}
	if err := db.DeleteProject(g.ProjectID); err != nil {
		t.Fatal(err)
	}
	after, err := o.GlobalSearch("starfish", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, hit := range after.Hits {
		if hit.Scope == "project" || hit.Kind == "memory" || hit.Kind == "skill" {
			t.Fatal("deleted project", hit)
		}
	}
}

func TestGlobalSearchBoundedPagingAndCredentials(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	g := d.Groups[0]
	linkTestCloud(t, hostCloudFixture(t, o), g.ID, CloudInput{Provider: "openai", Name: "Someone", EnvironmentID: "env_id"})
	for _, text := range []string{
		"needle credential private-api-key", "needle password: hidden-user-secret", "needle 密钥：隐藏",
		"needle ghp_abcdefghijklmnopqrstuvwxyz", "needle https://someone:secret@local.example",
		"needle ｇｈｐ＿abcdefghijklmnopqrstuvwxyz", "needle ＡＰＩ　ＫＥＹ：unknown",
	} {
		if _, err := o.RoomPost(g.ID, text); err != nil {
			t.Fatal(err)
		}
	}
	page, err := o.GlobalSearch("needle", "")
	if err != nil || len(page.Hits) != 0 {
		t.Fatal("credential visible", page, err)
	}
	if _, err := o.RoomPost(g.ID, "earliest"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 109; i++ {
		if _, err := o.RoomPost(g.ID, fmt.Sprintf("ordinary item %d", i)); err != nil {
			t.Fatal(err)
		}
	}
	page, err = o.GlobalSearch("earliest", "")
	if err != nil || len(page.Hits) != 0 || page.Next == "" {
		t.Fatal("expected bounded miss", page, err)
	}
	next, err := o.GlobalSearch("earliest", page.Next)
	if err != nil || len(next.Hits) != 1 || next.Next != "" {
		t.Fatal(next, err)
	}
	for _, bad := range []string{strings.Repeat("x", 600), "not a cursor", page.Next} {
		if _, err := o.GlobalSearch("another", bad); err == nil {
			t.Fatal("accepted wrong cursor")
		}
	}
	if _, err := o.GlobalSearch(strings.Repeat("x", 129), ""); err == nil {
		t.Fatal("accepted oversized query")
	}
	seen := map[string]bool{}
	cursor := ""
	for n := 0; n < 20; n++ {
		part, err := o.GlobalSearch("ordinary", cursor)
		if err != nil || len(part.Hits) > 8 {
			t.Fatal(part, err)
		}
		for _, hit := range part.Hits {
			if seen[hit.ID] {
				t.Fatal("repeated hit", hit.ID)
			}
			seen[hit.ID] = true
		}
		cursor = part.Next
		if cursor == "" {
			break
		}
	}
	if len(seen) != 109 || cursor != "" {
		t.Fatal("missing results", len(seen))
	}
	globalTestRun(t, o, g.ID, d.Revision, "deleted-team", "", false)
	d.Groups = d.Groups[1:]
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	d.Groups = append(d.Groups, g)
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	if _, err = o.GlobalSearch("earliest", page.Next); err == nil {
		t.Fatal("used obsolete directory")
	}
	if got, err := o.GlobalSearch("deleted-team", ""); err != nil || len(got.Hits) > 0 {
		t.Fatal(got, err)
	}
}

func TestGlobalSearchFilePagesAndLargeReports(t *testing.T) {
	o, _, _ := newRoomFixture(t)
	parts := make([]store.KnowledgeChunk, 101)
	for i := range parts {
		parts[i].Text = "module"
	}
	parts[100].Text = "boundary old"
	_, err := o.core.Store.AddKnowledgeFile(store.KnowledgeScope{Scope: "company"}, "boundary.txt", "digest", parts, "")
	if err != nil {
		t.Fatal(err)
	}
	r := teamRecord{TeamRun: TeamRun{TeamInfo: store.TeamInfo{ID: uuid.NewString(), RoomID: "all", Goal: "task", Status: "accepted"},
		Tasks: []TeamTask{{Result: "boundary reply", EndedAtMS: 99}}}, Patches: []string{strings.Repeat("private", 12000)}}
	if err := persistTeam(o.core.Store, &r); err != nil {
		t.Fatal(err)
	}
	page, err := o.GlobalSearch("boundary", "")
	if err != nil || len(page.Hits) != 2 || page.Next == "" {
		t.Fatal(page, err)
	}
	body, _ := json.Marshal(page)
	if strings.Contains(string(body), "private") {
		t.Fatal("patch leaked")
	}
	last, err := o.GlobalSearch("boundary", page.Next)
	if err != nil || len(last.Hits) != 1 || last.Hits[0].Part != 101 || last.Next != "" {
		t.Fatal(last, err)
	}
}

func TestGlobalSearchEmployeeMemoryRecheck(t *testing.T) {
	o, id, _ := newRoomFixture(t)
	db := o.core.Store
	m, err := db.InsertMemory(store.Memory{Scope: store.ScopeAgent, AgentID: id, Title: "Staff scope", Body: "private"})
	if err != nil {
		t.Fatal(err)
	}
	check := func(want int) {
		t.Helper()
		page, err := o.GlobalSearch("Staff scope", "")
		if err != nil || len(page.Hits) != want {
			t.Fatal(page, err)
		}
		rows, err := db.ListMemories(store.MemoryFilter{ID: m.ID, Visible: true})
		if err != nil || len(rows) != want {
			t.Fatal(len(rows), err)
		}
	}
	check(1)
	if _, err := db.SaveRoomEmployee(store.Agent{ID: id, Archived: true}, false, 0, "{}"); err != nil {
		t.Fatal(err)
	}
	check(0)
	if n, err := db.CountMemories(store.MemoryFilter{ID: m.ID}); err != nil || n != 1 {
		t.Fatal("ordinary library unexpectedly changed", n, err)
	}
}
