package store

import (
	"bytes"
	"fmt"
	"testing"
)

func TestRoomAnsweredChatsDoNotEvictWork(t *testing.T) {
	s := newRoomStore(t) // Includes an accepted team from before room support.
	save := func(id, room, status string, chat bool) {
		t.Helper()
		info := TeamInfo{ID: id, RoomID: room, Goal: id, Status: status, Chat: chat}
		if _, err := s.SaveTeamForRoom(info, "encrypted run "+id, 0); err != nil {
			t.Fatal(err)
		}
	}
	save("release", "group", "review", false)
	save("retry", "all", "failed", true)
	save("in-flight", "all", "running", true)
	for i := range 105 {
		save(fmt.Sprint("turn", i), "group", "accepted", true)
	}
	list, err := s.ListTeams()
	if err != nil || len(list) != 4 || list[0].ID != "in-flight" || !list[0].Chat ||
		list[1].ID != "retry" || !list[1].Chat || list[2].ID != "release" || list[2].Chat ||
		list[3].ID != "old" || list[3].Chat {
		t.Fatalf("work and recoverable runs lost: %+v, %v", list, err)
	}
	if ids, err := s.RunningTeamIDs(); err != nil || len(ids) != 1 || ids[0] != "in-flight" {
		t.Fatal(ids, err)
	}
	interrupted := list[0]
	interrupted.Status = "cancelled"
	if _, err := s.SaveTeam(interrupted, "interrupted chat"); err != nil {
		t.Fatal(err)
	}
	list, err = s.ListTeams()
	if err != nil || len(list) != 4 || list[0].Status != "cancelled" || !list[0].Chat {
		t.Fatalf("interrupted chat vanished: %+v, %v", list, err)
	}
	previews, err := s.RoomPreviews([]string{"group"})
	if err != nil || len(previews) != 1 || previews[0].Status != "review" || previews[0].Text != "turn104" {
		t.Fatalf("expected latest chat alongside pending work: %+v, %v", previews, err)
	}
	turn, payload, err := s.GetTeam("turn0")
	if err != nil || !turn.Chat || payload != "encrypted run turn0" {
		t.Fatalf("historical chat lost: %+v, %v", turn, err)
	}
	if ok, err := s.HasRoomRun("group", turn.ID); err != nil || !ok {
		t.Fatalf("historical chat unavailable for replies: %v", err)
	}
	// The status lookup must be local to each room, even under heavy load
	// from other rooms with more recent work awaiting review.
	save("pending", "all", "running", false)
	for i := range 105 {
		save(fmt.Sprint("other", i), "all", "draft", false)
	}
	if ids, err := s.RunningTeamIDs(); err != nil || len(ids) != 1 || ids[0] != "pending" {
		t.Fatal("recovery missed a run outside the visible list", ids, err)
	}
	if previews, err := s.RoomPreviews([]string{"group"}); err != nil || len(previews) != 1 || previews[0].Status != "review" {
		t.Fatalf("unrelated work displaced room status: %+v, %v", previews, err)
	}
}

func TestRoomPreviewsFollowingMessagesAndReplies(t *testing.T) {
	s := newRoomStore(t)
	if _, err := s.PostRoomMessage(0, "all", "general"); err != nil {
		t.Fatal(err)
	}
	get := func() RoomPreview {
		t.Helper()
		items, err := s.RoomPreviews([]string{"group", "empty"})
		if err != nil || len(items) != 1 || items[0].RoomID != "group" {
			t.Fatalf("previews=%+v err=%v", items, err)
		}
		return items[0]
	}
	run, err := s.SaveTeamForRoom(TeamInfo{ID: "job", Status: "running", Goal: "question", RoomID: "group"}, "private plan", 0)
	if err != nil {
		t.Fatal(err)
	}
	if item := get(); item.Text != "question" || item.Status != "running" || item.AgentID != "" {
		t.Fatalf("pending %+v", item)
	}
	note, err := s.PostRoomMessage(0, "group", "one more thing")
	if err != nil {
		t.Fatal(err)
	}
	if item := get(); item.Text != note.Text || item.At != note.CreatedAt {
		t.Fatalf("newer note %+v", item)
	}
	run.RoomReply = &RoomReply{AgentID: "member", Name: "member name", At: note.CreatedAt + 10, Text: "private answer"}
	run.Status = "review"
	run, err = s.SaveTeam(run, "private content")
	if err != nil {
		t.Fatal(err)
	}
	if item := get(); item.Status != "review" || item.Text != "private answer" || item.AgentID != "member" {
		t.Fatalf("reply %+v", item)
	}
	var body []byte
	if err := s.db.QueryRow("SELECT room_reply FROM team_runs WHERE id='job'").Scan(&body); err != nil || len(body) == 0 || bytes.Contains(body, []byte("private")) || bytes.Contains(body, []byte("member")) {
		t.Fatalf("unencrypted reply %v", err)
	}
	if _, err = s.db.Exec("UPDATE room_messages SET created_at=? WHERE id=?", note.CreatedAt+20, note.ID); err != nil {
		t.Fatal(err)
	}
	if item := get(); item.Text != note.Text || item.AgentID != "" || item.Status != "review" {
		t.Fatalf("later note %+v", item)
	}
	if err := s.SaveRoomDirectory(0, "updated", []string{"group"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PostRoomMessage(1, "group", "recreated"); err != nil {
		t.Fatal(err)
	}
	if item := get(); item.Text != "recreated" || item.AgentID != "" || item.Status != "" {
		t.Fatalf("recreated room exposed archived run %+v", item)
	}
}
