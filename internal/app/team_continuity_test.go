//go:build !windows

package app

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

// Exercise the crash window between saving a worker's output and settling
// the run. Only complete chats may disappear from the operator's retry list.
func TestTeamRestartSettlesCommittedResults(t *testing.T) {
	o, _, _ := newTeamServiceTest(t)
	for _, chat := range []bool{false, true} {
		r := teamRecord{TeamRun: TeamRun{
			TeamInfo: store.TeamInfo{ID: uuid.NewString(), RoomID: "all", Goal: "checked", Chat: chat, Status: "running"},
			Tasks:    []TeamTask{{TeamAssignment: TeamAssignment{ReadOnly: chat}, Status: "done", Attempt: 1, EndedAtMS: time.Now().UnixMilli(), Result: "report"}},
		}}
		if err := o.saveTeam(&r); err != nil {
			t.Fatal(err)
		}
		if err := recoverInterruptedTeams(o.core.Store); err != nil {
			t.Fatal(err)
		}
		expected := "review"
		if chat {
			expected = "accepted"
		}
		got, err := o.TeamGet(r.ID)
		if err != nil || got.Status != expected || got.Revision != r.Revision+1 || got.Tasks[0].Result != "report" {
			t.Fatal(got, err)
		}
	}
}

func TestRoomInterruptedHandoffPersistsBeforeRetry(t *testing.T) {
	o, request, ws := newTeamServiceTest(t)
	req := workflowRequest(t, o, request)
	plan, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	r, err := o.loadTeam(plan.ID)
	if err != nil {
		t.Fatal(err)
	}
	r.Status = "running"
	a, b := &r.Tasks[0], &r.Tasks[1]
	a.Status, a.Attempt, a.Result, a.EndedAtMS = "done", 1, "completed first step", 100
	b.Status, b.Attempt, b.StartedAt, b.ActiveStep = "running", 1, time.Now().Unix(), 1
	b.Dialogue = []HandoffTurn{{From: 2, To: 1, Source: 1, SourceAttempt: 1, Round: 1, Kind: "restate", Text: "I understand", AtMS: 110}}
	b.setExchanges([]WorkflowExchange{{Step: 1, Question: "Which version?", QuestionAtMS: 120}})
	if err = o.saveTeam(&r); err != nil {
		t.Fatal(err)
	}
	// A live backup can include active workers. Use a fresh profile and
	// the regular core startup path, not the original coordinator.
	pub, key, err := store.NewRecoveryKey()
	if err != nil {
		t.Fatal(err)
	}
	var archive bytes.Buffer
	if err = o.core.Store.WriteBackup(t.Context(), &archive, pub); err != nil {
		t.Fatal(err)
	}
	o.core.Shutdown()
	dest := filepath.Join(t.TempDir(), "restored")
	if _, err = store.RestoreBackup(t.Context(), &archive, key, dest); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AGENTMUX_DATA_DIR", dest)
	recovered, err := NewCore()
	if err != nil {
		t.Fatal(err)
	}
	defer recovered.Shutdown()
	o = NewOrchService(recovered)
	if o.Config().Enabled {
		t.Fatal("restoring a backup silently re-enabled orchestration")
	}
	// Recovery persists the task array itself, not just a cancellation in
	// the list index. A second restart must not add a duplicate attempt.
	if err = recoverInterruptedTeams(o.core.Store); err != nil {
		t.Fatal(err)
	}
	info, raw, err := o.core.Store.GetTeam(r.ID)
	var saved teamRecord
	if err != nil || json.Unmarshal([]byte(raw), &saved) != nil || info.Status != "cancelled" ||
		saved.Status != "cancelled" || info.Revision != r.Revision+1 || len(saved.Tasks) != 3 {
		t.Fatal(info, err)
	}
	first, second, last := saved.Tasks[0], saved.Tasks[1], saved.Tasks[2]
	if first.Status != "done" || first.Result != a.Result || second.Status != "cancelled" || second.ActiveStep != 0 ||
		second.EndedAtMS < b.StartedAt*1000 || second.Error != "team: interrupted" || len(second.Dialogue) != 1 ||
		second.Dialogue[0].Text != "I understand" || second.Exchange == nil || second.Exchange.Question != "Which version?" ||
		last.Status != "blocked" || last.Attempt != 0 || last.Error != "team: not_started" {
		t.Fatal(saved.Tasks)
	}
	if _, err = o.TeamRetry(r.ID, r.Revision, 2, "stale"); err == nil {
		t.Fatal("stale retry allowed")
	}
	if _, err = o.TeamRetry(r.ID, info.Revision, 3, "out of order"); err == nil {
		t.Fatal("retry skipped unfinished upstream work")
	}
	if _, err = o.TeamRetry(r.ID, info.Revision, 2, "not yet"); err != errTeamDisabled {
		t.Fatal("retry bypassed disabled orchestrator", err)
	}
	if _, err = o.SaveConfig(OrchConfig{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	for _, cli := range []string{"codex", "claude"} {
		if err = os.WriteFile(filepath.Join(ws.RemotePath, cli), []byte("#!/bin/sh\n/bin/cat >/dev/null\necho 'verified'\necho '[PASS]'\n"), 0700); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = o.TeamRetry(r.ID, info.Revision, 2, "retry after checking"); err != nil {
		t.Fatal(err)
	}
	result := waitTeam(t, o, r.ID, "review")
	task := result.Tasks[1]
	if result.Tasks[0].Attempt != 1 || result.Tasks[0].Result != a.Result || task.Attempt != 2 ||
		len(task.Previous) != 1 || len(task.Previous[0].Dialogue) != 1 || task.Previous[0].Exchange == nil ||
		task.Previous[0].Error != "team: interrupted" || result.Tasks[2].Attempt != 1 {
		t.Fatal(result.Tasks)
	}
}

func TestRoomServerShutdownRecordsWorktree(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("Git unavailable")
	}
	o, ask, req := newChatTest(t)
	ws, err := o.core.Store.GetWorkspace(ask.Member.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	ws.RemotePath = filepath.Join(t.TempDir(), "repo")
	teamTestGit(t, filepath.Dir(ws.RemotePath), "init", "-q", ws.RemotePath)
	teamTestFile(t, ws, "tracked", "base")
	teamTestGit(t, ws.RemotePath, "add", "tracked")
	teamTestGit(t, ws.RemotePath, "commit", "-qm", "base")
	if _, err = o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ask.Path, "codex"), []byte("#!/bin/sh\n/bin/cat >/dev/null\necho private-edit > tracked\nexec /bin/sleep 30\n"), 0700); err != nil {
		t.Fatal(err)
	}
	req.Members, req.Assignments, req.Git = req.Members[:1], req.Assignments[:1], true
	req.Assignments[0].ReadOnly = false
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	var tree string
	for deadline := time.Now().Add(8 * time.Second); ; {
		state, err := o.TeamGet(draft.ID)
		if err != nil || state.Status != "running" || time.Now().After(deadline) {
			t.Fatal("missing running checkpoint", state, err)
		}
		tree = state.Tasks[0].Worktree
		if tree != "" {
			if raw, _ := os.ReadFile(filepath.Join(tree, "tracked")); string(raw) == "private-edit\n" {
				break
			}
		}
		time.Sleep(15 * time.Millisecond)
	}
	o.core.Shutdown()
	reopened, err := NewCore()
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Shutdown()
	run, err := NewOrchService(reopened).TeamGet(draft.ID)
	if err != nil || run.Status != "cancelled" || run.Tasks[0].Status != "cancelled" ||
		run.Tasks[0].Worktree != tree || run.Tasks[0].Error != "team: interrupted" || run.Tasks[0].Attempt != 1 {
		t.Fatal("lost shutdown checkpoint", run, err)
	}
}
