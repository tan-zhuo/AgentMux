package store

import (
	"encoding/json"
	"errors"
	"time"
)

// TeamInfo is small enough to list without opening every report and patch.
type TeamInfo struct {
	Chat      bool       `json:"chat,omitempty"`
	RoomReply *RoomReply `json:"-"` // write-only, excluded from history and event payloads
	RoomID    string     `json:"roomId,omitempty"`
	ID        string     `json:"id"`
	Revision  int        `json:"revision"`
	Goal      string     `json:"goal"`
	Status    string     `json:"status"`
	UpdatedAt int64      `json:"updatedAt"`
}

// SaveTeam changes the snapshot and its version atomically. Two browser tabs
// approving the same draft cannot both dispatch it.
func (s *Store) SaveTeam(info TeamInfo, payload string) (TeamInfo, error) {
	return s.SaveTeamForRoom(info, payload, 0)
}

// SaveTeamForRoom links the first snapshot to one message in the same
// transaction. A planning CLI may have taken several minutes, so recheck
// that the selected room and its roster still have the approved revision.
func (s *Store) SaveTeamForRoom(info TeamInfo, payload string, directoryRevision int) (TeamInfo, error) {
	goal, err := s.cipher.Seal(info.Goal)
	if err != nil {
		return info, err
	}
	body, err := s.cipher.Seal(payload)
	if err != nil {
		return info, err
	}
	var reply []byte
	var at *int64
	if info.RoomID != "" && info.RoomReply != nil {
		raw, err := json.Marshal(info.RoomReply)
		if err != nil {
			return info, err
		}
		if reply, err = s.cipher.Seal(string(raw)); err != nil {
			return info, err
		}
		at = &info.RoomReply.At
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	info.UpdatedAt = time.Now().UnixMilli()
	if info.Revision == 0 {
		tx, err := s.db.Begin()
		if err != nil {
			return info, err
		}
		defer tx.Rollback()
		_, err = tx.Exec("INSERT INTO team_runs (id,revision,status,updated_at,goal,payload,room_id,room_reply,room_reply_at,is_chat) VALUES (?,1,?,?,?,?,?,?,?,?)", info.ID, info.Status, info.UpdatedAt, goal, body, info.RoomID, reply, at, info.Chat)
		if err != nil {
			return info, err
		}
		if info.RoomID != "" {
			if _, err := insertRoomMessage(tx, directoryRevision, info.RoomID, info.ID, goal, nil, info.UpdatedAt); err != nil {
				return info, err
			}
		}
		if err := tx.Commit(); err != nil {
			return info, err
		}
	} else {
		res, err := s.db.Exec("UPDATE team_runs SET revision=revision+1, status=?, updated_at=?, payload=?, room_reply=?, room_reply_at=?, is_chat=? WHERE id=? AND revision=? AND room_id=?", info.Status, info.UpdatedAt, body, reply, at, info.Chat, info.ID, info.Revision, info.RoomID)
		if err != nil {
			return info, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return info, err
		}
		if n != 1 {
			return info, errors.New("team changed, refresh before continuing")
		}
	}
	info.RoomReply = nil
	info.Revision++
	return info, nil
}

func (s *Store) GetTeam(id string) (TeamInfo, string, error) {
	i := TeamInfo{ID: id}
	var goal, body []byte
	err := s.db.QueryRow("SELECT revision,status,updated_at,goal,payload,room_id,is_chat FROM team_runs WHERE id=?", id).Scan(&i.Revision, &i.Status, &i.UpdatedAt, &goal, &body, &i.RoomID, &i.Chat)
	if err != nil {
		return i, "", err
	}
	if i.Goal, err = s.cipher.Open(goal); err != nil {
		return i, "", err
	}
	payload, err := s.cipher.Open(body)
	return i, payload, err
}

func (s *Store) ListTeams() ([]TeamInfo, error) {
	// Answered questions live in the room. Filter before LIMIT so they
	// cannot evict work or hide chats that still need a stop or retry.
	rows, err := s.db.Query(`SELECT id,revision,status,updated_at,goal,room_id,is_chat
		FROM team_runs WHERE is_chat=0 OR status<>'accepted'
		ORDER BY updated_at DESC, rowid DESC LIMIT 100`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TeamInfo{}
	for rows.Next() {
		var i TeamInfo
		var goal []byte
		if err := rows.Scan(&i.ID, &i.Revision, &i.Status, &i.UpdatedAt, &goal, &i.RoomID, &i.Chat); err != nil {
			return nil, err
		}
		if i.Goal, err = s.cipher.Open(goal); err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}

// Work may have changed a remote checkout before the process died. Never
// replay something automatically when its outcome is unknown.
func (s *Store) InterruptTeams() error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	_, err := s.db.Exec("UPDATE team_runs SET status='cancelled',revision=revision+1 WHERE status='running'")
	return err
}
