package store

import (
	"encoding/json"
	"errors"
	"slices"
)

// Reactions are the owner's selections across devices. AgentID and Attempt
// identify the reply being reacted to, never the person who selected it.
type RoomReaction struct {
	Stage   int    `json:"stage,omitempty"`
	AgentID string `json:"agentId,omitempty"`
	Attempt int    `json:"attempt,omitempty"`
	Emoji   string `json:"emoji"`
}

// SetRoomReaction serializes the read-modify-write with team retries and room
// deletion. A client repeats its desired state, not a toggle operation. For
// replies, the service supplies the exact snapshot it checked for this target.
func (s *Store) SetRoomReaction(roomID string, messageID int64, r RoomReaction, selected bool, reply *TeamInfo) (RoomMessage, bool, error) {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	m, err := s.RoomMessage(roomID, messageID)
	if err != nil {
		return RoomMessage{}, false, err
	}
	if r.AgentID != "" && (reply == nil || reply.RoomID != m.RoomID || reply.ID != m.RunID || reply.Revision != m.RunRevision) {
		return RoomMessage{}, false, errors.New("reply changed, refresh before reacting")
	}
	index := slices.Index(m.Reactions, r)
	if selected == (index >= 0) {
		return m, false, nil
	}
	if selected {
		m.Reactions = append(m.Reactions, r)
	} else {
		m.Reactions = slices.Delete(m.Reactions, index, index+1)
	}
	var body []byte
	if len(m.Reactions) > 0 {
		raw, err := json.Marshal(m.Reactions)
		if err != nil {
			return RoomMessage{}, false, err
		}
		if body, err = s.cipher.Seal(string(raw)); err != nil {
			return RoomMessage{}, false, err
		}
	}
	result, err := s.db.Exec(`UPDATE room_messages SET reactions=?,reaction_revision=reaction_revision+1
		WHERE room_id=? AND id=? AND reaction_revision=?`, body, m.RoomID, m.ID, m.ReactionRevision)
	if err != nil {
		return RoomMessage{}, false, err
	}
	if n, err := result.RowsAffected(); err != nil {
		return RoomMessage{}, false, err
	} else if n != 1 {
		return RoomMessage{}, false, errors.New("message changed, refresh before reacting")
	}
	m.ReactionRevision++
	return m, true, nil
}
