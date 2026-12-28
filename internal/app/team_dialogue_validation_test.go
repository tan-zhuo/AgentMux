//go:build !windows

package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func TestRoomHandoffConflictingTurn(t *testing.T) {
	for _, kind := range []string{"confirm", "approve", "restate"} {
		for _, text := range []string{"TEAM_BLOCKED missing fixtures", "ok\n [REVISE #1]", "ok\rHANDOFF_ASK {}", "ok\n[PASS]"} {
			raw, _ := json.Marshal(map[string]string{"kind": kind, "ref": "r-1", "text": text})
			if _, _, err := decodeTurn(string(raw), "r-1", []string{kind}); err == nil {
				t.Fatalf("accepted conflicting %s: %q", kind, text)
			}
		}
	}
	if _, _, err := decodeTurn(`{"ref":"r-1","kind":"confirm","text":"Use [REVISE] if it fails."}`, "r-1", []string{"confirm"}); err != nil {
		t.Fatal("ordinary mention rejected", err)
	}
}

func TestRoomHandoffQuestionFields(t *testing.T) {
	in := teamInput{workflow: &workflowInput{maxQuestions: 1}}
	for _, body := range []string{
		`{"step":2,"step":1,"question":"Which?"}`,
		`{"step":2,"\u0073tep":1,"question":"Which?"}`,
		`{"STEP":1,"question":"Which?"}`,
		`{"step":1,"question":"Where?","question":"Which?"}`,
		`{"step":1,"question":"Which?","answer":""}`,
		`{"step":1,"question":"Which?","questionAtMs":1}`,
		`{"step":1,"question":"Which?"} {}`,
		`{"step":1}`, `{"step":"1","question":"Which?"}`,
		`{"step":null,"question":"Which?"}`, `{"step":1.1,"question":"Which?"}`,
		"{\"step\":1,\"question\":\"\xff\"}",
	} {
		_, history, err := (&OrchService{}).clarifyWorkflow(t.Context(), in, store.Workspace{}, roomContext{}, askMarker+" "+body)
		if err == nil || err.Error() != "invalid handoff question" || len(history) != 0 {
			t.Fatalf("ambiguous message reached routing: %q, %v, %v", body, history, err)
		}
	}
}

func TestRoomHandoffReplyBounds(t *testing.T) {
	for _, test := range []struct {
		name, reply, wantErr string
	}{
		{"full", strings.Repeat("界", 2000), ""},
		{"too long", strings.Repeat("界", 2001), "handoff answer exceeds 2000 characters"},
		{"blocked", "Use cents.\nTEAM_BLOCKED missing data", "upstream could not resolve the question"},
		{"incomplete", "Use cents.\n[… truncated …]", "upstream could not resolve the question"},
	} {
		t.Run(test.name, func(t *testing.T) {
			o, base, ws := newTeamServiceTest(t)
			req := workflowRequest(t, o, base)
			req.Assignments[1].ReadOnly = false
			req.Workflow.Clarify = false
			req.Workflow.Steps[1].Handoffs = []HandoffRule{{From: 1, Mode: "clarify", Rounds: 1, Criteria: "unit of payment"}}
			req.Workflow.Steps[2].Handoffs = []HandoffRule{{From: 1, Mode: "direct", Criteria: "unrelated criteria"}}
			setRepairCLI(t, ws.RemotePath, "codex", `
case "$msg" in
    HANDOFF_REPLY*)
        [ "$*" = "exec -s read-only -" ]
        printf '%s' "$msg" > reply.in
        printf '%s' '`+test.reply+`';;
    *) printf 'checked\n[PASS]\n';;
esac`)
			setRepairCLI(t, ws.RemotePath, "claude", `
case "$msg" in
    *'"answer":'*) echo done > resumed; printf 'reviewed\n[PASS]\n';;
    *) echo 'HANDOFF_ASK {"step":1,"question":"Which unit?"}';;
esac`)
			want := "review"
			if test.wantErr != "" {
				want = "failed"
			}
			run := runRepairWorkflow(t, o, req, want)
			task := run.Tasks[1]
			data, err := os.ReadFile(filepath.Join(ws.RemotePath, "reply.in"))
			if err != nil || !strings.Contains(string(data), `"criteria":"unit of payment"`) || strings.Contains(string(data), "unrelated criteria") {
				t.Fatalf("wrong criteria %s, %v", data, err)
			}
			if task.Error != test.wantErr || task.Exchange == nil || task.Exchange.Question != "Which unit?" {
				t.Fatal(task)
			}
			_, err = os.Stat(filepath.Join(ws.RemotePath, "resumed"))
			if test.wantErr == "" {
				if err != nil || task.Exchange.Answer != test.reply {
					t.Fatal("valid reply not delivered", task, err)
				}
			} else if !os.IsNotExist(err) || task.Exchange.Answer != "" && task.Exchange.Answer != test.reply {
				t.Fatal("resumed with invalid reply or kept partial answer", task, err)
			}
		})
	}
}

func TestRoomHandoffReplyMembershipChanged(t *testing.T) {
	for idx, role := range []string{"sender", "recipient"} {
		t.Run(role, func(t *testing.T) {
			o, base, ws := newTeamServiceTest(t)
			req := workflowRequest(t, o, base)
			setRepairCLI(t, ws.RemotePath, "codex", `
case "$msg" in
    HANDOFF_REPLY*)
        echo waiting > started
        while [ ! -e resume ]; do /bin/sleep 0.02; done
        echo "stale reply";;
    *) echo "API ready";;
esac`)
			setRepairCLI(t, ws.RemotePath, "claude", `echo 'HANDOFF_ASK {"step":1,"question":"Which unit?"}'`)
			draft, err := o.TeamPlan(req)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
				t.Fatal(err)
			}
			defer o.TeamCancel(draft.ID)
			for end := time.Now().Add(5 * time.Second); ; {
				if _, err = os.Stat(filepath.Join(ws.RemotePath, "started")); err == nil {
					break
				}
				if time.Now().After(end) {
					t.Fatal("reply did not start")
				}
				time.Sleep(10 * time.Millisecond)
			}
			id := uuid.NewString()
			if _, err := o.SaveRoomDirectory(RoomDirectory{
				Departments: []RoomDepartment{{ID: id, Name: "New team"}},
				Profiles:    []RoomProfile{{AgentID: req.Members[idx].AgentID, DepartmentID: id}},
			}); err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(filepath.Join(ws.RemotePath, "resume"), nil, 0600); err != nil {
				t.Fatal(err)
			}
			task := waitTeam(t, o, draft.ID, "failed").Tasks[1]
			o.core.teams.wg.Wait()
			if !strings.Contains(task.Error, "target changed") || len(task.Exchanges) != 1 || task.Exchange == nil ||
				task.Exchange.Question != "Which unit?" || task.Exchange.Answer != "" || task.Exchange.AnswerAtMS != 0 {
				t.Fatal("stale reply persisted or question lost", task)
			}
		})
	}
}
