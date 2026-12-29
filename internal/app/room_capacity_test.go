package app

import (
	"encoding/json"
	"strings"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func TestRoomCapacityAcrossRooms(t *testing.T) {
	o, a, b := newRoomFixture(t)
	local, other := uuid.NewString(), uuid.NewString()
	d, err := o.SaveRoomDirectory(RoomDirectory{Groups: []RoomGroup{
		{ID: local, Name: "Development", MemberIDs: []string{a}},
		{ID: other, Name: "private-group", MemberIDs: []string{a, b}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	save := func(room, status, pm string, chat bool, tasks ...TeamTask) {
		t.Helper()
		r := teamRecord{TeamRun: TeamRun{Tasks: tasks, TeamInfo: store.TeamInfo{
			ID: uuid.NewString(), RoomID: room, Status: status, Chat: chat, Goal: "private-goal",
		}}, directoryRevision: d.Revision}
		switch status {
		case "queued", "scheduled", "scheduling", "todo":
			r.Intake = &TeamIntake{PMID: pm}
		}
		if err := persistTeam(o.core.Store, &r); err != nil {
			t.Fatal(err)
		}
	}
	worker := TeamTask{TeamMember: TeamMember{AgentID: a}, Status: "pending"}
	peer := TeamTask{TeamMember: TeamMember{AgentID: b}, Status: "pending"}
	for range 101 {
		save(local, "accepted", "", false, worker, worker)
	}
	for _, status := range []string{"review", "failed", "todo", "draft", "cancelled"} {
		save(local, status, "", false, worker, worker)
	}
	save(local, "accepted", "", true, worker)
	save(local, "running", "", true, worker)
	save(other, "accepted", "", false, worker)
	save(other, "review", "", false, worker)
	save(other, "scheduled", "", false, worker, worker)
	save(other, "queued", "", false, worker)
	save(other, "scheduling", a, false, peer)
	// A direct handoff call temporarily makes the previous employee active.
	peer.Status, peer.ActiveStep = "running", 1
	save(other, "running", "", false, worker, peer)
	save("", "running", "", false, worker)
	rows, err := o.RoomCapacity(local)
	want := RoomCapacityRow{AgentID: a, Active: 1, Assigned: 3, Scheduled: 1, ForPM: 1, RoomDone: 101, RoomOpen: 3, RoomBlocked: 1, RoomReview: 1}
	if err != nil || len(rows) != 1 || rows[0] != want {
		t.Fatalf("unexpected capacity: %+v %v", rows, err)
	}
	raw, _ := json.Marshal(rows)
	for _, secret := range []string{local, other, b, "private-"} {
		if strings.Contains(string(raw), secret) {
			t.Fatalf("exposed unrelated data: %s", raw)
		}
	}
	if _, err := o.RoomCapacity(uuid.NewString()); err == nil {
		t.Fatal("accepted nonexistent room")
	}
	d.Groups = d.Groups[:1]
	if _, err := o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	rows, err = o.RoomCapacity(local)
	if err != nil || len(rows) != 1 || rows[0].Assigned != 1 || rows[0].ForPM != 0 {
		t.Fatalf("included unlinked assignment: %+v %v", rows, err)
	}
	if _, err := o.RoomSetArchived(a, true); err != nil {
		t.Fatal(err)
	}
	if rows, err := o.RoomCapacity("all"); err != nil || len(rows) != 1 || rows[0].AgentID != b {
		t.Fatalf("retired employee in projection: %+v %v", rows, err)
	}
}
