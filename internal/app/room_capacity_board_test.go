package app

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func boardTask(id, status string, deps ...int) TeamTask {
	return TeamTask{TeamMember: TeamMember{AgentID: id}, Status: status, Result: "private-status", Error: "private-diagnostic", TeamAssignment: TeamAssignment{DependsOn: deps}}
}

func boardOrder(t *testing.T, o *OrchService, d RoomDirectory, room, status, goal string, i *TeamIntake, tasks ...TeamTask) teamRecord {
	t.Helper()
	r := teamRecord{TeamRun: TeamRun{TeamInfo: store.TeamInfo{ID: uuid.NewString(), RoomID: room, Status: status, Goal: goal}, Tasks: tasks, Intake: i}, directoryRevision: d.Revision}
	if err := o.saveTeam(&r); err != nil {
		t.Fatal(err)
	}
	return r
}

func workboardRow(t *testing.T, rows []WorkboardRow, id string) WorkboardRow {
	t.Helper()
	for _, row := range rows {
		if row.AgentID == id {
			return row
		}
	}
	t.Fatalf("missing row %s", id)
	return WorkboardRow{}
}

func workItem(t *testing.T, row WorkboardRow, runID, state, reason string) WorkboardItem {
	t.Helper()
	i := slices.IndexFunc(row.Items, func(item WorkboardItem) bool { return item.RunID == runID })
	if i < 0 {
		t.Fatalf("missing item %s for %s", runID, row.AgentID)
	}
	item := row.Items[i]
	if item.State != state || item.Reason != reason || item.UpdatedAt <= 0 {
		t.Fatalf("want %s/%s, got %+v", state, reason, item)
	}
	return item
}

func TestRoomWorkboardPerEmployee(t *testing.T) {
	o, d, a, b, _ := newPluginTest(t)
	d.Profiles = []RoomProfile{{AgentID: a, Nickname: "Alice"}}
	d, err := o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	here, other := d.Groups[0].ID, d.Groups[1].ID
	now := time.Now().UnixMilli()
	// Two roles on one order, as both assignee and scheduler.
	pm := boardOrder(t, o, d, here, "scheduling", "pairing", &TeamIntake{PMID: b}, boardTask(b, "pending"), boardTask(b, "pending", 1))
	overdue := boardOrder(t, o, d, here, "scheduled", "planned", &TeamIntake{DueAtMS: now - 60000}, boardTask(a, "pending"))
	blocked := boardOrder(t, o, d, here, "todo", "new approval", &TeamIntake{Problem: "disabled"}, boardTask(a, "pending"))
	queued := boardOrder(t, o, d, here, "queued", "api-key=should-hide", &TeamIntake{}, boardTask(a, "pending"))
	partial := boardOrder(t, o, d, here, "running", "implementation", nil, boardTask(a, "done"), boardTask(a, "running", 1), boardTask(b, "pending", 2))
	stalled := boardOrder(t, o, d, here, "failed", "investigate", nil, boardTask(a, "failed"), boardTask(b, "blocked", 1))
	independent := boardOrder(t, o, d, here, "failed", "parallel", nil, boardTask(a, "done"), boardTask(b, "failed"))
	boardOrder(t, o, d, here, "accepted", "closed", nil, boardTask(a, "done"))
	hidden := boardOrder(t, o, d, other, "scheduled", "private-goal", &TeamIntake{DueAtMS: now + 42000}, boardTask(a, "pending"))
	boardOrder(t, o, d, other, "scheduling", "private-second", &TeamIntake{PMID: b}, boardTask(a, "pending"))
	rows, err := o.RoomWorkboard(here)
	if err != nil {
		t.Fatal(err)
	}
	ad, bd := workboardRow(t, rows, a), workboardRow(t, rows, b)
	if ad.Name != "Alice" || ad.Blocked != 3 || ad.RoomBlocked != 2 || ad.Overdue != 1 || ad.Load != 6 || ad.Scheduled != 2 || ad.Active != 1 || ad.RoomDone != 1 || len(ad.Items) != 6 {
		t.Fatalf("unexpected developer projection %+v", ad)
	}
	if bd.Load != 3 || bd.ForPM != 2 || bd.Assigned != 1 || bd.Waiting != 1 || bd.Blocked != 2 || bd.RoomOpen != 4 || len(bd.Items) != 4 {
		t.Fatalf("unexpected PM projection %+v", bd)
	}
	if item := workItem(t, ad, partial.ID, "active", "running"); item.Done != 1 || item.Total != 2 || item.Goal != "implementation" || item.UpdatedAt != partial.UpdatedAt {
		t.Fatalf("partial %+v", item)
	}
	if item := workItem(t, ad, overdue.ID, "blocked", "overdue"); item.DueAtMS != now-60000 {
		t.Fatal("lost due date")
	}
	if item := workItem(t, bd, pm.ID, "waiting", "scheduling"); !item.ForPM || item.Total != 2 {
		t.Fatalf("missing PM assignment %+v", item)
	}
	workItem(t, ad, queued.ID, "waiting", "queued")
	workItem(t, ad, blocked.ID, "blocked", "schedule_failed")
	workItem(t, ad, stalled.ID, "blocked", "failed")
	workItem(t, bd, stalled.ID, "blocked", "upstream_failed")
	workItem(t, ad, independent.ID, "done", "finished")
	workItem(t, bd, partial.ID, "waiting", "dependency")
	raw, _ := json.Marshal(rows)
	for _, secret := range []string{other, hidden.ID, "private-", "closed", "should-hide"} {
		if strings.Contains(string(raw), secret) {
			t.Fatalf("unexpected board disclosure %q: %s", secret, raw)
		}
	}
	prompt := pmAdvicePrompt(pm.TeamRun, 0, rows...)
	for _, secret := range []string{"implementation", "investigate", pm.ID, a, b, "Alice", "private-", here, other} {
		if strings.Contains(prompt, secret) {
			t.Fatalf("unexpected PM disclosure %q", secret)
		}
	}
	if !strings.Contains(prompt, `"load":2`) || !strings.Contains(prompt, `"upstreamBlockedHere":1`) || !strings.Contains(prompt, `"otherWaiting":0`) {
		t.Fatalf("incorrect PM load %s", prompt)
	}
	if counts := ad.pmLoad(partial.ID); counts["load"] != 5 || counts["active"] != 0 || counts["blockedHere"] != 3 || counts["overdueHere"] != 1 || counts["stepsDoneHere"] != 1 {
		t.Fatalf("did not exclude request %v", counts)
	}
}

func TestRoomWorkboardHandoffsAndPMOnly(t *testing.T) {
	o, d, a, b, _ := newPluginTest(t)
	here := d.Groups[0].ID
	pm := boardOrder(t, o, d, here, "scheduling", "handoff", &TeamIntake{PMID: b}, boardTask(a, "pending"))
	second := boardTask(b, "running", 1)
	second.ActiveStep = 1
	r := boardOrder(t, o, d, here, "running", "review", nil, boardTask(a, "done"), second)
	rows, err := o.RoomWorkboard(here)
	if err != nil {
		t.Fatal(err)
	}
	dev, pmRow := workboardRow(t, rows, a), workboardRow(t, rows, b)
	if pmRow.ForPM != 1 || pmRow.RoomOpen != 1 || pmRow.Assigned != 0 || pmRow.Waiting != 1 || dev.Active != 1 || dev.Load != 2 {
		t.Fatalf("incorrect handoff counts %+v", rows)
	}
	if item := workItem(t, pmRow, pm.ID, "waiting", "scheduling"); item.Total != 0 || !item.ForPM {
		t.Fatal(item)
	}
	workItem(t, dev, r.ID, "active", "handoff")
	workItem(t, pmRow, r.ID, "waiting", "handoff")
	r.Tasks[1].ActiveStep = 0
	r.Workflow = &WorkflowSpec{Steps: []WorkflowStage{{}, {Gate: true}}}
	if err := o.saveTeam(&r); err != nil {
		t.Fatal(err)
	}
	rows, err = o.RoomWorkboard(here)
	if err != nil {
		t.Fatal(err)
	}
	workItem(t, workboardRow(t, rows, b), r.ID, "active", "review")
	workItem(t, workboardRow(t, rows, a), r.ID, "done", "finished")
}

func TestRoomWorkboardCloudReviewAndCI(t *testing.T) {
	h := newDeliveryFixture(t)
	h.rejectRounds = 1
	h.remote.ci = "failed"
	r := h.start("failed")
	rows, err := h.o.RoomWorkboard(h.room)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 3 {
		t.Fatalf("expected two linked employees and one standalone account, got %d", len(rows))
	}
	for i, task := range r.Tasks {
		row := workboardRow(t, rows, task.AgentID)
		if row.Blocked != 1 || row.RoomBlocked != 1 || row.Load != 0 || row.pmLoad("")["ciBlockedHere"] != 1 {
			t.Fatalf("CI projection %+v", row)
		}
		item := workItem(t, row, r.ID, "blocked", "ci_failed")
		if item.Phase != "ci" || item.CI != "failed" || item.Round != 2 || item.Done != 1 || item.Total != 1 {
			t.Fatal(item)
		}
		if i == 2 && (row.Name != "Ops" || row.Provider != "openai") {
			t.Fatal("missing standalone account")
		}
	}
	h.assertPublic(rows)
	h.remote.ci = "success"
	h.action(r, "recheck", "", "accepted")
	rows, err = h.o.RoomWorkboard(h.room)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		if row.RoomDone != 1 || row.Blocked != 0 || row.Load != 0 || len(row.Items) != 0 {
			t.Fatal("stale CI blocker")
		}
	}
}

func TestRoomWorkboardDeliveryChanges(t *testing.T) {
	h := newDeliveryFixture(t)
	h.rejectRounds = 1
	h.input.MaxRepairs = 0
	r := h.start("failed")
	rows, err := h.o.RoomWorkboard(h.room)
	if err != nil {
		t.Fatal(err)
	}
	workItem(t, workboardRow(t, rows, r.Tasks[0].AgentID), r.ID, "blocked", "changes")
}
