package app

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"agentmux/internal/store"
)

func TestProjectDeleteCheckedImpactAndRetention(t *testing.T) {
	o, d, a, b, _ := newPluginTest(t)
	db := o.core.Store
	service := NewTreeService(o.core)
	group := d.Groups[0]
	id := group.ProjectID
	if _, err := o.RoomSetArchived(a, true); err != nil {
		t.Fatal(err)
	}
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	d.ProjectKnowledge = []RoomProjectDocument{projectDocument(id, "private-note")}
	if d, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	agent, err := db.GetAgent(b)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := db.GetWorkspace(agent.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.ReplaceTabs([]store.TerminalTab{{ID: "persist", Title: "open session", Kind: "agent", AgentID: b, WorkspaceID: ws.ID, ServerID: ws.ServerID, TmuxSession: "keep"}}); err != nil {
		t.Fatal(err)
	}
	for _, scope := range []string{"project", "department"} {
		if _, err = db.AddKnowledgeFile(store.KnowledgeScope{Scope: scope, ScopeID: id}, "private-file", "source", []store.KnowledgeChunk{{Location: "1", Text: "private-content"}}, ""); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = db.InsertMemory(store.Memory{Scope: store.ScopeProject, ProjectID: id, Body: "private-memory"}); err != nil {
		t.Fatal(err)
	}
	if _, err = db.InsertMemory(store.Memory{Scope: store.ScopeGlobal, Body: "preserved"}); err != nil {
		t.Fatal(err)
	}
	if _, err = o.RoomPost(group.ID, "private-message"); err != nil {
		t.Fatal(err)
	}
	if err = db.SaveRoomPlugins(group.ID, 0, d.Revision, `{"entries":[]}`); err != nil {
		t.Fatal(err)
	}
	for _, status := range []string{"queued", "scheduled", "running", "accepted"} {
		onboardTask(t, o, group.ID, d.Revision, status, false)
	}
	onboardTask(t, o, group.ID, d.Revision, "running", true)
	onboardTask(t, o, "all", d.Revision, "running", false)
	preview, err := service.ProjectDeletePreview(id)
	if err != nil || preview.ID != id || preview.Name == "" || preview.Revision == "" || preview.Workspaces != 1 || preview.Agents != 2 || preview.Archived != 1 || preview.Files != 1 || preview.Documents != 1 || preview.Memories != 1 || preview.Groups != 1 || preview.Running != 1 || preview.Queued != 2 {
		t.Fatalf("incorrect impact: %+v, %v", preview, err)
	}
	if raw, err := json.Marshal(preview); err != nil || strings.Contains(string(raw), "private-") || strings.Contains(string(raw), b) || strings.Contains(string(raw), group.ID) {
		t.Fatal("preview leaked linked data", err)
	}
	var events []string
	o.core.SetEmitter(func(name string, _ any) { events = append(events, name) })
	if err = service.DeleteProjectChecked(id, "wrong"); !errors.Is(err, store.ErrProjectDeleteChanged) || len(events) > 0 || !db.ProjectExists(id) {
		t.Fatal("unconfirmed deletion", err)
	}
	if err = service.DeleteProjectChecked(id, preview.Revision); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(events, "tree:changed") || !slices.Contains(events, "rooms:changed") {
		t.Fatal("no invalidation", events)
	}
	if db.ProjectExists(id) {
		t.Fatal("project survived deletion")
	}
	if _, err = db.GetWorkspace(ws.ID); err == nil {
		t.Fatal("workspace survived deletion")
	}
	if employees, err := db.ListAgentRecords(); err != nil || len(employees) != 0 {
		t.Fatal("active or archived employees retained", err)
	}
	if n, err := db.CountMemories(store.MemoryFilter{}); err != nil || n != 1 {
		t.Fatal("wrong memory scope", err)
	}
	if files, err := db.ListKnowledgeFiles(nil, false); err != nil || len(files) != 1 || files[0].Scope != "department" {
		t.Fatal("wrong file scope", err)
	}
	if tabs, err := db.ListTabs(); err != nil || len(tabs) != 1 || tabs[0].TmuxSession != "keep" {
		t.Fatal("lost terminal", err)
	}
	if _, err = db.GetServer(ws.ServerID); err != nil {
		t.Fatal("deleted host", err)
	}
	if d, err = o.RoomDirectory(); err != nil || len(d.ProjectKnowledge) != 0 || len(d.Groups) != 2 || d.Groups[0].ProjectID != id {
		t.Fatal("room scope removed or widened", err)
	}
	if msgs, err := db.RoomMessages(group.ID, 0); err != nil || len(msgs) != 6 {
		t.Fatal("lost chat history", err)
	}
	if _, book, err := db.RoomPlugins(group.ID); err != nil || book == "" {
		t.Fatal("lost room settings", err)
	}
	if runs, err := o.TeamRuns(); err != nil || len(runs) != 6 {
		t.Fatal("lost collaboration history", err)
	}
	if err = service.DeleteProjectChecked(id, preview.Revision); !errors.Is(err, store.ErrProjectDeleteChanged) {
		t.Fatal("successful replay of deletion", err)
	}
}

func TestProjectDeleteCheckedRejectsChangedDependencies(t *testing.T) {
	o, d, _, worker, _ := newPluginTest(t)
	db := o.core.Store
	service := NewTreeService(o.core)
	id := d.Groups[0].ProjectID
	agent, err := db.GetAgent(worker)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := db.GetWorkspace(agent.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	preview := func() store.ProjectDeletePreview {
		t.Helper()
		v, err := service.ProjectDeletePreview(id)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	stale := func(v store.ProjectDeletePreview) {
		t.Helper()
		if err := service.DeleteProjectChecked(id, v.Revision); !errors.Is(err, store.ErrProjectDeleteChanged) || !db.ProjectExists(id) {
			t.Fatal("stale confirmation accepted", err)
		}
	}
	before := preview()
	child, err := db.SaveWorkspace(store.Workspace{ProjectID: id, ServerID: ws.ServerID, Name: "new", RemotePath: "/new"})
	if err != nil {
		t.Fatal(err)
	}
	stale(before)
	before = preview()
	if _, err = db.SaveAgent(store.Agent{WorkspaceID: child.ID, Name: "new", Command: "codex"}); err != nil {
		t.Fatal(err)
	}
	stale(before)
	before = preview()
	if err = db.DeleteAgent(worker); err != nil {
		t.Fatal(err)
	}
	if _, err = db.SaveAgent(store.Agent{WorkspaceID: ws.ID, Name: agent.Name, Command: agent.Command}); err != nil {
		t.Fatal(err)
	}
	stale(before) // same count and display name, different employee
	before = preview()
	if _, err = db.InsertMemory(store.Memory{Scope: store.ScopeProject, ProjectID: id, Body: "new memory"}); err != nil {
		t.Fatal(err)
	}
	stale(before)
	before = preview()
	onboardTask(t, o, d.Groups[0].ID, d.Revision, "running", false)
	stale(before)
	before = preview()
	if _, err = db.SaveProject(store.Project{ID: id, Name: "renamed"}); err != nil {
		t.Fatal(err)
	}
	stale(before)
	before = preview()
	if _, err = db.SaveProject(store.Project{Name: "unrelated"}); err != nil {
		t.Fatal(err)
	}
	if _, err = o.RoomPost(d.Groups[0].ID, "ordinary message"); err != nil {
		t.Fatal(err)
	}
	if err = service.DeleteProjectChecked(id, before.Revision); err != nil {
		t.Fatal("unrelated change blocked deletion", err)
	}
}
