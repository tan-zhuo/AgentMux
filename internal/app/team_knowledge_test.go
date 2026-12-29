//go:build !windows

package app

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agentmux/internal/store"
)

func TestRoomKnowledgeApprovalRevocationAndCitation(t *testing.T) {
	o, ask, work := newChatTest(t)
	scope := store.KnowledgeScope{Scope: "company"}
	f := uploadNote(t, o, scope, "v1.md", "inventory evidence private-catalogue-value", false)
	before, err := o.TeamPlan(work)
	if err != nil {
		t.Fatal(err)
	}
	f, err = o.KnowledgeEnable(fileRequest(f))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamStart(before.ID, before.Revision, work.Assignments); err == nil {
		t.Fatal("new access silently granted to old draft")
	}
	for _, files := range []map[string]int{nil, {f.ID: 0}, {f.ID: f.Version, "other": 1}} {
		ask.Member.Files = files
		if _, err = o.RoomChat(ask); !errors.Is(err, errKnowledgeChanged) {
			t.Fatal("forged chat approval", err)
		}
	}
	ask.Member.Files = map[string]int{f.ID: f.Version}
	ask.Goal = "inventory"
	if err = os.WriteFile(filepath.Join(ask.Path, "codex"), []byte(`#!/bin/sh
set -eu
msg=$(/bin/cat)
case "$msg" in
 ROOM_CHAT*private-catalogue-value*) echo 'inventory evidence private-catalogue-value in v1.md [K1]';;
 *) exit 11;;
esac
`), 0700); err != nil {
		t.Fatal(err)
	}
	run := waitChat(t, o, ask)
	task := run.Tasks[0]
	if len(task.Sources) != 1 || strings.Contains(task.Result, "catalogue") || strings.Contains(task.Result, f.Name) || !strings.Contains(task.Result, "[K1]") {
		t.Fatal("bad source filtering", task)
	}
	ref := KnowledgeCitationRequest{RoomChatRef: RoomChatRef{RunID: run.ID, AgentID: ask.Member.AgentID, Attempt: 1}}
	got, err := o.KnowledgeCitation(ref)
	if err != nil || got.ID != f.ID || !strings.Contains(got.Text, "catalogue") {
		t.Fatal(got, err)
	}
	forged := ref
	forged.AgentID = work.Members[1].AgentID
	if _, err = o.KnowledgeCitation(forged); err == nil {
		t.Fatal("forged employee reference")
	}
	if _, err = o.KnowledgeEnable(fileRequest(f)); err != nil {
		t.Fatal(err)
	}
	if _, err = o.KnowledgeCitation(ref); !errors.Is(err, errKnowledgeChanged) {
		t.Fatal("revoked source returned")
	}
	if _, err = o.RoomChat(ask); !errors.Is(err, errKnowledgeChanged) {
		t.Fatal("revoked document accepted")
	}
}

func TestRoomKnowledgeLookupDoesNotGrantAuthority(t *testing.T) {
	for _, scenario := range []string{"forged", "revoked", "revoked while blocked"} {
		t.Run(scenario, func(t *testing.T) {
			o, ask, _ := newChatTest(t)
			f := uploadNote(t, o, store.KnowledgeScope{Scope: "company"}, "old.md", "inventory checklist", false)
			f, err := o.KnowledgeEnable(fileRequest(f))
			if err != nil {
				t.Fatal(err)
			}
			ask.Member.Lookup = true
			ask.Member.Files = map[string]int{f.ID: f.Version}
			script := `#!/bin/sh
set -eu
msg=$(/bin/cat)
case "$msg" in
 KNOWLEDGE_LOOKUP*)
   echo ready > looking
   if [ -f forged ]; then echo '{"query":"inventory","scope":"other"}'; exit 0; fi
   if [ -f blocked ]; then echo '{"query":"inventory"}'; exit 0; fi
   n=0
   while [ ! -f proceed ] && [ "$n" -lt 400 ]; do /bin/sleep .025; n=$((n+1)); done
   echo '{"query":"inventory"}';;
 ROOM_CHAT*inventory\ checklist*)
   if [ ! -f blocked ]; then echo unauthorized > started; exit 1; fi
   echo ready > reporting
   n=0
   while [ ! -f proceed ] && [ "$n" -lt 400 ]; do /bin/sleep .025; n=$((n+1)); done
   echo "TEAM_BLOCKED stale answer";;
 *) echo unauthorized > started;;
esac
`
			write := func(name, data string) {
				t.Helper()
				if e := os.WriteFile(filepath.Join(ask.Path, name), []byte(data), 0700); e != nil {
					t.Fatal(e)
				}
			}
			write("codex", script)
			if scenario == "forged" {
				write("forged", "1")
			}
			marker := "looking"
			if scenario == "revoked while blocked" {
				write("blocked", "1")
				marker = "reporting"
			}
			start, err := o.RoomChat(ask)
			if err != nil {
				t.Fatal(err)
			}
			if scenario != "forged" {
				deadline := time.Now().Add(8 * time.Second)
				for {
					if _, err := os.Stat(filepath.Join(ask.Path, marker)); err == nil {
						break
					}
					if time.Now().After(deadline) {
						t.Fatal("lookup missing")
					}
					time.Sleep(10 * time.Millisecond)
				}
				if _, err = o.KnowledgeEnable(fileRequest(f)); err != nil {
					t.Fatal(err)
				}
				write("proceed", "yes")
			}
			result := waitTeam(t, o, start.ID, "failed")
			o.core.teams.wg.Wait()
			if _, err = os.Stat(filepath.Join(ask.Path, "started")); !errors.Is(err, os.ErrNotExist) {
				t.Fatal("started after invalid lookup")
			}
			task := result.Tasks[0]
			if task.Status != "failed" || len(task.Sources) != 0 || task.Result != "" || scenario == "forged" && !strings.Contains(task.Error, "invalid_query") {
				t.Fatal(task)
			}
		})
	}
}

func TestRoomKnowledgeLookupUsesIsolatedGitTree(t *testing.T) {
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
	teamTestFile(t, ws, "version", "committed")
	teamTestGit(t, ws.RemotePath, "add", "version")
	teamTestGit(t, ws.RemotePath, "commit", "-qm", "fixture")
	teamTestFile(t, ws, "version", "local changes")
	if _, err = o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	const cli = `#!/bin/sh
set -eu
[ "$(/bin/cat version)" = committed ] || exit 17
msg=$(/bin/cat)
case "$msg" in
 KNOWLEDGE_LOOKUP*) echo '{"query":"dispatch"}';;
 TEAM_TASK*dispatch*) echo 'ok [K1]';;
 *) exit 18;;
esac
`
	if err = os.WriteFile(filepath.Join(ask.Path, "codex"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	f := uploadNote(t, o, store.KnowledgeScope{Scope: "company"}, "ops.md", "dispatch procedure", false)
	f, err = o.KnowledgeEnable(fileRequest(f))
	if err != nil {
		t.Fatal(err)
	}
	req.Members, req.Assignments, req.Git = req.Members[:1], req.Assignments[:1], true
	req.Members[0].Files = map[string]int{f.ID: f.Version}
	req.Members[0].Lookup = true
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	result := waitTeam(t, o, draft.ID, "review")
	o.core.teams.wg.Wait()
	if task := result.Tasks[0]; task.Worktree == "" || len(task.Sources) != 1 || task.Result != "ok [K1]" {
		t.Fatal(task)
	}
}
