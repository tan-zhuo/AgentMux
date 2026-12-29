package store

import "encoding/json"

// RoomReply is a short, encrypted synopsis written with the team revision.
// The timestamp is indexed separately so newer notes take precedence.
type RoomReply struct {
	AgentID string `json:"agentId,omitempty"`
	Name    string `json:"name,omitempty"`
	Text    string `json:"text"`
	At      int64  `json:"at"`
}

type RoomPreview struct {
	Attachments []RoomAttachment `json:"attachments,omitempty"`
	RoomID      string           `json:"roomId"`
	Status      string           `json:"status,omitempty"`
	Sticker     string           `json:"sticker,omitempty"`
	RoomReply
}

// One indexed tail lookup for each room, never opening a complete run. Replies
// may arrive after a newer note, including when an older task is retried.
// Check that each run is still linked: deleting a room preserves team history.
func (s *Store) RoomPreviews(ids []string) ([]RoomPreview, error) {
	rooms, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`
		SELECT m.room_id,m.body,m.sticker,m.created_at,t.room_reply,
			COALESCE((SELECT status FROM team_runs r
				WHERE r.room_id=m.room_id AND status IN ('running','failed','review','draft','queued','scheduled','scheduling','todo')
				AND EXISTS (SELECT 1 FROM room_messages WHERE room_id=r.room_id AND run_id=r.id AND run_id<>'')
				ORDER BY r.updated_at DESC,r.rowid DESC LIMIT 1),'')
		FROM json_each(?) rooms
		JOIN room_messages m ON m.id=(SELECT id FROM room_messages WHERE room_id=rooms.value ORDER BY id DESC LIMIT 1)
		LEFT JOIN team_runs t ON t.id=(
			SELECT candidate.id FROM team_runs candidate
			WHERE candidate.room_id=m.room_id AND candidate.room_reply_at>=m.created_at
			AND (candidate.room_reply_at>m.created_at OR candidate.id=m.run_id)
			AND EXISTS (SELECT 1 FROM room_messages WHERE room_id=m.room_id AND run_id=candidate.id AND run_id<>'')
			ORDER BY candidate.room_reply_at DESC LIMIT 1
		)`, string(rooms))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RoomPreview{}
	for rows.Next() {
		var item RoomPreview
		var note, sticker, reply []byte
		if err := rows.Scan(&item.RoomID, &note, &sticker, &item.At, &reply, &item.Status); err != nil {
			return nil, err
		}
		if len(reply) > 0 {
			data, err := s.cipher.Open(reply)
			if err != nil {
				return nil, err
			}
			if err := json.Unmarshal([]byte(data), &item.RoomReply); err != nil {
				return nil, err
			}
		} else if item.Text, err = s.cipher.Open(note); err != nil {
			return nil, err
		} else if text, sender, files, e := decodeRoomPost(item.RoomID, item.Text); e != nil {
			return nil, e
		} else if sender != nil {
			item.Name, item.AgentID, item.Text = sender.Name, sender.ID, text
		} else if len(files) > 0 {
			item.Attachments, item.Text = files, text
			if text == "" {
				item.Text = files[0].Name
			}
		} else if len(sticker) > 0 {
			if item.Sticker, err = s.cipher.Open(sticker); err != nil {
				return nil, err
			}
		}
		out = append(out, item)
	}
	return out, rows.Err()
}
