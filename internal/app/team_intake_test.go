//go:build !windows

package app

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func submitIntake(t *testing.T, o *OrchService, req TeamRequest, route string) TeamRun {
	t.Helper()
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	r, err := o.TeamSubmit(draft.ID, draft.Revision, req.Assignments, route, "")
	if err != nil || r.Intake == nil || r.Intake.AtMS == 0 || r.Intake.Route != route {
		t.Fatalf("missing receipt: %+v %v", r, err)
	}
	return r
}

func waitIntake(t *testing.T, o *OrchService, id, status string) TeamRun {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); ; {
		r, err := o.TeamGet(id)
		if err != nil {
			t.Fatal(err)
		}
		if r.Status == status {
			return r
		}
		if time.Now().After(end) {
			t.Fatalf("wanted %s: %+v", status, r)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// One employee, two user-created rooms, a real SQLite database and scheduler.
// The executable double checks the contents and order of the actual calls.
func TestTeamIntakeSharedEmployee(t *testing.T) {
	o, req, _, path := newPMTest(t)
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	second := uuid.NewString()
	d.Groups = append(d.Groups, RoomGroup{ID: second, Name: "Other", MemberIDs: []string{req.Members[0].AgentID}})
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	req.DirectoryRevision = d.Revision
	const script = `#!/bin/sh
set -eu
data=$(/bin/cat)
case "$data" in
 *alpha-marker*)
    echo alpha >> calls
    while [ ! -e proceed ]; do /bin/sleep 0.02; done
    echo alpha-report ;;
 *beta-marker*)
    case "$data" in *alpha*) exit 10;; esac
    echo beta >> calls
    echo beta-report ;;
 *gamma-marker*)
    echo gamma >> calls
    echo gamma-report ;;
 *) exit 9 ;;
esac
`
	if err := os.WriteFile(filepath.Join(path, "codex"), []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	req.Goal = "alpha-marker"
	a := submitIntake(t, o, req, "queue")
	waitIntake(t, o, a.ID, "running")
	req.RoomID, req.Goal = second, "beta-marker"
	b := submitIntake(t, o, req, "queue")
	req.Goal = "gamma-marker"
	g := submitIntake(t, o, req, "todo")
	if b.Status != "queued" || !b.Intake.Waited || g.Status != "todo" {
		t.Fatal("wrong queue status")
	}
	if _, err := o.TeamStart(b.ID, b.Revision, req.Assignments); err == nil {
		t.Fatal("double approval")
	}
	if _, err := o.TeamSchedule(g.ID, g.Revision-1, "queue", 0); err == nil {
		t.Fatal("stale approval")
	}
	if rows, err := o.TeamWorkload(req.Members[0].AgentID); err != nil || len(rows) != 1 || rows[0].RoomID != second || rows[0].Assigned != 2 || rows[0].ForPM != 0 {
		t.Fatalf("employee summary: %+v %v", rows, err)
	}
	if inbox, err := o.TeamInbox(second); err != nil || len(inbox) != 2 || inbox[0].ID != b.ID || inbox[1].ID != g.ID {
		t.Fatalf("room inbox: %+v, %v", inbox, err)
	}
	if inbox, err := o.TeamInbox(a.RoomID); err != nil || len(inbox) != 0 {
		t.Fatal("cross-room inbox")
	}
	if inbox, err := o.TeamInbox(""); err == nil || len(inbox) > 0 {
		t.Fatal("unscoped inbox")
	}
	if err := os.WriteFile(filepath.Join(path, "proceed"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	waitIntake(t, o, a.ID, "review")
	done := waitIntake(t, o, b.ID, "review")
	if done.Tasks[0].Result != "beta-report" {
		t.Fatal("wrong results")
	}
	if got, err := os.ReadFile(filepath.Join(path, "calls")); err != nil || string(got) != "alpha\nbeta\n" {
		t.Fatalf("queue order or unapproved work: %q %v", got, err)
	}
	if _, err := o.TeamSchedule(g.ID, g.Revision, "queue", 0); err != nil {
		t.Fatal(err)
	}
	waitIntake(t, o, g.ID, "review")
	if got, err := os.ReadFile(filepath.Join(path, "calls")); err != nil || string(got) != "alpha\nbeta\ngamma\n" {
		t.Fatalf("wrong calls %q %v", got, err)
	}
	messages, err := o.RoomMessages(second, 0)
	if err != nil || len(messages) != 2 || messages[0].RunID != b.ID || messages[1].RunID != g.ID {
		t.Fatal("duplicate or misrouted message")
	}
}

func TestTeamIntakeClockAndWithdrawal(t *testing.T) {
	o, req, _, path := newPMTest(t)
	r := submitIntake(t, o, req, "todo")
	for _, ms := range []int64{-1, 0, time.Now().Add(-time.Minute).UnixMilli(), time.Now().Add(400 * 24 * time.Hour).UnixMilli()} {
		if _, err := o.TeamSchedule(r.ID, r.Revision, "schedule", ms); err == nil {
			t.Fatal("invalid time")
		}
	}
	due := time.Now().Add(time.Hour).UnixMilli()
	r, err := o.TeamSchedule(r.ID, r.Revision, "schedule", due)
	if err != nil || r.Status != "scheduled" || r.Intake.DueAtMS != due {
		t.Fatalf("schedule: %+v %v", r, err)
	}
	withdrawn := submitIntake(t, o, req, "todo")
	stopped, err := o.TeamSchedule(withdrawn.ID, withdrawn.Revision, "cancel", 0)
	if err != nil || stopped.Intake.CancelledAtMS <= 0 || stopped.Status != "cancelled" {
		t.Fatal("withdrawal", err)
	}
	if _, err = o.TeamRetry(stopped.ID, stopped.Revision, 1, ""); err == nil {
		t.Fatal("withdrawal bypassed")
	}
	if _, err = o.TeamSchedule(stopped.ID, stopped.Revision, "queue", 0); err == nil {
		t.Fatal("withdrawal bypassed by rescheduling")
	}
	if _, err = os.Stat(filepath.Join(path, "worker.prompt")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("premature execution")
	}
	due = time.Now().Add(350 * time.Millisecond).UnixMilli()
	changed, err := o.TeamSchedule(r.ID, r.Revision, "schedule", due)
	if err != nil || changed.Intake.DueAtMS != due {
		t.Fatal("reschedule", err)
	}
	done := waitIntake(t, o, r.ID, "review")
	if done.Tasks[0].EndedAtMS < due || done.Tasks[0].Attempt != 1 {
		t.Fatal("ran before scheduled time or more than once")
	}
}

func TestTeamIntakeDisableAndRestore(t *testing.T) {
	o, req, _, path := newPMTest(t)
	r := submitIntake(t, o, req, "todo")
	later := time.Now().Add(2 * time.Hour).UnixMilli()
	r, err := o.TeamSchedule(r.ID, r.Revision, "schedule", later)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = o.SaveConfig(OrchConfig{}); err != nil {
		t.Fatal(err)
	}
	held := waitIntake(t, o, r.ID, "todo")
	if held.Intake.Problem != "disabled" {
		t.Fatal("unexplained hold")
	}
	if _, err = o.TeamSchedule(r.ID, held.Revision, "queue", 0); !errors.Is(err, errTeamDisabled) {
		t.Fatal("disabled approval", err)
	}
	if _, err = o.SaveConfig(OrchConfig{Enabled: true}); err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamSchedule(r.ID, held.Revision, "schedule", later); err != nil {
		t.Fatal(err)
	}
	unapproved := submitIntake(t, o, req, "todo")
	o.core.Shutdown()
	core, err := NewCore()
	if err != nil {
		t.Fatal(err)
	}
	defer core.Shutdown()
	fresh := NewOrchService(core)
	recovered := waitIntake(t, fresh, r.ID, "todo")
	if recovered.Intake.Problem != "restart" {
		t.Fatal("restored work not held")
	}
	if unchanged, err := fresh.TeamGet(unapproved.ID); err != nil || unchanged.Revision != unapproved.Revision {
		t.Fatal("unapproved todo changed")
	}
	if _, err = os.Stat(filepath.Join(path, "worker.prompt")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("replayed on restart")
	}
	if _, err = fresh.TeamSchedule(r.ID, recovered.Revision, "queue", 0); err != nil {
		t.Fatal(err)
	}
	done := waitIntake(t, fresh, r.ID, "review")
	if done.Intake.Problem != "" || done.Intake.DueAtMS != 0 {
		t.Fatal("stale schedule")
	}
}

func TestTeamIntakeRechecksDestination(t *testing.T) {
	o, req, _, path := newPMTest(t)
	_, release, err := o.core.teams.begin("planning", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if release != nil {
			release()
		}
	}()
	r := submitIntake(t, o, req, "queue")
	ws, err := o.core.Store.GetWorkspace(req.Members[0].WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	ws.Env["SUBJECT"] = "changed"
	if _, err = o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	release()
	release = nil
	held := waitIntake(t, o, r.ID, "todo")
	if held.Intake.Problem != "changed" {
		t.Fatal("stale target")
	}
	if _, err = o.TeamSchedule(r.ID, held.Revision, "queue", 0); err == nil || !strings.Contains(err.Error(), "target changed") {
		t.Fatal("bypassed changed destination")
	}
	if _, err = os.Stat(filepath.Join(path, "worker.prompt")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("changed destination executed")
	}
}
