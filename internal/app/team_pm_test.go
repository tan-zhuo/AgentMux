//go:build !windows

package app

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

// Exercise the coordinator, encrypted room/run snapshots and local transport
// with a private CLI on PATH. The two rooms share the same worker and PM.
func newPMTest(t *testing.T) (*OrchService, TeamRequest, string, string) {
	t.Helper()
	o, ask, req := newChatTest(t)
	pmID := req.Members[1].AgentID
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	d.Profiles = append(d.Profiles, RoomProfile{AgentID: pmID, Nickname: "小周", Duty: "private PM duty"})
	d.Groups[0].MemberIDs = append(d.Groups[0].MemberIDs, pmID)
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	req.Members = req.Members[:1]
	req.RoomID, req.DirectoryRevision = d.Groups[0].ID, d.Revision
	req.Assignments = []TeamAssignment{{Instruction: "inspect change DB_PASSWORD=hide-me", ReadOnly: true}}
	return o, req, pmID, ask.Path
}

func submitPMTest(t *testing.T, o *OrchService, req TeamRequest, pmID string) TeamRun {
	t.Helper()
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	r, err := o.TeamSubmit(draft.ID, draft.Revision, req.Assignments, "pm", pmID)
	if err != nil {
		t.Fatal(err)
	}
	if r.Status != "scheduling" || r.Intake == nil || r.Intake.PMID != pmID || r.Intake.PMName != "小周" || r.Intake.PMCLI != "claude" || r.Intake.PMHost != "local" {
		t.Fatalf("unexpected PM assignment: %+v", r)
	}
	return r
}

func TestTeamPMAdviceScopeAndConsent(t *testing.T) {
	o, req, pmID, path := newPMTest(t)
	other := req
	other.RoomID, other.Goal = "all", "not this group"
	submitPMTest(t, o, other, pmID)
	other.RoomID, other.Goal = req.RoomID, "another assignment"
	submitPMTest(t, o, other, pmID)
	req.Goal = "check order API"
	r := submitPMTest(t, o, req, pmID)
	if r.Intake.PMPath != path {
		t.Fatal("missing PM destination")
	}
	if _, err := o.TeamPMAdvice(r.ID, r.Revision-1); err == nil {
		t.Fatal("stale approval accepted")
	}
	if _, err := o.SaveConfig(OrchConfig{}); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamPMAdvice(r.ID, r.Revision); !errors.Is(err, errTeamDisabled) {
		t.Fatalf("expected disabled coordinator, got %v", err)
	}
	if _, err := o.SaveConfig(OrchConfig{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	_, release, err := o.core.teams.begin("planning", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	_, err = o.TeamPMAdvice(r.ID, r.Revision)
	release()
	if err == nil {
		t.Fatal("PM bypassed a busy coordinator")
	}
	if _, err := os.Stat(filepath.Join(path, "reviewer.prompt")); !os.IsNotExist(err) {
		t.Fatal("PM was called without a separate valid approval")
	}
	const cli = `#!/bin/sh
set -eu
[ "$*" = "-p --permission-mode plan" ] || exit 4
echo call >> calls
/bin/cat > reviewer.prompt
echo '先确认依赖，再联调。DB_PASSWORD=hide-reply'
`
	if err := os.WriteFile(filepath.Join(path, "claude"), []byte(cli+"echo '"+strings.Repeat("测", 1600)+"'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	updated, err := o.TeamPMAdvice(r.ID, r.Revision)
	if err != nil {
		t.Fatal(err)
	}
	got, err := o.TeamGet(r.ID)
	if err != nil || got.Status != "scheduling" || updated.Revision != got.Revision || got.Intake.AdviceAtMS <= got.Intake.AtMS ||
		!strings.HasPrefix(got.Intake.Advice, "先确认依赖") || strings.Contains(got.Intake.Advice, "hide-reply") || utf8.RuneCountInString(got.Intake.Advice) != 1600 {
		t.Fatalf("advice missing, unbounded or unsafe: %+v %v", got.Intake, err)
	}
	data, err := os.ReadFile(filepath.Join(path, "reviewer.prompt"))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"ROOM_PM_ADVICE", req.Goal, "inspect change", `"otherRequestsForYouInThisRoom":1`, `"dependsOn":[]`, `"workerLoadCounts"`, `"load":2`, `"stepsTotalHere":1`} {
		if !strings.Contains(string(data), want) {
			t.Fatalf("missing %q in PM prompt: %s", want, data)
		}
	}
	for _, hidden := range []string{"hide-me", "private PM duty", "private instruction", "not this group", "another assignment", path, pmID, r.ID, r.RoomID, req.Members[0].AgentID} {
		if strings.Contains(string(data), hidden) {
			t.Fatalf("unauthorized context sent to PM: %q", hidden)
		}
	}
	if _, err := o.TeamPMAdvice(got.ID, got.Revision); err == nil {
		t.Fatal("PM was asked twice for the same request")
	}
	if calls, err := os.ReadFile(filepath.Join(path, "calls")); err != nil || string(calls) != "call\n" {
		t.Fatal("expected one PM call")
	}
	if _, err := os.Stat(filepath.Join(path, "worker.prompt")); !os.IsNotExist(err) {
		t.Fatal("PM advice started the task")
	}
}

func TestTeamPMAdviceTargetAndRoomGuards(t *testing.T) {
	o, req, pmID, path := newPMTest(t)
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	for _, candidate := range []string{"", req.Members[0].AgentID, uuid.NewString()} {
		if _, err := o.TeamSubmit(draft.ID, draft.Revision, req.Assignments, "pm", candidate); err == nil {
			t.Fatalf("invalid PM %q accepted", candidate)
		}
	}
	r := submitPMTest(t, o, req, pmID)
	reject := func(reason string) {
		t.Helper()
		if _, err := o.TeamPMAdvice(r.ID, r.Revision); err == nil {
			t.Fatalf("%s allowed PM advice", reason)
		}
		if _, err := os.Stat(filepath.Join(path, "reviewer.prompt")); !os.IsNotExist(err) {
			t.Fatalf("%s called PM", reason)
		}
	}
	ws, err := o.core.Store.GetWorkspace(req.Members[0].WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	ws.Env["ENDPOINT"] = "changed"
	if _, err := o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	reject("redirected CLI")
	delete(ws.Env, "ENDPOINT")
	if _, err := o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	save := func(groups []RoomGroup) {
		t.Helper()
		d.Groups = groups
		d, err = o.SaveRoomDirectory(d)
		if err != nil {
			t.Fatal(err)
		}
	}
	original := d.Groups[0]
	d.Profiles[1].Nickname = "另一位 PM"
	save(d.Groups)
	reject("different visible PM")
	d.Profiles[1].Nickname = "小周"
	g := original
	g.MemberIDs = []string{req.Members[0].AgentID}
	save([]RoomGroup{g})
	reject("PM no longer in room")
	g.MemberIDs = []string{pmID}
	save([]RoomGroup{g})
	reject("worker no longer in room")
	save(nil)
	save([]RoomGroup{original})
	reject("deleted and recreated room")
}

func TestTeamPMAdviceWorkflowDependencies(t *testing.T) {
	a, b := TeamMember{AgentID: "employee-A"}, TeamMember{AgentID: "employee-B"}
	prompt := pmAdvicePrompt(TeamRun{Tasks: []TeamTask{
		{TeamMember: a, TeamAssignment: TeamAssignment{Instruction: "first"}},
		{TeamMember: b, TeamAssignment: TeamAssignment{Instruction: "review", DependsOn: []int{1}}},
		{TeamMember: a, TeamAssignment: TeamAssignment{Instruction: "last", DependsOn: []int{1, 2}}},
	}}, 0)
	var payload struct {
		Steps []struct {
			Step, Worker int
			DependsOn    []int
		}
	}
	data := prompt[strings.LastIndexByte(prompt, '\n')+1:]
	if json.Unmarshal([]byte(data), &payload) != nil || len(payload.Steps) != 3 ||
		payload.Steps[0].Worker != payload.Steps[2].Worker || payload.Steps[1].Worker == payload.Steps[2].Worker ||
		payload.Steps[2].Step != 3 || !slices.Equal(payload.Steps[2].DependsOn, []int{1, 2}) || strings.Contains(prompt, "employee-") {
		t.Fatalf("unexpected worker numbering, identity or dependencies in %s", prompt)
	}
}

func TestTeamPMAdviceDoesNotReviveCancelledTask(t *testing.T) {
	o, req, pmID, path := newPMTest(t)
	r := submitPMTest(t, o, req, pmID)
	const cli = `#!/bin/sh
set -eu
/bin/cat > started
i=0
while [ "$i" -lt 250 ]; do
  i=$((i+1))
  if [ -f release ]; then echo 'old advice'; exit 0; fi
  /bin/sleep 0.02
done
exit 5
`
	if err := os.WriteFile(filepath.Join(path, "claude"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := o.TeamPMAdvice(r.ID, r.Revision)
		done <- err
	}()
	for deadline := time.Now().Add(3 * time.Second); ; {
		if _, err := os.Stat(filepath.Join(path, "started")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("PM call did not start")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := o.TeamSchedule(r.ID, r.Revision, "cancel", 0); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(path, "release"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err == nil {
		t.Fatal("accepted stale PM advice")
	}
	got, err := o.TeamGet(r.ID)
	if err != nil || got.Status != "cancelled" || got.Intake.Advice != "" {
		t.Fatalf("stale advice overwrote cancellation: %+v %v", got, err)
	}
}
