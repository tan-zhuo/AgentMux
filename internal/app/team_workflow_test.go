//go:build !windows

package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestRoomWorkflowTemplates(t *testing.T) {
	o, req, _ := newTeamServiceTest(t)
	templates := []WorkflowTemplate{{ID: uuid.NewString(), Name: "Test delivery", Rules: "Provide evidence", Clarify: true, Steps: []WorkflowStep{
		{Name: "Case design", AgentID: req.Members[0].AgentID, TeamAssignment: TeamAssignment{ReadOnly: true, Instruction: "write cases"}},
		{Name: "Review", Gate: true, TeamAssignment: TeamAssignment{ReadOnly: true, Instruction: "inspect", DependsOn: []int{1}}},
	}}}
	if _, err := o.SaveRoomWorkflows(0, templates); err != nil {
		t.Fatal(err)
	}
	if _, err := o.SaveRoomWorkflows(0, []WorkflowTemplate{}); err == nil {
		t.Fatal("lost update")
	}
	lib, err := o.RoomWorkflows()
	if err != nil || lib.Revision != 1 || len(lib.Templates) != 1 || !lib.Templates[0].Clarify || !lib.Templates[0].Steps[1].Gate {
		t.Fatal(lib, err)
	}
	templates[0].Steps[0].DependsOn = []int{2}
	if _, err := o.SaveRoomWorkflows(1, templates); err == nil {
		t.Fatal("accepted forward dependency")
	}
	if _, err := o.SaveRoomWorkflows(1, []WorkflowTemplate{}); err != nil {
		t.Fatal(err)
	}
	if runs, err := o.TeamRuns(); err != nil || len(runs) != 0 {
		t.Fatal("saving a template ran a task")
	}
}

func workflowRequest(t *testing.T, o *OrchService, req TeamRequest) TeamRequest {
	req.Mode, req.Planner, req.RoomID = "parallel", "manual", "all"
	req.Members = append(req.Members, req.Members[0])
	confirmRoomTargets(t, o, req.Members)
	req.Assignments = []TeamAssignment{
		{Instruction: "Write acceptance tests", ReadOnly: true},
		{Instruction: "Review coverage", ReadOnly: true, DependsOn: []int{1}},
		{Instruction: "Verify", ReadOnly: true, DependsOn: []int{1, 2}},
	}
	req.Workflow = &WorkflowSpec{Name: "Acceptance", Rules: "Show evidence", Clarify: true, Steps: []WorkflowStage{
		{Name: "Cases"}, {Name: "Group review", Gate: true}, {Name: "Verify", Gate: true},
	}}
	return req
}

func TestRoomWorkflowHandoffReviewAndRetry(t *testing.T) {
	o, request, ws := newTeamServiceTest(t)
	req := workflowRequest(t, o, request)
	put := func(name, body string) {
		if err := os.WriteFile(filepath.Join(ws.RemotePath, name), []byte(body), 0700); err != nil {
			t.Fatal(err)
		}
	}
	put("codex", `#!/bin/sh
set -eu
[ "$*" = "exec -s read-only -" ] || exit 10
message=$(/bin/cat)
case "$message" in
 HANDOFF_REPLY*) echo "$message" > clarify.in; echo "use 409";;
 ROOM_CHAT*) echo "$message" > follow.in; echo "quoted";;
 *'"task":1,'*) echo "case 1";;
 *'"task":3,'*) echo "$message" > final.in; echo "verified order conflict"; echo "[PASS]";;
 *) exit 3;;
esac`)
	put("claude", `#!/bin/sh
set -eu
[ "$*" = "-p --permission-mode plan" ] || exit 11
message=$(/bin/cat)
case "$message" in
 *'"answer":"use 409"'*)
  echo "$message" > resume.in
  if [ -f fixed ]; then echo "case approved"; echo "[PASS]"
  else echo "needs more evidence"; echo "[REVISE]";fi;;
 *) echo "$message" > review.in; echo 'HANDOFF_ASK {"step":1,"question":"Which status?"}';;
esac`)
	bad := req
	bad.Workflow = nil
	if _, err := o.TeamPlan(bad); err == nil {
		t.Fatal("duplicate owners accepted in ordinary plan")
	}
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	run := waitTeam(t, o, draft.ID, "failed")
	if run.Tasks[2].Status != "blocked" || run.Tasks[1].Exchange == nil || run.Tasks[1].Exchange.Answer != "use 409" {
		t.Fatalf("missing exchange or gate %+v", run.Tasks)
	}
	if _, err = os.Stat(filepath.Join(ws.RemotePath, "final.in")); !os.IsNotExist(err) {
		t.Fatal("verification bypassed review")
	}
	put("fixed", "ok")
	if _, err = o.TeamRetry(run.ID, run.Revision, 2, "Updated evidence"); err != nil {
		t.Fatal(err)
	}
	run = waitTeam(t, o, draft.ID, "review")
	if run.Tasks[0].Attempt != 1 || run.Tasks[1].Attempt != 2 || run.Tasks[2].Attempt != 1 || run.Tasks[1].Previous[0].Exchange == nil {
		t.Fatal(run.Tasks)
	}
	messages, err := o.RoomMessages("all", 0)
	if err != nil || len(messages) != 1 {
		t.Fatal(messages, err)
	}
	agent := req.Members[0].AgentID
	if _, err = o.RoomReact("all", messages[0].ID, agent, 1, "👍", true); err == nil {
		t.Fatal("ambiguous attempt")
	}
	if _, err = o.RoomStepReact("all", messages[0].ID, agent, 1, 2, "👍", true); err == nil {
		t.Fatal("wrong step owner")
	}
	for _, step := range []int{1, 3} {
		if _, err = o.RoomStepReact("all", messages[0].ID, agent, 1, step, "👍", true); err != nil {
			t.Fatal(err)
		}
	}
	m, err := o.RoomMessage("all", messages[0].ID)
	if err != nil || len(m.Reactions) != 2 || m.Reactions[0].Stage == m.Reactions[1].Stage {
		t.Fatal("step responses collided", m, err)
	}
	ask := RoomChatRequest{Goal: "Which case?", RoomID: "all", Member: req.Members[0], CLI: "codex", HostName: run.Tasks[0].HostName, Path: ws.RemotePath, ReplyTo: &RoomChatRef{RunID: run.ID, AgentID: agent, Stage: 3, Attempt: 1}}
	chat, err := o.RoomChat(ask)
	if err != nil {
		t.Fatal(err)
	}
	waitTeam(t, o, chat.ID, "accepted")
	for file, words := range map[string][]string{
		"review.in":  {"Show evidence", "case 1", "Group review", "handOffTo"},
		"clarify.in": {"Which status?", "case 1"},
		"resume.in":  {"use 409", "Updated evidence"},
		"final.in":   {"case approved", "case 1"},
		"follow.in":  {"verified order conflict"},
	} {
		b, err := os.ReadFile(filepath.Join(ws.RemotePath, file))
		if err != nil {
			t.Fatal(err)
		}
		for _, word := range words {
			if !strings.Contains(string(b), word) {
				t.Fatalf("%s missing %s", file, word)
			}
		}
	}
}

func TestRoomWorkflowLimits(t *testing.T) {
	for _, v := range []string{"", "[PASS]", "ok [PASS]", "no\n[REVISE]\n[PASS]", "ok\n[PASS]\nno"} {
		if passedReview(v) {
			t.Fatal(v)
		}
	}
	if !passedReview("verified cases\r\n[PASS]\r\n") {
		t.Fatal("valid approval rejected")
	}
	for _, cfg := range []struct {
		allow  bool
		target string
	}{{false, "1"}, {true, "3"}, {true, "0"}, {true, "1"}} {
		o, request, ws := newTeamServiceTest(t)
		req := workflowRequest(t, o, request)
		req.Workflow.Clarify = cfg.allow
		if err := os.WriteFile(filepath.Join(ws.RemotePath, "claude"), []byte(`#!/bin/sh
/bin/cat >/dev/null
echo X >> calls
echo 'HANDOFF_ASK {"step":`+cfg.target+`,"question":"Need information"}'`), 0700); err != nil {
			t.Fatal(err)
		}
		draft, err := o.TeamPlan(req)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
			t.Fatal(err)
		}
		run := waitTeam(t, o, draft.ID, "failed")
		if run.Tasks[1].Status != "failed" || run.Tasks[2].Status != "blocked" {
			t.Fatal(run.Tasks)
		}
		calls, _ := os.ReadFile(filepath.Join(ws.RemotePath, "calls"))
		want := 1
		if cfg.allow && cfg.target == "1" {
			want = 2
		}
		if strings.Count(string(calls), "X") != want {
			t.Fatal("unexpected follow-ups", cfg, string(calls))
		}
		if (run.Tasks[1].Exchange != nil) != (want == 2) {
			t.Fatal("routed an unapproved question")
		}
	}
}
