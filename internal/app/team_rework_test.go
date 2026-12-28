//go:build !windows

package app

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func runRepairWorkflow(t *testing.T, o *OrchService, req TeamRequest, want string) TeamRun {
	t.Helper()
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	run := waitTeam(t, o, draft.ID, want)
	o.core.teams.wg.Wait()
	return run
}

func setRepairCLI(t *testing.T, dir, name, body string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\nset -eu\nmsg=$(/bin/cat)\n"+body), 0700); err != nil {
		t.Fatal(err)
	}
}

// The API worker has write permission only on its assignment. Both answers
// must be obtained read-only, and a third question must never reach it.
func TestRoomWorkflowMultipleQuestions(t *testing.T) {
	o, request, ws := newTeamServiceTest(t)
	req := workflowRequest(t, o, request)
	req.Workflow.MaxQuestions = 2
	req.Assignments[0].ReadOnly = false
	setRepairCLI(t, ws.RemotePath, "codex", `
case "$msg" in
  HANDOFF_REPLY*)
    [ "$*" = "exec -s read-only -" ]
    echo reply >> calls
    case "$msg" in
      *"Which field?"*)
        case "$msg" in *'"answer":"use 409"'*) echo "use available" ;; *) exit 9 ;; esac ;;
      *"Which code?"*) echo "use 409" ;;
      *) exit 10 ;;
    esac ;;
  *'"task":1,'*) [ "$*" = "exec -s workspace-write -" ]; echo "API done" ;;
  *'"task":3,'*) echo "checks verified"; echo "[PASS]" ;;
  *) exit 11 ;;
esac`)
	setRepairCLI(t, ws.RemotePath, "claude", `
[ "$*" = "-p --permission-mode plan" ]
case "$msg" in
  *'"answer":"use available"'*)
    case "$msg" in *'"answer":"use 409"'*) ;; *) exit 12 ;; esac
    if [ -e overflow ]; then echo 'HANDOFF_ASK {"step":1,"question":"Another?"}'
    else echo "contract verified"; echo "[PASS]"; fi ;;
  *'"answer":"use 409"'*) echo 'HANDOFF_ASK {"step":1,"question":"Which field?"}' ;;
  *) echo 'HANDOFF_ASK {"step":1,"question":"Which code?"}' ;;
esac`)
	for _, status := range []string{"review", "failed"} {
		if status == "failed" {
			if err := os.WriteFile(filepath.Join(ws.RemotePath, "overflow"), nil, 0600); err != nil {
				t.Fatal(err)
			}
		}
		run := runRepairWorkflow(t, o, req, status)
		check := run.Tasks[1]
		if len(check.Exchanges) != 2 || check.Exchanges[0].Answer != "use 409" ||
			check.Exchanges[1].Answer != "use available" || check.Exchange == nil || check.Exchange.Answer != "use available" {
			t.Fatalf("missing or misplaced replies: %+v", check)
		}
		if status == "failed" && (check.Status != "failed" || run.Tasks[2].Status != "blocked") {
			t.Fatalf("question limit bypassed: %+v", run.Tasks)
		}
	}
	calls, err := os.ReadFile(filepath.Join(ws.RemotePath, "calls"))
	if err != nil || strings.Count(string(calls), "reply") != 4 {
		t.Fatalf("unexpected upstream calls: %q, %v", calls, err)
	}
}

// 1 API -> 3 client -> 4 QA -> 5 acceptance. 2 docs joins only at 5.
// First fix the API (transitive predecessor), then return just the client
// report for correction. The employee doing the work is reused across steps.
func TestRoomWorkflowRepairAndRegression(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	req.RoomID, req.Mode, req.Planner = "all", "parallel", "manual"
	req.Members = append(req.Members, req.Members[0], req.Members[1], req.Members[0])
	confirmRoomTargets(t, o, req.Members)
	req.Workflow = &WorkflowSpec{Name: "Delivery", MaxRepairs: 2, Steps: []WorkflowStage{
		{Name: "API"}, {Name: "Docs"}, {Name: "Client"}, {Name: "QA", Gate: true, RepairTo: []int{1, 3}}, {Name: "Accept", Gate: true},
	}}
	req.Assignments = []TeamAssignment{
		{Instruction: "implement API"},
		{Instruction: "audit docs", ReadOnly: true},
		{Instruction: "report client behavior", ReadOnly: true, DependsOn: []int{1}},
		{Instruction: "check regression", ReadOnly: true, DependsOn: []int{3}},
		{Instruction: "review final evidence", ReadOnly: true, DependsOn: []int{2, 4}},
	}
	setRepairCLI(t, ws.RemotePath, "codex", `
case "$msg" in
  *'"task":1,'*)
    [ "$*" = "exec -s workspace-write -" ]
    case "$msg" in
      *"wrong status code"*)
        case "$msg" in *'"previousReport":"API v1"'*) ;; *) exit 31 ;; esac
        echo "API v2" ;;
      *) echo "API v1" ;;
    esac ;;
  *'"task":3,'*)
    [ "$*" = "exec -s read-only -" ]
    case "$msg" in
      *"include test evidence"*) echo "client with evidence" ;;
      *"API v2"*) echo "client without evidence" ;;
      *) echo "client with bad status" ;;
    esac ;;
  *'"task":5,'*) echo "accepted after regression"; echo "[PASS]" ;;
  *) exit 32 ;;
esac`)
	setRepairCLI(t, ws.RemotePath, "claude", `
[ "$*" = "-p --permission-mode plan" ]
case "$msg" in
  *'"task":2,'*) echo "docs checked" ;;
  *"client with evidence"*) echo "regression passed"; echo "[PASS]" ;;
  *"client without evidence"*) echo "include test evidence"; echo "[REVISE #3]" ;;
  *"client with bad status"*) echo "wrong status code"; echo "[REVISE #1]" ;;
  *) exit 33 ;;
esac`)
	run := runRepairWorkflow(t, o, req, "review")
	for i, count := range []int{2, 1, 3, 3, 1} {
		if task := run.Tasks[i]; task.Attempt != count || len(task.Previous) != count-1 || task.Status != "done" {
			t.Fatalf("step %d should run %d times: %+v", i+1, count, task)
		}
	}
	for i, target := range []int{1, 3} {
		old := run.Tasks[3].Previous[i]
		if old.Repair == nil || old.Repair.Step != target || old.Repair.Round != i+1 ||
			old.Repair.Attempt != i+2 || old.Attempt != i+1 || old.EndedAtMS == 0 {
			t.Fatalf("missing repair trace for round %d: %+v", i+1, old)
		}
	}
	if run.Tasks[3].Repair != nil || !passedReview(run.Tasks[3].Result) {
		t.Fatal("accepted without a fresh QA verdict", run.Tasks[3])
	}
	req.Workflow.MaxRepairs = 1
	run = runRepairWorkflow(t, o, req, "failed")
	if run.Tasks[3].Status != "failed" || run.Tasks[3].Attempt != 2 || run.Tasks[2].Attempt != 2 ||
		run.Tasks[4].Status != "blocked" || run.Tasks[4].Attempt != 0 {
		t.Fatalf("exhausting the shared repair budget must stop acceptance: %+v", run.Tasks)
	}
	if _, err := o.TeamAccept(run.ID, run.Revision); err == nil {
		t.Fatal("accepted after exhausting repairs")
	}
	// A retry of QA cannot renew the automatic budget. The user can still
	// choose the repair step explicitly and submit corrected evidence.
	if _, err := o.TeamRetry(run.ID, run.Revision, 4, "verify again"); err != nil {
		t.Fatal(err)
	}
	run = waitTeam(t, o, run.ID, "failed")
	o.core.teams.wg.Wait()
	if run.Tasks[2].Attempt != 2 || run.Tasks[3].Attempt != 3 {
		t.Fatal("retry re-enabled automatic repairs", run.Tasks)
	}
	if _, err := o.TeamRetry(run.ID, run.Revision, 3, "include test evidence"); err != nil {
		t.Fatal(err)
	}
	run = waitTeam(t, o, run.ID, "review")
	if run.Tasks[2].Attempt != 3 || run.Tasks[3].Attempt != 4 || run.Tasks[4].Attempt != 1 {
		t.Fatal("manual correction did not resume regression", run.Tasks)
	}
}

func TestRoomWorkflowRepairValidation(t *testing.T) {
	o, request, _ := newTeamServiceTest(t)
	req := workflowRequest(t, o, request)
	req.Workflow.MaxQuestions, req.Workflow.MaxRepairs = 3, 2
	req.Workflow.Steps[2].RepairTo = []int{2, 1}
	// A draft can be edited in the advanced view. Revalidate there too.
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	changed := slices.Clone(req.Assignments)
	changed[2].DependsOn = []int{1}
	if _, err := o.TeamStart(draft.ID, draft.Revision, changed); err == nil {
		t.Fatal("removed an approved repair dependency during approval")
	}

	tpl := WorkflowTemplate{ID: uuid.NewString(), Name: "Deliver", Clarify: true, MaxQuestions: 3, MaxRepairs: 2}
	for i, stage := range req.Workflow.Steps {
		tpl.Steps = append(tpl.Steps, WorkflowStep{Name: stage.Name, Gate: stage.Gate,
			TeamAssignment: req.Assignments[i], RepairTo: stage.RepairTo})
	}
	if _, err := o.SaveRoomWorkflows(0, []WorkflowTemplate{tpl}); err != nil {
		t.Fatal(err)
	}
	lib, err := o.RoomWorkflows()
	if err != nil || len(lib.Templates) != 1 || lib.Templates[0].MaxRepairs != 2 ||
		lib.Templates[0].MaxQuestions != 3 || !slices.Equal(lib.Templates[0].Steps[2].RepairTo, []int{2, 1}) {
		t.Fatal("repair configuration lost after reload", lib, err)
	}
	for _, bad := range []struct {
		questions, repairs int
		gate               bool
		targets            []int
	}{
		{11, 2, true, []int{1}}, {2, 11, true, []int{1}}, {2, 0, true, []int{1}},
		{2, 1, false, []int{1}}, {2, 1, true, []int{1, 1}}, {2, 1, true, []int{3}},
		{2, 1, true, []int{0}}, {2, 1, true, []int{2}},
	} {
		req.Workflow.MaxQuestions, req.Workflow.MaxRepairs = bad.questions, bad.repairs
		req.Workflow.Steps[2].Gate, req.Workflow.Steps[2].RepairTo = bad.gate, bad.targets
		req.Assignments = changed
		if _, err := o.TeamPlan(req); err == nil {
			t.Errorf("accepted invalid repair config in plan: %+v", bad)
		}
		tpl.MaxQuestions, tpl.MaxRepairs = bad.questions, bad.repairs
		tpl.Steps[2].Gate, tpl.Steps[2].RepairTo, tpl.Steps[2].DependsOn = bad.gate, bad.targets, changed[2].DependsOn
		if _, err := o.SaveRoomWorkflows(lib.Revision, []WorkflowTemplate{tpl}); err == nil {
			t.Errorf("accepted invalid repair config in template: %+v", bad)
		}
	}
}

func TestRoomWorkflowInvalidRepairVerdict(t *testing.T) {
	o, request, ws := newTeamServiceTest(t)
	req := workflowRequest(t, o, request)
	req.Workflow.MaxRepairs = 1
	req.Workflow.Steps[2].RepairTo = []int{1, 2}
	setRepairCLI(t, ws.RemotePath, "claude", `echo "checked contract"; echo "[PASS]"`)
	setRepairCLI(t, ws.RemotePath, "codex", `
case "$msg" in
  *'"task":1,'*) echo "contract prepared" ;;
  *) /bin/cat verdict ;;
esac`)
	for _, verdict := range []string{
		"no final verdict", "ambiguous owner\n[REVISE]", "[REVISE #1]", "wrong owner\n[REVISE #3]",
		"conflicting verdicts\n[REVISE #1]\n[PASS]", "conflicting verdicts\n[PASS]\n[REVISE #1]",
	} {
		if err := os.WriteFile(filepath.Join(ws.RemotePath, "verdict"), []byte(verdict), 0600); err != nil {
			t.Fatal(err)
		}
		run := runRepairWorkflow(t, o, req, "failed")
		if run.Tasks[2].Status != "failed" || run.Tasks[0].Attempt != 1 || run.Tasks[1].Attempt != 1 {
			t.Fatalf("verdict %q triggered unapproved reruns: %+v", verdict, run.Tasks)
		}
	}
}
