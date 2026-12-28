//go:build !windows

package app

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestRoomHandoffReceiptValidation(t *testing.T) {
	ref := "request-1"
	ok := `{"kind":"confirm","ref":"request-1","text":"amount is in cents"}`
	if kind, text, err := decodeTurn(ok, ref, []string{"confirm"}); err != nil || kind != "confirm" || text != "amount is in cents" {
		t.Fatal(kind, text, err)
	}
	for _, raw := range []string{
		ok + ok, ok + "\n[PASS]", strings.Replace(ok, "confirm", "approve", 1),
		strings.Replace(ok, "request-1", "request-2", 1), strings.Replace(ok, "amount is in cents", " ", 1),
		strings.Replace(ok, "amount is in cents", strings.Repeat("界", 2001), 1),
		strings.Replace(ok, `{"kind"`, `{"kind":"correct","kind"`, 1),
		strings.Replace(ok, `{"kind"`, `{"from":42,"kind"`, 1),
		`{}`, `[]`, `{"kind":"confirm","ref":"request-1"}`,
	} {
		if _, _, err := decodeTurn(raw, ref, []string{"confirm"}); err == nil {
			t.Fatal("accepted malformed/outdated response", raw)
		}
	}
}

func TestRoomHandoffTemplateValidation(t *testing.T) {
	o, req, _ := newTeamServiceTest(t)
	a, b := req.Members[0].AgentID, req.Members[1].AgentID
	c := uuid.NewString()
	h := HandoffRule{From: 1, Mode: "review", ReviewerID: c, Criteria: "units", Rounds: 2}
	ret := ReturnRule{To: 1, Limit: 1, Criteria: "expected vs actual"}
	template := WorkflowTemplate{ID: uuid.NewString(), Name: "Sales", MaxRepairs: 3, Steps: []WorkflowStep{
		{Name: "Source", DepartmentID: uuid.NewString(), MemberIDs: []string{a}, TeamAssignment: TeamAssignment{Instruction: "source"}},
		{Name: "Receiver", AgentID: b, Gate: true, RepairTo: []int{1}, Handoffs: []HandoffRule{h}, ReturnRules: []ReturnRule{ret}, TeamAssignment: TeamAssignment{Instruction: "check", DependsOn: []int{1}}},
		{Name: "Final", AgentID: c, TeamAssignment: TeamAssignment{Instruction: "review", DependsOn: []int{2}}},
	}}
	if _, err := o.SaveRoomWorkflows(0, []WorkflowTemplate{template}); err != nil {
		t.Fatal(err)
	}
	lib, err := o.RoomWorkflows()
	if err != nil {
		t.Fatal(err)
	}
	got := lib.Templates[0].Steps[1]
	if !slices.Equal(got.Handoffs, []HandoffRule{h}) || !slices.Equal(got.ReturnRules, []ReturnRule{ret}) {
		t.Fatal(got)
	}
	for name, modify := range map[string]func(*WorkflowStep){
		"non-edge":                              func(s *WorkflowStep) { s.Handoffs[0].From = 3 },
		"second rule":                           func(s *WorkflowStep) { s.Handoffs = append(s.Handoffs, h) },
		"wrong mode":                            func(s *WorkflowStep) { s.Handoffs[0].Mode = "bypass" },
		"implicit extra calls":                  func(s *WorkflowStep) { s.Handoffs[0].Rounds = 0 },
		"too many":                              func(s *WorkflowStep) { s.Handoffs[0].Rounds = 11 },
		"long criteria":                         func(s *WorkflowStep) { s.Handoffs[0].Criteria = strings.Repeat("x", 1001) },
		"self":                                  func(s *WorkflowStep) { s.AgentID = a },
		"review by member of source department": func(s *WorkflowStep) { s.Handoffs[0].ReviewerID = a },
		"review by receiver":                    func(s *WorkflowStep) { s.Handoffs[0].ReviewerID = b },
		"unapproved third party":                func(s *WorkflowStep) { s.Handoffs[0].ReviewerID = uuid.NewString() },
		"unexpected third party":                func(s *WorkflowStep) { s.Handoffs[0].Mode = "confirm" },
		"no return":                             func(s *WorkflowStep) { s.ReturnRules[0].To = 3 },
		"too many retries":                      func(s *WorkflowStep) { s.ReturnRules[0].Limit = 11 },
		"ambiguous retry":                       func(s *WorkflowStep) { s.ReturnRules = append(s.ReturnRules, ret) },
	} {
		s := template
		s.Steps = slices.Clone(s.Steps)
		s.Steps[1].Handoffs = []HandoffRule{h}
		s.Steps[1].ReturnRules = []ReturnRule{ret}
		modify(&s.Steps[1])
		if _, err := o.SaveRoomWorkflows(lib.Revision, []WorkflowTemplate{s}); err == nil {
			t.Fatal(name)
		}
	}
}

func TestRoomHandoffPermissionsAndStop(t *testing.T) {
	o, base, ws := newTeamServiceTest(t)
	req := workflowRequest(t, o, base)
	req.Assignments[1].ReadOnly = false
	req.Workflow.Steps[1].Handoffs = []HandoffRule{{From: 1, Mode: "confirm", Rounds: 2}}
	plan, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	changed := slices.Clone(req.Assignments)
	changed[1].DependsOn = nil
	if _, err = o.TeamStart(plan.ID, plan.Revision, changed); err == nil {
		t.Fatal("approval removed a required handoff")
	}
	// The first receiver must run with reduced permissions and cannot
	// impersonate the sender or skip agreement with a final verdict.
	setRepairCLI(t, ws.RemotePath, "claude", `
case "$msg" in
    HANDOFF_RESTATE*)
        [ "$*" = "-p --permission-mode plan" ] || exit 22
        echo '{"kind":"confirm","ref":"old","text":"approved"}';;
    *) echo bad > write; echo "bad";;
esac`)
	if _, err = o.TeamStart(plan.ID, plan.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	run := waitTeam(t, o, plan.ID, "failed")
	o.core.teams.wg.Wait()
	if !strings.Contains(run.Tasks[1].Error, "invalid handoff response") || len(run.Tasks[1].Dialogue) != 0 || run.Tasks[2].Status != "blocked" {
		t.Fatal(run)
	}
	setRepairCLI(t, ws.RemotePath, "claude", `
case "$msg" in
    HANDOFF_RESTATE*)
        ref=$(printf '%s\n' "$msg" | /usr/bin/sed -n 's/.*"ref":"\([^"]*\)".*/\1/p')
        printf '{"kind":"restate","ref":"%s","text":"Amount in cents?"}\n' "$ref";;
    *) echo bad > write; echo "bad";;
esac`)
	setRepairCLI(t, ws.RemotePath, "codex", `exec /bin/sleep 30`)
	if _, err = o.TeamRetry(plan.ID, run.Revision, 2, "please clarify"); err != nil {
		t.Fatal(err)
	}
	for end := time.Now().Add(5 * time.Second); ; {
		run, err = o.TeamGet(plan.ID)
		if err != nil {
			t.Fatal(err)
		}
		if run.Tasks[1].ActiveStep == 1 {
			break
		}
		if run.Status != "running" || time.Now().After(end) {
			t.Fatal(run)
		}
		time.Sleep(time.Millisecond * 10)
	}
	if len(run.Tasks[1].Dialogue) != 1 || run.Tasks[1].Dialogue[0].From != 2 {
		t.Fatal(run)
	}
	if err = o.TeamCancel(plan.ID); err != nil {
		t.Fatal(err)
	}
	run = waitTeam(t, o, plan.ID, "cancelled")
	if len(run.Tasks[1].Dialogue) != 1 || run.Tasks[1].ActiveStep != 0 {
		t.Fatal("lost evidence on cancellation", run)
	}
	if _, err = os.Stat(filepath.Join(ws.RemotePath, "write")); !os.IsNotExist(err) {
		t.Fatal("unauthorized work")
	}
}

func TestRoomHandoffBudgetsAndReturns(t *testing.T) {
	flow := &WorkflowSpec{Clarify: true, MaxQuestions: 1, Steps: make([]WorkflowStage, 5)}
	flow.Steps[4] = WorkflowStage{RepairTo: []int{2}, Gate: true, ReturnRules: []ReturnRule{{To: 2, Limit: 1, Criteria: "how to reproduce"}}, Handoffs: []HandoffRule{
		{From: 1, Mode: "direct"}, {From: 2, Mode: "clarify", Rounds: 2},
	}}
	r := teamRecord{TeamRun: TeamRun{Tasks: make([]TeamTask, 5), Workflow: flow}, Targets: make([]string, 5), Patches: make([]string, 5)}
	t5 := &r.Tasks[4]
	t5.DependsOn = []int{1, 2, 3, 4}
	w := r.input(4).workflow
	if _, ok := w.upstream[1]; ok || w.maxQuestions != 3 {
		t.Fatal("unexpected inherited access")
	}
	remaining := w.remaining([]WorkflowExchange{{Step: 3}, {Step: 2}})
	if remaining[2] != 1 || remaining[4] != 0 || remaining[3] != 0 {
		t.Fatal(remaining)
	}
	t5.Attempt, t5.EndedAtMS = 1, 1
	repair := r.returnForRepair(4, 2, 1)
	if !r.returnExhausted(4, 2) || r.returnExhausted(4, 3) || repair.Criteria != "how to reproduce" {
		t.Fatal(repair)
	}
	r.resetFrom(2)
	if !r.returnExhausted(4, 2) {
		t.Fatal("retry reset budget")
	}
}
