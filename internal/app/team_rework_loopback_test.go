//go:build linux && agentmux_loopback

package app

import (
	"strings"
	"testing"
)

// Three real SSH endpoints with separate checkouts on a single test host.
// QA returns a defect to the API owner through an intermediate client step.
// The client and QA must both consume the revised implementation with Git
// enabled and only the revised reports when Git is disabled.
func TestRoomWorkflowSSHRepair(t *testing.T) {
	const fixture = `#!/bin/sh
set -eu
msg=$(/bin/cat)
case "${0##*/}" in
  codex)
    [ "$*" = "exec -s workspace-write -" ]
    case "$msg" in
      *"QA found missing conflict response"*)
        [ "$(/bin/cat api.txt)" = v1 ]
        echo v2 > api.txt; echo "API v2" ;;
      *) echo v1 > api.txt; echo "API v1" ;;
    esac ;;
  claude|gemini)
    case "$msg" in *'"Report":"API v2"'*|*'"Report":"Client v2"'*) version=v2 ;; *) version=v1 ;; esac
    if [ "$PWD" = "$HOME/repo" ]; then
      [ ! -e api.txt ]
    else
      [ "$(/bin/cat api.txt)" = "$version" ]
    fi
    if [ "${0##*/}" = claude ]; then
      echo "Client $version"
    elif [ "$version" = v1 ]; then
      echo "QA found missing conflict response"; echo "[REVISE]"
    else
      echo "QA verified conflict response"; echo "[PASS]"
    fi ;;
esac
`
	o, req := newSSHTeam(t, fixture)
	req.Mode, req.RoomID = "parallel", "all"
	confirmRoomTargets(t, o, req.Members)
	req.Workflow = &WorkflowSpec{Name: "Delivery", MaxRepairs: 1, Steps: []WorkflowStage{
		{Name: "API"}, {Name: "Client"}, {Name: "QA", Gate: true, RepairTo: []int{1}},
	}}
	req.Assignments = []TeamAssignment{
		{Instruction: "implement API"},
		{Instruction: "check client", ReadOnly: true, DependsOn: []int{1}},
		{Instruction: "test response", ReadOnly: true, DependsOn: []int{2}},
	}
	for _, git := range []bool{false, true} {
		req.Git = git
		run := runRepairWorkflow(t, o, req, "review")
		for _, task := range run.Tasks {
			if task.Attempt != 2 || len(task.Previous) != 1 || (task.Worktree != "") != git {
				t.Fatalf("Git=%v, unexpected attempts: %+v", git, task)
			}
			if git && task.Worktree == task.Previous[0].Worktree {
				t.Fatalf("step %d modified a historical worktree", task.Stage)
			}
		}
		if run.Tasks[1].Result != "Client v2" || !passedReview(run.Tasks[2].Result) {
			t.Fatalf("Git=%v, stale QA evidence: %+v", git, run.Tasks)
		}
		patch, err := o.TeamPatch(run.ID, run.Revision, 1)
		if git {
			if err != nil || !strings.Contains(patch, "+v2") || strings.Contains(patch, "-v1") {
				t.Fatalf("expected a complete patch from the base: %s, %v", patch, err)
			}
			if old := teamTestGit(t, run.Tasks[2].Previous[0].Worktree, "show", ":api.txt"); old != "v1" {
				t.Fatalf("old regression baseline changed: %q", old)
			}
		} else if err == nil || patch != "" {
			t.Fatal("non-Git workflow transferred a patch")
		}
	}
}
