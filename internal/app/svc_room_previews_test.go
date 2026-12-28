package app

import (
	"strings"
	"testing"
	"unicode/utf8"

	"agentmux/internal/store"
)

func TestRoomPreviewUsesLastPublicReply(t *testing.T) {
	o, _, _ := newRoomFixture(t)
	r := teamRecord{TeamRun: TeamRun{
		TeamInfo: store.TeamInfo{ID: "one", RoomID: "all", Goal: "question", Status: "running"},
		Tasks: []TeamTask{
			{TeamMember: TeamMember{AgentID: "first"}, AgentName: "One"},
			{TeamMember: TeamMember{AgentID: "second"}, AgentName: "Two"},
		},
	}}
	if err := o.saveTeam(&r); err != nil {
		t.Fatal(err)
	}
	r.Status = "accepted"
	r.Tasks[0].Result = "  回复\n" + strings.Repeat("界", 150)
	r.Tasks[0].EndedAtMS = r.UpdatedAt + 25
	r.Tasks[1].Result = "earlier"
	r.Tasks[1].EndedAtMS = r.UpdatedAt + 10
	if err := o.saveTeam(&r); err != nil {
		t.Fatal(err)
	}
	result, err := o.RoomPreviews()
	if err != nil || len(result) != 1 {
		t.Fatalf("previews=%+v err=%v", result, err)
	}
	got := result[0]
	if got.AgentID != "first" || got.Name != "One" || got.Status != "" || utf8.RuneCountInString(got.Text) != 100 || !strings.HasPrefix(got.Text, "回复 界") || !strings.HasSuffix(got.Text, "…") {
		t.Fatalf("latest reply %+v", got)
	}
}
