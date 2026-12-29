package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// TeamInfo is small enough to list without opening every report and patch.
type TeamInfo struct {
	Chat      bool       `json:"chat,omitempty"`
	ProjectID string     `json:"projectId,omitempty"` // populated only by ProjectTeams
	RoomReply *RoomReply `json:"-"`                   // write-only, excluded from history and event payloads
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
	info.ProjectID = "" // never infer the binding from a caller's projection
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
		if info.RoomID != "" {
			if _, err := insertRoomMessage(tx, directoryRevision, info.RoomID, info.ID, goal, nil, info.UpdatedAt); err != nil {
				return info, err
			}
		}
		// The message insert checked the directory revision in this transaction.
		// Only the first write pins the project, never a retry or status update.
		var scope string
		if info.RoomID != "" && info.RoomID != "all" && !info.Chat {
			bindings, err := s.teamProjectBindings(tx)
			if err != nil {
				return info, err
			}
			for _, b := range bindings {
				if b.ID == info.RoomID {
					scope = b.Scope
					break
				}
			}
		}
		_, err = tx.Exec(`INSERT INTO team_runs (id,revision,status,updated_at,goal,payload,room_id,room_reply,room_reply_at,is_chat,project_scope)
			VALUES (?,1,?,?,?,?,?,?,?,?,?)`, info.ID, info.Status, info.UpdatedAt, goal, body, info.RoomID, reply, at, info.Chat, scope)
		if err != nil {
			return info, err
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
	return s.teamList(s.db.Query(`SELECT id,revision,status,updated_at,goal,room_id,is_chat,''
		FROM team_runs WHERE is_chat=0 OR status<>'accepted'
		ORDER BY updated_at DESC, rowid DESC LIMIT 100`))
}

func (s *Store) teamList(rows *sql.Rows, err error) ([]TeamInfo, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TeamInfo{}
	for rows.Next() {
		var i TeamInfo
		var goal []byte
		if err := rows.Scan(&i.ID, &i.Revision, &i.Status, &i.UpdatedAt, &goal, &i.RoomID, &i.Chat, &i.ProjectID); err != nil {
			return nil, err
		}
		if i.Goal, err = s.cipher.Open(goal); err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}

// RunningTeamIDs includes every interrupted team or chat, even if it fell
// outside the latest 100 records. The coordinator closes each run through
// the normal revision-checked write so its encrypted tasks and index agree.
func (s *Store) RunningTeamIDs() ([]string, error) {
	rows, err := s.db.Query("SELECT id FROM team_runs WHERE status='running' ORDER BY updated_at, rowid")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// IntakeIDs deliberately ignores the 100-run history limit. With a room
// filter, only return assignments still attached to that room's messages.
// The queue worker must also find orphaned approvals to put them on hold.
func (s *Store) IntakeIDs(room string, approvedOnly bool) ([]string, error) {
	query := `SELECT id FROM team_runs t WHERE status IN ('queued','scheduled','scheduling','todo')`
	var args []any
	if approvedOnly {
		query += " AND status IN ('queued','scheduled')"
	} else {
		if room != "" {
			query += " AND room_id=?"
			args = append(args, room)
		}
		query += ` AND EXISTS (SELECT 1 FROM room_messages m
            WHERE m.room_id=t.room_id AND m.run_id=t.id AND m.run_id<>'')`
	}
	rows, err := s.db.Query(query+" ORDER BY updated_at, rowid", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
