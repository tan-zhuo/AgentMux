package app

import (
	"errors"
	"regexp"
	"strings"

	"agentmux/internal/store"
)

var bundledRoomSticker = regexp.MustCompile(`^(fox|bun)-(0[1-9]|1[0-6])$`)

// Stickers are standalone room posts. No composer text, mentions, quoted
// thread, team approval or agent execution is involved.
func (o *OrchService) RoomSticker(roomID, stickerID string) (store.RoomMessage, error) {
	custom, ok := strings.CutPrefix(stickerID, "custom-")
	if !bundledRoomSticker.MatchString(stickerID) && !(ok && roomUUID(custom)) {
		return store.RoomMessage{}, errors.New("unknown room sticker")
	}
	revision, err := o.roomRevision(roomID)
	if err != nil {
		return store.RoomMessage{}, err
	}
	m, err := o.core.Store.PostRoomSticker(revision, roomID, stickerID)
	if err == nil {
		o.core.Emit("rooms:changed", roomID)
	}
	return m, err
}

// RoomMessage refreshes a single older message already paged into a client.
func (o *OrchService) RoomMessage(roomID string, messageID int64) (store.RoomMessage, error) {
	if messageID <= 0 {
		return store.RoomMessage{}, errors.New("invalid room message ID")
	}
	if roomID != "all" {
		if _, err := o.roomRevision(roomID); err != nil {
			return store.RoomMessage{}, err
		}
	}
	return o.core.Store.RoomMessage(roomID, messageID)
}

// An earlier attempt remains a separate reply after retry. Legacy attempts
// without an identity, running workers and skipped dependencies have no target.
func (run TeamRun) hasRoomReply(agentID string, attempt, stage int) bool {
	for _, task := range run.Tasks {
		if task.AgentID != agentID || task.Stage != stage {
			continue
		}
		if task.Attempt == attempt && (task.EndedAtMS > 0 || task.EndedAt > 0) {
			switch task.Status {
			case "done", "failed", "cancelled":
				return true
			}
		}
		for _, old := range task.Previous {
			if old.Attempt == attempt && old.EndedAtMS > 0 {
				return true
			}
		}
	}
	return false
}

func (o *OrchService) RoomReact(roomID string, messageID int64, agentID string, attempt int, emoji string, selected bool) (store.RoomMessage, error) {
	return o.reactToRoom(roomID, messageID, agentID, attempt, 0, emoji, selected)
}

// The same employee may both design and later execute the tests. Stage is
// part of the immutable address of each reply, independently of its attempt.
func (o *OrchService) RoomStepReact(roomID string, messageID int64, agentID string, attempt, stage int, emoji string, selected bool) (store.RoomMessage, error) {
	if stage < 1 || stage > 12 || agentID == "" {
		return store.RoomMessage{}, errors.New("invalid workflow step")
	}
	return o.reactToRoom(roomID, messageID, agentID, attempt, stage, emoji, selected)
}

func (o *OrchService) reactToRoom(roomID string, messageID int64, agentID string, attempt, stage int, emoji string, selected bool) (store.RoomMessage, error) {
	switch emoji {
	case "👍", "❤️", "😂", "🎉", "🙏", "👀", "✅", "🚀", "🤝", "💡":
	default:
		return store.RoomMessage{}, errors.New("unknown room reaction")
	}
	if messageID <= 0 || attempt < 0 || (agentID == "") != (attempt == 0) {
		return store.RoomMessage{}, errors.New("invalid room reaction target")
	}
	var reply *store.TeamInfo
	if agentID != "" {
		post, err := o.RoomMessage(roomID, messageID)
		if err != nil {
			return store.RoomMessage{}, err
		}
		if post.RunID == "" || post.RunRevision == 0 {
			return store.RoomMessage{}, errors.New("message has no agent reply")
		}
		run, err := o.TeamGet(post.RunID)
		if err != nil {
			return store.RoomMessage{}, err
		}
		if run.RoomID != roomID || !run.hasRoomReply(agentID, attempt, stage) {
			return store.RoomMessage{}, errors.New("agent reply not found in this room message")
		}
		reply = &run.TeamInfo
	} else if roomID != "all" {
		if _, err := o.roomRevision(roomID); err != nil {
			return store.RoomMessage{}, err
		}
	}
	r := store.RoomReaction{AgentID: agentID, Attempt: attempt, Stage: stage, Emoji: emoji}
	m, changed, err := o.core.Store.SetRoomReaction(roomID, messageID, r, selected, reply)
	if err == nil && changed {
		o.core.Emit("rooms:changed", roomID)
		o.core.Emit("rooms:reaction", map[string]any{"roomId": roomID, "messageId": messageID})
	}
	return m, err
}
