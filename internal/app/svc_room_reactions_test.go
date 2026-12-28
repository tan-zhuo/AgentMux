package app

import (
	"fmt"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func TestRoomStickerAllowlistAndIsolation(t *testing.T) {
	o, _, _ := newRoomFixture(t)
	for _, bad := range []string{"", "bun-1", "bun-00", "fox-17", "fox-010", "BUN-06", "fox-03\n", "@everyone", "bun-02 @leader", "../fox-04", "custom-abc", "custom-" + uuid.NewString()} {
		if _, err := o.RoomSticker("all", bad); err == nil {
			t.Fatalf("invalid sticker accepted: %q", bad)
		}
	}
	if _, err := o.RoomSticker(uuid.NewString(), "bun-01"); err == nil {
		t.Fatal("posted a sticker in a nonexistent room")
	}
	if messages, err := o.RoomMessages("all", 0); err != nil || len(messages) != 0 {
		t.Fatalf("invalid sticker left a post: %+v, %v", messages, err)
	}
	for _, pack := range []string{"fox", "bun"} {
		for i := 1; i <= 16; i++ {
			id := fmt.Sprintf("%s-%02d", pack, i)
			post, err := o.RoomSticker("all", id)
			if err != nil || post.Sticker != id || post.Text != "[Sticker] "+id || post.RunID != "" || len(post.Reactions) > 0 {
				t.Fatalf("invalid sticker message: %+v, %v", post, err)
			}
		}
	}
	if preview, err := o.RoomPreviews(); err != nil || len(preview) != 1 || preview[0].Sticker != "bun-16" || preview[0].Text != "[Sticker] bun-16" {
		t.Fatalf("sticker preview: %+v, %v", preview, err)
	}
	note, err := o.RoomPost("all", "[Sticker] bun-16")
	if err != nil || note.Sticker != "" {
		t.Fatalf("ordinary text became a sticker: %+v, %v", note, err)
	}
	if preview, err := o.RoomPreviews(); err != nil || len(preview) != 1 || preview[0].Sticker != "" {
		t.Fatalf("text preview became a sticker: %+v, %v", preview, err)
	}
	if runs, err := o.TeamRuns(); err != nil || len(runs) != 0 || o.Config().Enabled {
		t.Fatalf("posting stickers triggered orchestration: %+v, %v", runs, err)
	}
}

func TestRoomReactTargetsAndAttempts(t *testing.T) {
	o, a, b := newRoomFixture(t)
	g := RoomGroup{ID: uuid.NewString(), Name: "Design", MemberIDs: []string{a, b}}
	dir, err := o.SaveRoomDirectory(RoomDirectory{Groups: []RoomGroup{g}})
	if err != nil {
		t.Fatal(err)
	}
	record := teamRecord{directoryRevision: dir.Revision, TeamRun: TeamRun{
		TeamInfo: store.TeamInfo{ID: uuid.NewString(), RoomID: g.ID, Goal: "work", Status: "running"},
		Tasks: []TeamTask{
			{TeamMember: TeamMember{AgentID: a}, Attempt: 2, Status: "done", Result: "answer", EndedAtMS: 10,
				Previous: []TeamAttempt{{Attempt: 1, EndedAtMS: 9, Error: "failed"}}},
			{TeamMember: TeamMember{AgentID: b}, Attempt: 1, Status: "running"},
		},
	}}
	if err := o.saveTeam(&record); err != nil {
		t.Fatal(err)
	}
	messages, err := o.RoomMessages(g.ID, 0)
	if err != nil || len(messages) != 1 {
		t.Fatalf("missing run: %+v, %v", messages, err)
	}
	id := messages[0].ID
	note, err := o.RoomPost(g.ID, "private")
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []struct {
		room    string
		id      int64
		agent   string
		attempt int
		emoji   string
	}{
		{"all", id, a, 1, "👍"}, {"all", id, "", 0, "👍"}, {g.ID, note.ID, a, 1, "👍"},
		{g.ID, id, "", 1, "👍"}, {g.ID, id, a, 0, "👍"}, {g.ID, id, a, -1, "👍"},
		{g.ID, id, a, 3, "👍"}, {g.ID, id, b, 1, "👍"}, {g.ID, id, uuid.NewString(), 1, "👍"},
		{g.ID, id, a, 1, "❤"}, {g.ID, id, "", 0, "👍 "}, {g.ID, id, "", 0, "👍@a"},
	} {
		if _, err := o.RoomReact(bad.room, bad.id, bad.agent, bad.attempt, bad.emoji, true); err == nil {
			t.Fatalf("accepted forged reaction: %+v", bad)
		}
	}
	for i, target := range []store.RoomReaction{
		{Emoji: "👍"}, {AgentID: a, Attempt: 1, Emoji: "👍"}, {AgentID: a, Attempt: 2, Emoji: "👍"},
	} {
		for range 2 {
			m, err := o.RoomReact(g.ID, id, target.AgentID, target.Attempt, target.Emoji, true)
			if err != nil || len(m.Reactions) != i+1 || m.Reactions[i] != target || m.ReactionRevision != i+1 {
				t.Fatalf("non-idempotent or incorrect reaction: %+v, %v", m, err)
			}
		}
	}
	m, err := o.RoomReact(g.ID, id, a, 1, "👍", false)
	if err != nil || m.ReactionRevision != 4 || len(m.Reactions) != 2 || m.Reactions[0].AgentID != "" || m.Reactions[1].Attempt != 2 {
		t.Fatalf("removed wrong reaction: %+v, %v", m, err)
	}
	if run, err := o.TeamGet(record.ID); err != nil || run.Revision != record.Revision || o.Config().Enabled {
		t.Fatalf("reaction changed a run or started orchestration: %+v, %v", run, err)
	}
}
