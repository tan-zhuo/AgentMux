//go:build !windows

package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"

	"agentmux/internal/store"
)

// The reviewer uses an independent local clone. It can only see new files
// through the scheduler's dependency patches, and reports through stdin.
func TestTeamGitReviewAndSelectiveRetry(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("Git unavailable")
	}
	o, req, ws := newTeamServiceTest(t)
	for _, cli := range []string{"codex", "claude", "gemini"} {
		if err := os.WriteFile(filepath.Join(ws.Env["PATH"], cli), []byte(teamGitFlowCLI), 0700); err != nil {
			t.Fatal(err)
		}
	}
	ws.RemotePath = filepath.Join(t.TempDir(), "workers")
	teamTestGit(t, filepath.Dir(ws.RemotePath), "init", "-q", ws.RemotePath)
	teamTestFile(t, ws, "base", "approved\n")
	teamTestGit(t, ws.RemotePath, "add", "base")
	teamTestGit(t, ws.RemotePath, "commit", "-qm", "shared base")
	if _, err := o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	review := ws
	review.ID, review.Name, review.RemotePath = "", "review", filepath.Join(t.TempDir(), "review")
	teamTestGit(t, ws.RemotePath, "clone", "--local", "--no-hardlinks", "-q", ws.RemotePath, review.RemotePath)
	review, err := o.core.Store.SaveWorkspace(review)
	if err != nil {
		t.Fatal(err)
	}
	reviewer, err := o.core.Store.SaveAgent(store.Agent{WorkspaceID: review.ID, Name: "reviewer", Command: "gemini"})
	if err != nil {
		t.Fatal(err)
	}
	teamTestFile(t, ws, "base", "private\n")
	teamTestGit(t, ws.RemotePath, "add", "base")
	req.Git, req.Planner = true, "manual"
	req.Members = append(req.Members, TeamMember{AgentID: reviewer.ID})
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if len(draft.Tasks) != 3 || !draft.Tasks[2].ReadOnly || !slices.Equal(draft.Tasks[2].DependsOn, []int{1, 2}) {
		t.Fatalf("unexpected review plan: %+v", draft)
	}
	var assignments []TeamAssignment
	for i, instruction := range []string{"write client", "write server", "check both"} {
		a := draft.Tasks[i].TeamAssignment
		a.Instruction = instruction
		assignments = append(assignments, a)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, assignments); err != nil {
		t.Fatal(err)
	}
	first := waitTeam(t, o, draft.ID, "review")
	a, b, check := first.Tasks[0], first.Tasks[1], first.Tasks[2]
	if a.Worktree == "" || b.Worktree == "" || a.Worktree == b.Worktree || a.PatchBytes == 0 || b.PatchBytes == 0 ||
		filepath.Dir(check.Worktree) != filepath.Dir(review.RemotePath) || check.PatchBytes != 0 || check.Result != "checked v1" {
		t.Fatalf("unexpected handoff: %+v", first.Tasks)
	}
	patch, err := o.TeamPatch(first.ID, first.Revision, 1)
	if err != nil || len(patch) != a.PatchBytes {
		t.Fatalf("patch not available: %v", err)
	}
	for _, index := range []int{-1, 0, 3, 4} {
		if _, err := o.TeamPatch(first.ID, first.Revision, index); err == nil {
			t.Fatal("returned a missing patch")
		}
	}
	// Retry only the first writer. The second writer's saved patch and report
	// must still reach the next review, alongside the revised first result.
	o.core.teams.wg.Wait()
	if _, err := o.TeamRetry(first.ID, first.Revision, 1, "revise client"); err != nil {
		t.Fatal(err)
	}
	next := waitTeam(t, o, draft.ID, "review")
	if _, err = o.TeamPatch(first.ID, first.Revision, 1); err == nil {
		t.Fatal("served a patch for a stale attempt")
	}
	x, y, z := next.Tasks[0], next.Tasks[1], next.Tasks[2]
	if x.Attempt != 2 || x.Worktree == a.Worktree || y.Attempt != 1 || y.Worktree != b.Worktree ||
		z.Attempt != 2 || z.Worktree == check.Worktree || z.Result != "checked v2" {
		t.Fatalf("unexpected selective retry: %+v", next.Tasks)
	}
	if got := teamTestGit(t, check.Worktree, "show", ":client.txt"); got != "v1" {
		t.Fatalf("first review changed after retry: %q", got)
	}
	if got := teamTestGit(t, ws.RemotePath, "status", "--porcelain"); got != "M  base" ||
		teamTestGit(t, ws.RemotePath, "show", ":base") != "private" {
		t.Fatalf("workers modified original checkout: %q", got)
	}
	if got := teamTestGit(t, review.RemotePath, "status", "--porcelain"); got != "" {
		t.Fatalf("reviewer modified original checkout: %q", got)
	}
}

const teamGitFlowCLI = `#!/bin/sh
set -eu
prompt=$(/bin/cat)
[ "$(/bin/cat base)" = approved ]
case "${0##*/}" in
  codex)
    [ ! -e server.txt ]
    case "$prompt" in *"revise client"*) version=v2 ;; *) version=v1 ;; esac
    echo "$version" > client.txt
    echo "client report $version" ;;
  claude)
    [ ! -e client.txt ]
    echo ready > server.txt
    echo "server report" ;;
  gemini)
    [ "$1 $2" = "--approval-mode plan" ]
    version=$(/bin/cat client.txt)
    [ "$(/bin/cat server.txt)" = ready ]
    case "$prompt" in *"client report $version"*) ;; *) exit 21 ;; esac
    case "$prompt" in *"server report"*) ;; *) exit 22 ;; esac
    echo "checked $version" ;;
esac
`
