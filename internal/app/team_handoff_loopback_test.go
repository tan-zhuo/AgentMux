//go:build linux && agentmux_loopback

package app

import (
	"strings"
	"testing"
)

// Three real SSH connections, separate working directories and fake CLIs.
// No actor gets the others' private context. Neither the downstream editable
// process nor the final task may run before the independent approval.
func TestRoomWorkflowSSHConfirmation(t *testing.T) {
	const fixture = `#!/bin/sh
set -eu
msg=$(/bin/cat)
ref=$(echo "$msg" | /usr/bin/sed -n 's/.*"ref":"\([^"]*\)".*/\1/p')
reply() {
    [ -n "$ref" ]
    [ "$PWD" = "$HOME/repo" ]
    printf '{"ref":"%s","kind":"%s","text":"%s"}\n' "$ref" "$1" "$2"
}
case "${0##*/}:$msg" in
    codex:TEAM_TASK*)
        case "$msg" in *"amount unit"*) echo "amount is cents" ;; *) exit 10;; esac;;
    claude:HANDOFF_RESTATE*)
        [ "$*" = "-p --permission-mode plan" ]
        case "$msg" in
            *"use cents"*) reply restate "19.90 means 1990";;
            *"amount is cents"*) reply restate "send 19.90?";;
            *) exit 11;;
        esac;;
    codex:HANDOFF_CHECK*)
        [ "$*" = "exec -s read-only -" ]
        case "$msg" in
            *"19.90 means 1990"*) reply confirm "yes, send 1990";;
            *"send 19.90?"*) reply correct "use cents";;
            *) exit 12;;
        esac;;
    gemini:HANDOFF_REVIEW*)
        case "$*" in *"--approval-mode plan"*) ;; *) exit 13;; esac
        case "$msg" in
            *'"agreed":false'*) reply dispute "owner needs to settle unit";;
            *"yes, send 1990"*) reply approve "unit and example match";;
            *) exit 14;;
        esac;;
    claude:TEAM_TASK*)
        [ "$*" = "-p --permission-mode acceptEdits" ]
        case "$msg" in *"unit and example match"*) echo "sent 1990" ;; *) exit 15;; esac;;
    gemini:TEAM_TASK*)
        case "$msg" in *"sent 1990"*) echo "verified"; echo "[PASS]" ;; *) exit 16;; esac;;
    *) exit 17;;
esac
`
	o, req := newSSHTeam(t, fixture)
	req.Mode, req.RoomID = "parallel", "all"
	confirmRoomTargets(t, o, req.Members)
	rule := HandoffRule{From: 1, Mode: "review", Rounds: 2, Criteria: "amount unit", ReviewerID: req.Members[2].AgentID}
	req.Workflow = &WorkflowSpec{Name: "Payment", Steps: []WorkflowStage{
		{Name: "API"}, {Name: "Client", Handoffs: []HandoffRule{rule}}, {Name: "QA", Gate: true},
	}}
	req.Assignments = []TeamAssignment{
		{Instruction: "hand over API", ReadOnly: true},
		{Instruction: "implement payment", DependsOn: []int{1}},
		{Instruction: "test", ReadOnly: true, DependsOn: []int{2}},
	}
	for _, git := range []bool{false, true} {
		req.Git = git
		run := runRepairWorkflow(t, o, req, "review")
		turns := run.Tasks[1].Dialogue
		if len(turns) != 5 || run.Tasks[1].Result != "sent 1990" || run.Tasks[1].ActiveStep != 0 {
			t.Fatalf("unexpected result: %+v", run)
		}
		previous := run.Tasks[0].EndedAtMS
		for i, kind := range []string{"restate", "correct", "restate", "confirm", "approve"} {
			turn := turns[i]
			if turn.Kind != kind || turn.Source != 1 || turn.SourceAttempt != 1 || turn.From != []int{2, 1, 2, 1, 3}[i] ||
				turn.To != []int{1, 2, 1, 2, 2}[i] || turn.Round != min(2, i/2+1) || turn.AtMS <= previous || turn.AtMS >= run.Tasks[1].EndedAtMS {
				t.Fatal("misattributed or out of order", turn)
			}
			previous = turn.AtMS
		}
		if _, err := o.TeamRetry(run.ID, run.Revision, 1, "verify again"); err != nil {
			t.Fatal(err)
		}
		run = waitTeam(t, o, run.ID, "review")
		o.core.teams.wg.Wait()
		next := run.Tasks[1]
		if len(next.Dialogue) != 5 || next.Dialogue[0].SourceAttempt != 2 || len(next.Previous) != 1 ||
			len(next.Previous[0].Dialogue) != 5 || next.Previous[0].Dialogue[0] != turns[0] {
			t.Fatal("stale or overwritten history", next)
		}
	}
	req.Workflow.Steps[1].Handoffs[0].Rounds = 1
	failed := runRepairWorkflow(t, o, req, "failed")
	current := failed.Tasks[1]
	if !strings.Contains(current.Error, "without agreement") || current.Worktree != "" || current.Result != "" ||
		len(current.Dialogue) != 3 || current.Dialogue[2].Kind != "dispute" || failed.Tasks[2].Status != "blocked" {
		t.Fatal("unapproved work or missing escalation", failed)
	}
	if last := latestRoomReply(failed); last == nil || last.AgentID != req.Members[2].AgentID || !strings.Contains(last.Text, "owner needs") {
		t.Fatal("missing reviewer in preview", last)
	}
}
