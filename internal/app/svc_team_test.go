//go:build !windows

package app

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"agentmux/internal/store"
)

// Run the actual service, scheduler, database and local transport, with only
// the vendor binaries replaced. A private PATH rules out invoking real CLIs.
func newTeamServiceTest(t *testing.T) (*OrchService, TeamRequest, store.Workspace) {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	c, err := NewCore()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Shutdown)
	o := NewOrchService(c)
	if _, err := o.SaveConfig(OrchConfig{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	server, err := c.Store.SaveServer(store.ServerInput{Name: "local", Kind: store.KindLocal})
	if err != nil {
		t.Fatal(err)
	}
	project, err := c.Store.SaveProject(store.Project{Name: "team"})
	if err != nil {
		t.Fatal(err)
	}
	ws, err := c.Store.SaveWorkspace(store.Workspace{
		ProjectID: project.ID, ServerID: server.ID, Name: "local", RemotePath: dir, Env: map[string]string{"PATH": dir},
	})
	if err != nil {
		t.Fatal(err)
	}
	req := TeamRequest{Goal: "Add a feature", Mode: "review"}
	for _, cli := range []string{"codex", "claude"} {
		if err := os.WriteFile(filepath.Join(dir, cli), []byte(teamFixtureCLI), 0700); err != nil {
			t.Fatal(err)
		}
		a, err := c.Store.SaveAgent(store.Agent{WorkspaceID: ws.ID, Name: cli, Command: cli})
		if err != nil {
			t.Fatal(err)
		}
		req.Members = append(req.Members, TeamMember{AgentID: a.ID})
	}
	req.Planner = req.Members[0].AgentID
	return o, req, ws
}

const teamFixtureCLI = `#!/bin/sh
set -eu
message=$(/bin/cat)
case "$message" in
  TEAM_PLAN*)
    [ "$*" = "exec -s read-only -" ] || exit 11
    echo '{"instructions":["build it","review it"]}'
    exit 0 ;;
esac
case "${0##*/}" in
  codex)
    printf '%s' "$message" > worker.prompt
    if [ -e pause ]; then exec /bin/sleep 30; fi
    if [ -e fail ]; then exit 12; fi
    if [ -e blocked ]; then echo "TEAM_BLOCKED waiting on access"; exit 0; fi
    echo 'handoff: implementation complete' ;;
  claude)
    [ "$*" = "-p --permission-mode plan" ] || exit 13
    printf '%s' "$message" > reviewer.prompt
    echo 'review complete' ;;
esac
`

func draftTeam(t *testing.T, o *OrchService, req TeamRequest) (TeamRun, []TeamAssignment) {
	t.Helper()
	r, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if r.Status != "draft" || len(r.Tasks) != 2 || r.Tasks[0].Instruction != "build it" ||
		r.Tasks[1].Instruction != "review it" || !r.Tasks[1].ReadOnly || !slices.Equal(r.Tasks[1].DependsOn, []int{1}) {
		t.Fatalf("unexpected plan: %+v", r)
	}
	return r, []TeamAssignment{r.Tasks[0].TeamAssignment, r.Tasks[1].TeamAssignment}
}

func waitTeam(t *testing.T, o *OrchService, id string, status string) TeamRun {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		r, err := o.TeamGet(id)
		if err != nil {
			t.Fatal(err)
		}
		if r.Status == status {
			return r
		}
		if r.Status != "running" || time.Now().After(deadline) {
			t.Fatalf("waiting for %q: %+v", status, r)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestTeamPlanApprovalAndHandoff(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	draft, assignments := draftTeam(t, o, req)
	if _, err := os.Stat(filepath.Join(ws.RemotePath, "worker.prompt")); !os.IsNotExist(err) {
		t.Fatal("worker ran before approval")
	}
	assignments[0].Instruction = "use the revised design"
	if _, err := o.TeamStart(draft.ID, draft.Revision, assignments); err != nil {
		t.Fatal(err)
	}
	r := waitTeam(t, o, draft.ID, "review")
	if r.Tasks[0].Status != "done" || r.Tasks[1].Status != "done" || r.Tasks[1].Result != "review complete" {
		t.Fatalf("unexpected review: %+v", r)
	}
	for name, want := range map[string]string{"worker.prompt": assignments[0].Instruction, "reviewer.prompt": "handoff: implementation complete"} {
		data, err := os.ReadFile(filepath.Join(ws.RemotePath, name))
		if err != nil || !strings.Contains(string(data), want) {
			t.Fatalf("expected %s to contain %q: %q, %v", name, want, data, err)
		}
	}
	if _, err := o.TeamAccept(r.ID, draft.Revision); err == nil {
		t.Fatal("accepted stale revision")
	}
	accepted, err := o.TeamAccept(r.ID, r.Revision)
	if err != nil || accepted.Status != "accepted" {
		t.Fatalf("accept: %+v, %v", accepted, err)
	}
}

func TestTeamFailedDependencyAndRetry(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	draft, assignments := draftTeam(t, o, req)
	flag := filepath.Join(ws.RemotePath, "fail")
	if err := os.WriteFile(flag, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, assignments); err != nil {
		t.Fatal(err)
	}
	failed := waitTeam(t, o, draft.ID, "failed")
	if failed.Tasks[0].Status != "failed" || failed.Tasks[0].Error == "" || failed.Tasks[1].Status != "blocked" {
		t.Fatalf("unexpected failure: %+v", failed)
	}
	if _, err := os.Stat(filepath.Join(ws.RemotePath, "reviewer.prompt")); !os.IsNotExist(err) {
		t.Fatal("blocked reviewer was invoked")
	}
	if err := os.Remove(flag); err != nil {
		t.Fatal(err)
	}
	const feedback = "check the revised API"
	if _, err := o.TeamRetry(failed.ID, failed.Revision, 1, feedback); err != nil {
		t.Fatal(err)
	}
	r := waitTeam(t, o, draft.ID, "review")
	if r.Tasks[0].Attempt != 2 || len(r.Tasks[0].Previous) != 1 || r.Tasks[0].Previous[0].Error != failed.Tasks[0].Error ||
		r.Tasks[0].Status != "done" || r.Tasks[1].Status != "done" {
		t.Fatalf("unexpected retry: %+v", r)
	}
	data, err := os.ReadFile(filepath.Join(ws.RemotePath, "worker.prompt"))
	if err != nil || !strings.Contains(string(data), feedback) {
		t.Fatalf("feedback not delivered: %q, %v", data, err)
	}
}

func TestTeamCancelActiveCLI(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	draft, assignments := draftTeam(t, o, req)
	if err := os.WriteFile(filepath.Join(ws.RemotePath, "pause"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, assignments); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(5 * time.Second); ; {
		if _, err := os.Stat(filepath.Join(ws.RemotePath, "worker.prompt")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("worker never started")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err := o.TeamCancel(draft.ID); err != nil {
		t.Fatal(err)
	}
	r := waitTeam(t, o, draft.ID, "cancelled")
	if r.Tasks[0].Status != "cancelled" || r.Tasks[1].Status != "cancelled" {
		t.Fatalf("unexpected cancellation: %+v", r)
	}
}

func TestTeamApprovalGuards(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	draft, assignments := draftTeam(t, o, req)
	if _, err := o.SaveConfig(OrchConfig{Enabled: false}); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamPlan(req); err == nil {
		t.Fatal("disabled planner ran")
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, assignments); err == nil {
		t.Fatal("disabled team ran")
	}
	if _, err := o.SaveConfig(OrchConfig{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision+1, assignments); err == nil {
		t.Fatal("mismatched revision dispatched")
	}
	for _, invalid := range []int{0, 1, 2} {
		bad := slices.Clone(assignments)
		bad[0].DependsOn = []int{invalid}
		if _, err := o.TeamStart(draft.ID, draft.Revision, bad); err == nil {
			t.Fatalf("worker accepted invalid dependency %d", invalid)
		}
	}
	ws.Env["PROJECT"] = "other"
	if _, err := o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, assignments); err == nil {
		t.Fatal("dispatched after a workspace environment change")
	}
	if r, err := o.TeamGet(draft.ID); err != nil || r.Status != "draft" || r.Revision != draft.Revision {
		t.Fatalf("invalid approval mutated draft: %+v, %v", r, err)
	}
}

func TestTeamOllamaPlanAndBlockedReport(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/chat" {
			t.Errorf("unexpected route %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"message":{"role":"assistant","content":"{\"instructions\":[\"build it\",\"review it\"]}"}}`))
	}))
	defer srv.Close()
	if err := o.core.SetLLMBaseURL(srv.URL); err != nil {
		t.Fatal(err)
	}
	req.Planner = "ollama"
	draft, assignments := draftTeam(t, o, req)
	if err := os.WriteFile(filepath.Join(ws.RemotePath, "blocked"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, assignments); err != nil {
		t.Fatal(err)
	}
	r := waitTeam(t, o, draft.ID, "failed")
	if r.Tasks[0].Status != "failed" || r.Tasks[1].Status != "blocked" || !strings.Contains(r.Tasks[0].Result, "waiting on access") {
		t.Fatalf("blocker was lost %+v", r.Tasks)
	}
}

// A PM following a blocker may retry immediately on the terminal event.
// The old scheduler's deferred cleanup must not release the retry's slot.
func TestTeamRetryFromTerminalEvent(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	draft, assignments := draftTeam(t, o, req)
	flag := filepath.Join(ws.RemotePath, "fail")
	if err := os.WriteFile(flag, nil, 0600); err != nil {
		t.Fatal(err)
	}
	retry := make(chan error, 1)
	o.core.SetEmitter(func(event string, payload any) {
		if event != "team:changed" || payload != draft.ID {
			return
		}
		r, err := o.TeamGet(draft.ID)
		if err != nil || r.Status != "failed" {
			return
		}
		o.core.SetEmitter(nil)
		if err = os.Remove(flag); err == nil {
			_, err = o.TeamRetry(r.ID, r.Revision, 1, "resolve the blocker")
		}
		retry <- err
	})
	if _, err := o.TeamStart(draft.ID, draft.Revision, assignments); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-retry:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("retry blocked on terminal event")
	}
	got := waitTeam(t, o, draft.ID, "review")
	if got.Tasks[0].Attempt != 2 || got.Tasks[1].Attempt != 1 {
		t.Fatal("unexpected retry scope")
	}
}
