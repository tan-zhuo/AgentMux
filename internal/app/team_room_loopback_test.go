//go:build linux && agentmux_loopback

package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agentmux/internal/store"
)

// A remote fixture writes its prompt in one workspace. The local reviewer
// gets its report over the scheduler, with no access to the writer's context
// through the prompt. The endpoints still share a physical machine.
func TestRoomTeamSSHReport(t *testing.T) {
	o, req, local := newTeamServiceTest(t)
	home := t.TempDir()
	server := teamEndpoint(t, o, "remote-writer", home)
	dir := filepath.Join(home, "writer")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "codex"), []byte(teamFixtureCLI), 0700); err != nil {
		t.Fatal(err)
	}
	remote, err := o.core.Store.SaveWorkspace(store.Workspace{
		ServerID: server.ID, ProjectID: local.ProjectID, Name: "writer", RemotePath: dir, Env: map[string]string{"PATH": dir},
	})
	if err != nil {
		t.Fatal(err)
	}
	writer, err := o.core.Store.SaveAgent(store.Agent{Name: "writer", WorkspaceID: remote.ID, Command: "codex"})
	if err != nil {
		t.Fatal(err)
	}
	mem, err := o.core.Store.InsertMemory(store.Memory{Scope: store.ScopeAgent, AgentID: writer.ID, Body: "remote-only-fact"})
	if err != nil {
		t.Fatal(err)
	}
	d, err := o.SaveRoomDirectory(RoomDirectory{Profiles: []RoomProfile{
		{AgentID: writer.ID, MemoryIDs: []string{mem.ID}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	req.RoomID, req.DirectoryRevision, req.Mode, req.Planner = "all", d.Revision, "parallel", "manual"
	req.Members[0] = TeamMember{AgentID: writer.ID}
	req.Assignments = []TeamAssignment{{Instruction: "prepare interface"}, {Instruction: "check report", ReadOnly: true, DependsOn: []int{1}}}
	confirmRoomTargets(t, o, req.Members)
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	r := waitTeam(t, o, draft.ID, "review")
	if r.Tasks[0].HostName != server.Name || r.Tasks[1].Result != "review complete" {
		t.Fatalf("unexpected report: %+v", r)
	}
	worker, err := os.ReadFile(filepath.Join(dir, "worker.prompt"))
	if err != nil || !strings.Contains(string(worker), mem.Body) {
		t.Fatalf("missing remote context: %v", err)
	}
	review, err := os.ReadFile(filepath.Join(local.RemotePath, "reviewer.prompt"))
	if err != nil || !strings.Contains(string(review), r.Tasks[0].Result) || strings.Contains(string(review), mem.Body) {
		t.Fatalf("wrong local review context: %v", err)
	}
}
