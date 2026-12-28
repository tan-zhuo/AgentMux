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

// Three separate SSH endpoints, one kernel. Check the actual destinations of
// both halves of the exchange, including the read-only reply in the original
// workspace and resumption in the approved worktree.
func TestRoomWorkflowSSHClarification(t *testing.T) {
	const fixture = `#!/bin/sh
set -eu
message=$(/bin/cat)
case "${0##*/}" in
  codex)
    case "$message" in
      HANDOFF_REPLY*)
        [ "$*" = "exec -s read-only -" ]
        [ "$PWD" = "$HOME/repo" ]
        case "$message" in *"Which code?"*) echo "use 409" ;; *) exit 22 ;; esac ;;
      *) echo v1 > api.txt; echo "contract ready" ;;
    esac ;;
  claude)
    case "$message" in *"contract ready"*) ;; *) exit 23 ;; esac
    if [ "$PWD" = "$HOME/repo" ]; then
      [ ! -e api.txt ]
    else
      [ "$(/bin/cat api.txt)" = v1 ]
    fi
    case "$message" in
      *'"answer":"use 409"'*) echo "client handles 409" ;;
      *) echo 'HANDOFF_ASK {"step":1,"question":"Which code?"}' ;;
    esac ;;
  gemini)
    case "$message" in *"client handles 409"*) echo "checked conflict response"; echo "[PASS]" ;; *) exit 24 ;; esac ;;
esac
`
	o, req := newSSHTeam(t, fixture)
	req.Mode, req.RoomID = "parallel", "all"
	confirmRoomTargets(t, o, req.Members)
	req.Workflow = &WorkflowSpec{Name: "Deliver", Clarify: true, Steps: []WorkflowStage{
		{Name: "API"}, {Name: "Client"}, {Name: "Verify", Gate: true},
	}}
	req.Assignments = []TeamAssignment{
		{Instruction: "publish contract"},
		{Instruction: "inspect contract", ReadOnly: true, DependsOn: []int{1}},
		{Instruction: "verify behavior", ReadOnly: true, DependsOn: []int{2}},
	}
	for _, git := range []bool{false, true} {
		req.Git = git
		draft, err := o.TeamPlan(req)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
			t.Fatal(err)
		}
		run := waitTeam(t, o, draft.ID, "review")
		o.core.teams.wg.Wait()
		ex := run.Tasks[1].Exchange
		if ex == nil || ex.Step != 1 || ex.Answer != "use 409" || !passedReview(run.Tasks[2].Result) || (run.Tasks[0].PatchBytes > 0) != git {
			t.Fatalf("Git=%v: unexpected workflow result %+v", git, run.Tasks)
		}
	}
}
