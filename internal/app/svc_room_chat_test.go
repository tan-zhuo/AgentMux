//go:build !windows

package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

// Real core, SQLite, scheduler and local transport, with a private CLI on PATH.
func newChatTest(t *testing.T) (*OrchService, RoomChatRequest, TeamRequest) {
	t.Helper()
	o, plan, ws := newTeamServiceTest(t)
	confirmRoomTargets(t, o, plan.Members)
	id := plan.Members[0].AgentID
	dir, err := o.SaveRoomDirectory(RoomDirectory{
		Profiles: []RoomProfile{{AgentID: id, Nickname: "小禾", Title: "Leader", Duty: "private instruction"}},
		Groups:   []RoomGroup{{ID: uuid.NewString(), Name: "研发组", MemberIDs: []string{id}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	plan.RoomID, plan.DirectoryRevision, plan.Mode, plan.Planner = "all", dir.Revision, "parallel", "manual"
	plan.Assignments = []TeamAssignment{
		{Instruction: "inspect only", ReadOnly: true},
		{Instruction: "unrelated work", ReadOnly: true},
	}
	ask := RoomChatRequest{
		RoomID: "all", DirectoryRevision: dir.Revision, Member: plan.Members[0], Goal: "请说明原因",
		HostName: "local", Path: ws.RemotePath, CLI: "codex",
	}
	return o, ask, plan
}

func waitChat(t *testing.T, o *OrchService, req RoomChatRequest) TeamRun {
	t.Helper()
	start, err := o.RoomChat(req)
	if err != nil {
		t.Fatal(err)
	}
	if !start.Chat || start.Git || start.Status != "running" || len(start.Tasks) != 1 || !start.Tasks[0].ReadOnly {
		t.Fatalf("not a direct read-only turn: %+v", start)
	}
	result := waitTeam(t, o, start.ID, "accepted")
	o.core.teams.wg.Wait()
	if !result.Chat || result.Tasks[0].Status != "done" || result.Tasks[0].EndedAtMS == 0 ||
		result.Tasks[0].EndedAtMS/1000 != result.Tasks[0].EndedAt {
		t.Fatalf("missing completed chat turn: %+v", result)
	}
	return result
}

func TestRoomChatRepliesAndBoundedHistory(t *testing.T) {
	o, ask, _ := newChatTest(t)
	ask.Member.Role = "spoofed position"
	if _, err := o.RoomPost("all", "unrelated private note"); err != nil {
		t.Fatal(err)
	}
	const cli = `#!/bin/sh
set -eu
[ "$*" = "exec -s read-only -" ] || exit 12
/bin/cat > worker.prompt
/bin/cat answer
`
	if err := os.WriteFile(filepath.Join(ask.Path, "codex"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	for i := range 6 {
		ask.Goal = fmt.Sprintf("question-%d", i)
		answer := fmt.Sprintf("answer-%d private instruction %s", i, strings.Repeat("件", 2100))
		if err := os.WriteFile(filepath.Join(ask.Path, "answer"), []byte(answer), 0600); err != nil {
			t.Fatal(err)
		}
		result := waitChat(t, o, ask)
		if result.Tasks[0].Role != "Leader" || strings.Contains(result.Tasks[0].Result, "private instruction") {
			t.Fatal("untrusted role or private member context leaked")
		}
		if i == 0 && result.ReplyTo != nil {
			t.Fatal("standalone question quoted another message")
		}
		if i > 0 {
			quote := result.ReplyTo
			if quote == nil || quote.Author != "小禾" || quote.RoomChatRef != *ask.ReplyTo ||
				utf8.RuneCountInString(quote.Text) != 160 || !strings.HasPrefix(quote.Text, fmt.Sprintf("answer-%d ", i-1)) {
				t.Fatalf("invalid quote: %+v", quote)
			}
		}
		raw, err := os.ReadFile(filepath.Join(ask.Path, "worker.prompt"))
		if err != nil {
			t.Fatal(err)
		}
		lines := strings.Split(string(raw), "\n")
		if len(lines) < 3 || lines[0] != "ROOM_CHAT" || strings.Contains(string(raw), "unrelated private note") {
			t.Fatal("chat used a work prompt or included an unrelated post")
		}
		var prompt struct {
			Question string
			ReadOnly bool
			Thread   []chatTurn
		}
		if err := json.Unmarshal([]byte(lines[2]), &prompt); err != nil {
			t.Fatal(err)
		}
		if !prompt.ReadOnly || prompt.Question != ask.Goal || len(prompt.Thread) != min(i, 4) {
			t.Fatal("unexpected question or history depth")
		}
		for j, turn := range prompt.Thread {
			n := i - len(prompt.Thread) + j
			if turn.Question != fmt.Sprintf("question-%d", n) || !strings.HasPrefix(turn.Answer, fmt.Sprintf("answer-%d ", n)) ||
				utf8.RuneCountInString(turn.Answer) > 2000 || strings.Contains(turn.Answer, "private instruction") {
				t.Fatalf("turn %d history mismatch", j)
			}
		}
		_, payload, err := o.core.Store.GetTeam(result.ID)
		if err != nil || strings.Contains(payload, "private instruction") || strings.Contains(payload, "thread") {
			t.Fatalf("history or private details copied into run, err=%v", err)
		}
		ask.ReplyTo = &RoomChatRef{RunID: result.ID, AgentID: ask.Member.AgentID, Attempt: 1}
	}
	// A subsequent standalone question starts fresh, even to the same member.
	ask.ReplyTo, ask.Goal = nil, "different subject"
	waitChat(t, o, ask)
	raw, err := os.ReadFile(filepath.Join(ask.Path, "worker.prompt"))
	if err != nil || strings.Contains(string(raw), "question-") || strings.Contains(string(raw), `"thread"`) {
		t.Fatal("unquoted turn included earlier history")
	}
	messages, err := o.RoomMessages("all", 0)
	if err != nil || len(messages) != 8 {
		t.Fatalf("expected one post for each question plus a note, got %d, %v", len(messages), err)
	}
}

func TestRoomChatQuotesOneWorkReport(t *testing.T) {
	o, ask, plan := newChatTest(t)
	draft, err := o.TeamPlan(plan)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, plan.Assignments); err != nil {
		t.Fatal(err)
	}
	work := waitTeam(t, o, draft.ID, "review")
	o.core.teams.wg.Wait()
	if work.Tasks[0].EndedAtMS >= work.Tasks[1].EndedAtMS {
		t.Fatal("serialized work replies lost their receipt order")
	}
	ask.ReplyTo = &RoomChatRef{RunID: work.ID, AgentID: ask.Member.AgentID, Attempt: 1}
	answer := waitChat(t, o, ask)
	if runs, err := o.TeamRuns(); err != nil || len(runs) != 1 || runs[0].ID != work.ID || runs[0].Chat {
		t.Fatalf("completed chat appeared in work history: %+v, %v", runs, err)
	}
	prompt, err := os.ReadFile(filepath.Join(ask.Path, "worker.prompt"))
	if err != nil || !strings.Contains(string(prompt), work.Tasks[0].Result) || strings.Contains(string(prompt), work.Tasks[1].Result) {
		t.Fatal("wrong member report in question")
	}
	if _, err := o.TeamRetry(work.ID, work.Revision, 1, "refresh"); err != nil {
		t.Fatal(err)
	}
	work = waitTeam(t, o, work.ID, "review")
	o.core.teams.wg.Wait()
	if _, err := o.RoomChat(ask); !errors.Is(err, errChatReference) {
		t.Fatalf("replaced attempt quoted: %v", err)
	}
	ask.ReplyTo.RunID = answer.ID
	if _, err := o.RoomChat(ask); !errors.Is(err, errChatReference) {
		t.Fatalf("replaced ancestor quoted: %v", err)
	}
	if first := work.Tasks[0].Previous[0]; first.Attempt != 1 || first.EndedAtMS <= 0 || first.EndedAtMS >= work.Tasks[0].EndedAtMS {
		t.Fatal("previous attempt lost its timestamp")
	}
}

func TestRoomChatDestinationGuards(t *testing.T) {
	o, ask, plan := newChatTest(t)
	dir, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.SaveConfig(OrchConfig{}); err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomChat(ask); !errors.Is(err, errTeamDisabled) {
		t.Fatalf("disabled orchestration allowed a turn: %v", err)
	}
	if _, err := o.SaveConfig(OrchConfig{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	for _, change := range []func(*RoomChatRequest){
		func(r *RoomChatRequest) { r.Member.ProjectID = uuid.NewString() },
		func(r *RoomChatRequest) { r.Member.WorkspaceID = uuid.NewString() },
		func(r *RoomChatRequest) { r.Member.ServerID = uuid.NewString() },
		func(r *RoomChatRequest) { r.RoomID = "" },
		func(r *RoomChatRequest) { r.HostName = "renamed" },
		func(r *RoomChatRequest) { r.Path = "/different" },
		func(r *RoomChatRequest) { r.CLI = "claude" },
		func(r *RoomChatRequest) { r.DirectoryRevision++ },
		func(r *RoomChatRequest) { r.Goal = " \n " },
		func(r *RoomChatRequest) { r.Goal = strings.Repeat("件", 4001) },
		func(r *RoomChatRequest) { r.Goal = "bad\x00question" },
		func(r *RoomChatRequest) { r.ReplyTo = &RoomChatRef{} },
		func(r *RoomChatRequest) { r.RoomID, r.Member, r.CLI = dir.Groups[0].ID, plan.Members[1], "claude" },
	} {
		bad := ask
		change(&bad)
		if _, err := o.RoomChat(bad); err == nil {
			t.Fatalf("chat used an invalid target or message: %.120v", bad)
		}
	}
	if messages, err := o.RoomMessages("all", 0); err != nil || len(messages) != 0 {
		t.Fatal("invalid chat left a message")
	}
	if runs, err := o.TeamRuns(); err != nil || len(runs) != 0 {
		t.Fatal("invalid chat left an executable draft")
	}
	ask.RoomID = dir.Groups[0].ID
	source := waitChat(t, o, ask)
	ask.ReplyTo = &RoomChatRef{RunID: source.ID, AgentID: ask.Member.AgentID, Attempt: 1}
	bad := ask
	bad.RoomID = "all"
	if _, err := o.RoomChat(bad); !errors.Is(err, errChatReference) {
		t.Fatalf("cross-group reply: %v", err)
	}
	bad.Member, bad.CLI = plan.Members[1], "claude"
	if _, err := o.RoomChat(bad); !errors.Is(err, errChatReference) {
		t.Fatalf("cross-agent reply: %v", err)
	}
	saved := dir.Groups
	dir.Groups = nil
	dir, err = o.SaveRoomDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	dir.Groups = saved
	dir, err = o.SaveRoomDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	ask.DirectoryRevision = dir.Revision
	if _, err := o.RoomChat(ask); !errors.Is(err, errChatReference) {
		t.Fatalf("deleted room's archived result quoted: %v", err)
	}
}

func TestRoomChatCannotRetargetReplies(t *testing.T) {
	o, ask, plan := newChatTest(t)
	source := waitChat(t, o, ask)
	ask.ReplyTo = &RoomChatRef{RunID: source.ID, AgentID: ask.Member.AgentID, Attempt: 1}
	other := ask
	other.Member, other.CLI = plan.Members[1], "claude"
	if _, err := o.RoomChat(other); !errors.Is(err, errChatReference) {
		t.Fatalf("member B received member A's quote: %v", err)
	}
	other.ReplyTo = &RoomChatRef{RunID: source.ID, AgentID: other.Member.AgentID, Attempt: 1}
	if _, err := o.RoomChat(other); !errors.Is(err, errChatReference) {
		t.Fatalf("forged quote author accepted: %v", err)
	}
	// A change need not affect any displayed fields, e.g. a different
	// environment can redirect a CLI to a different endpoint.
	ws, err := o.core.Store.GetWorkspace(ask.Member.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	ws.Env["ENVIRONMENT"] = "different"
	if _, err := o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomChat(ask); !errors.Is(err, errChatReference) {
		t.Fatalf("changed target retained conversation context: %v", err)
	}
}

func TestRoomChatFailedRetryAndFollowUp(t *testing.T) {
	o, ask, _ := newChatTest(t)
	fail := filepath.Join(ask.Path, "fail")
	if err := os.WriteFile(fail, nil, 0600); err != nil {
		t.Fatal(err)
	}
	started, err := o.RoomChat(ask)
	if err != nil {
		t.Fatal(err)
	}
	failed := waitTeam(t, o, started.ID, "failed")
	o.core.teams.wg.Wait()
	runs, err := o.TeamRuns()
	if err != nil || len(runs) != 1 || !runs[0].Chat || runs[0].ID != failed.ID || runs[0].Revision != failed.Revision {
		t.Fatalf("failed question unavailable for retry: %+v, %v", runs, err)
	}
	if err := os.Remove(fail); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamRetry(runs[0].ID, runs[0].Revision, 1, "try again"); err != nil {
		t.Fatal(err)
	}
	waitTeam(t, o, started.ID, "accepted")
	o.core.teams.wg.Wait()
	if runs, err := o.TeamRuns(); err != nil || len(runs) != 0 {
		t.Fatalf("successful retry remained in work history: %+v, %v", runs, err)
	}
	// Reconstruct the quote from the room alone, like a fresh client.
	messages, err := o.RoomMessages("all", 0)
	if err != nil || len(messages) != 1 {
		t.Fatalf("messages after retry: %+v, %v", messages, err)
	}
	restored, err := o.TeamGet(messages[0].RunID)
	if err != nil || !restored.Chat || restored.Revision != messages[0].RunRevision || restored.Tasks[0].Attempt != 2 {
		t.Fatalf("lost retried chat: %+v, %v", restored, err)
	}
	ask.Goal = "请继续说明"
	ask.ReplyTo = &RoomChatRef{RunID: restored.ID, AgentID: ask.Member.AgentID, Attempt: 2}
	if answer := waitChat(t, o, ask); answer.ReplyTo == nil || answer.ReplyTo.Text != restored.Tasks[0].Result {
		t.Fatal("failed to continue from the latest reply")
	}
}

func TestRoomChatCancelAndRetry(t *testing.T) {
	o, ask, _ := newChatTest(t)
	pause := filepath.Join(ask.Path, "pause")
	if err := os.WriteFile(pause, nil, 0600); err != nil {
		t.Fatal(err)
	}
	turn, err := o.RoomChat(ask)
	if err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(5 * time.Second); ; {
		if _, err := os.Stat(filepath.Join(ask.Path, "worker.prompt")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("chat did not start")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := o.RoomChat(ask); err == nil {
		t.Fatal("duplicate worker started during a turn")
	}
	if err := o.TeamCancel(turn.ID); err != nil {
		t.Fatal(err)
	}
	cancelled := waitTeam(t, o, turn.ID, "cancelled")
	o.core.teams.wg.Wait()
	messages, err := o.RoomMessages("all", 0)
	if err != nil || len(messages) != 1 {
		t.Fatalf("cancelled chat missing: %+v, %v", messages, err)
	}
	if _, err := o.RoomReact("all", messages[0].ID, ask.Member.AgentID, 1, "👀", true); err != nil {
		t.Fatal(err)
	}
	if runs, err := o.TeamRuns(); err != nil || len(runs) != 1 || !runs[0].Chat || runs[0].ID != turn.ID {
		t.Fatalf("cancelled chat disappeared from retry list: %+v, %v", runs, err)
	}
	if _, err := o.TeamStart(turn.ID, cancelled.Revision, []TeamAssignment{{Instruction: "write files"}}); err == nil {
		t.Fatal("cancelled chat converted to a write task")
	}
	if err := os.Remove(pause); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamRetry(turn.ID, cancelled.Revision, 1, "再问一次"); err != nil {
		t.Fatal(err)
	}
	done := waitTeam(t, o, turn.ID, "accepted")
	if !done.Chat || !done.Tasks[0].ReadOnly || done.Tasks[0].Attempt != 2 || len(done.Tasks[0].Previous) != 1 ||
		done.Tasks[0].Previous[0].Attempt != 1 || done.Tasks[0].Previous[0].Status != "cancelled" {
		t.Fatal("retry lost chat state")
	}
	if post, err := o.RoomReact("all", messages[0].ID, ask.Member.AgentID, 1, "👀", false); err != nil ||
		len(post.Reactions) != 0 || post.ReactionRevision != 2 {
		t.Fatalf("cancelled reply lost its original reaction: %+v, %v", post, err)
	}
	if runs, err := o.TeamRuns(); err != nil || len(runs) != 0 {
		t.Fatalf("successful retry still in work history: %+v, %v", runs, err)
	}
	if messages, err := o.RoomMessages("all", 0); err != nil || len(messages) != 1 {
		t.Fatal("retry duplicated the original question")
	}
}
