package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
	"strings"
	"time"
)

// The whole roster changes atomically. A raw snapshot may contain nicknames,
// private role instructions and references to knowledge, so ordinary settings
// are not a suitable persistence layer.
func (s *Store) RoomDirectory() (revision int, payload string, err error) {
	var encrypted []byte
	err = s.db.QueryRow("SELECT revision, payload FROM room_directory WHERE id=1").Scan(&revision, &encrypted)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, "", nil
	}
	if err != nil {
		return 0, "", err
	}
	payload, err = s.cipher.Open(encrypted)
	return revision, payload, err
}

var ErrRoomDirectoryChanged = errors.New("room directory changed, refresh before continuing")

// SaveRoomDirectory commits the roster and the deletion of any removed
// room's chat history together. Team records retain their original room ID.
func (s *Store) SaveRoomDirectory(revision int, payload string, removed []string) error {
	body, err := s.cipher.Seal(payload)
	if err != nil {
		return err
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := saveRoomRoster(tx, revision, body, removed); err != nil {
		return err
	}
	return tx.Commit()
}

func saveRoomRoster(tx *sql.Tx, revision int, body []byte, removed []string) error {
	var result sql.Result
	var err error
	if revision == 0 {
		result, err = tx.Exec("INSERT INTO room_directory(id,revision,payload) VALUES (1,1,?) ON CONFLICT(id) DO NOTHING", body)
	} else {
		result, err = tx.Exec("UPDATE room_directory SET revision=revision+1,payload=? WHERE id=1 AND revision=?", body, revision)
	}
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return ErrRoomDirectoryChanged
	}
	for _, id := range removed {
		if _, err := tx.Exec("DELETE FROM room_messages WHERE room_id=?", id); err != nil {
			return err
		}
		if _, err := tx.Exec("DELETE FROM room_plugins WHERE room_id=?", id); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) SaveRoomEmployee(a Agent, hire bool, revision int, payload string) (Agent, error) {
	saved, err := s.SaveRoomEmployees([]Agent{a}, hire, revision, payload)
	if err != nil {
		return Agent{}, err
	}
	return saved[0], nil
}

// SaveRoomEmployees changes the whole roster in one transaction, including
// the generated employee numbers. A failed row leaves no partial hires.
func (s *Store) SaveRoomEmployees(agents []Agent, hire bool, revision int, payload string) ([]Agent, error) {
	return s.saveRoomEmployees(agents, hire, revision, payload, nil)
}

// HireRoomEmployees pins the workspace checked by the caller. Moving a
// workspace to another project or host does not revise the room directory.
func (s *Store) HireRoomEmployees(ws Workspace, agents []Agent, revision int, payload string) ([]Agent, error) {
	return s.saveRoomEmployees(agents, true, revision, payload, &ws)
}

func (s *Store) saveRoomEmployees(agents []Agent, hire bool, revision int, payload string, approved *Workspace) ([]Agent, error) {
	if len(agents) == 0 || !hire && len(agents) != 1 {
		return nil, errors.New("expected hires or a single archive transition")
	}
	body, err := s.cipher.Seal(payload)
	if err != nil {
		return nil, err
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := saveRoomRoster(tx, revision, body, nil); err != nil {
		return nil, err
	}
	if approved != nil {
		ws, err := scanWorkspace(tx.QueryRow(`SELECT `+workspaceCols+` FROM workspaces WHERE id=?`, approved.ID))
		if err != nil {
			return nil, err
		}
		if ws.ProjectID != approved.ProjectID || ws.ServerID != approved.ServerID || ws.RemotePath != approved.RemotePath || !maps.Equal(ws.Env, approved.Env) {
			return nil, errors.New("workspace changed, review employee placement again")
		}
	}
	saved := make([]Agent, len(agents))
	for i, a := range agents {
		if hire {
			if approved != nil && a.WorkspaceID != approved.ID {
				return nil, errors.New("unexpected employee workspace")
			}
			a.CreatedAt = time.Now().Unix()
			a.Status = StatusUnknown
			if err := insertAgent(tx, a); err != nil {
				return nil, err
			}
		} else {
			change, err := tx.Exec(`UPDATE employee_ids SET archived=? WHERE agent_id=? AND archived<>?`, a.Archived, a.ID, a.Archived)
			if err != nil {
				return nil, err
			}
			if n, err := change.RowsAffected(); err != nil || n != 1 {
				return nil, errors.New("employee status changed, refresh before continuing")
			}
		}
		saved[i], err = scanAgent(tx.QueryRow(`SELECT `+agentCols+` WHERE id=?`, a.ID))
		if err != nil {
			return nil, err
		}
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return saved, nil
}

type RoomMessage struct {
	Attachments      []RoomAttachment `json:"attachments,omitempty"`
	Assistant        *RoomAssistant   `json:"assistant,omitempty"`
	ID               int64            `json:"id"`
	RoomID           string           `json:"roomId"`
	Text             string           `json:"text"`
	Sticker          string           `json:"sticker,omitempty"`
	Reactions        []RoomReaction   `json:"reactions,omitempty"`
	ReactionRevision int              `json:"reactionRevision,omitempty"`
	RunID            string           `json:"runId"`
	RunRevision      int              `json:"runRevision,omitempty"`
	CreatedAt        int64            `json:"createdAt"`
}

// Check the directory revision in the INSERT itself. This also works for a
// fresh profile with only the built-in room and no directory row yet.
func insertRoomMessage(tx *sql.Tx, revision int, roomID, runID string, body, sticker []byte, at int64) (int64, error) {
	result, err := tx.Exec(`INSERT INTO room_messages(room_id,run_id,body,sticker,created_at)
		SELECT ?,?,?,?,? WHERE COALESCE((SELECT revision FROM room_directory WHERE id=1),0)=?`,
		roomID, runID, body, sticker, at, revision)
	if err != nil {
		return 0, err
	}
	if n, err := result.RowsAffected(); err != nil {
		return 0, err
	} else if n != 1 {
		return 0, ErrRoomDirectoryChanged
	}
	return result.LastInsertId()
}

func (s *Store) PostRoomMessage(revision int, roomID, text string) (RoomMessage, error) {
	return s.postRoomMessage(revision, roomID, text, "")
}

func (s *Store) PostRoomSticker(revision int, roomID, stickerID string) (RoomMessage, error) {
	return s.postRoomMessage(revision, roomID, "[Sticker] "+stickerID, stickerID)
}

func (s *Store) postRoomMessage(revision int, roomID, text, stickerID string) (RoomMessage, error) {
	if strings.HasPrefix(text, assistantPrefix) || strings.HasPrefix(text, roomFilePrefix) {
		return RoomMessage{}, errors.New("invalid message")
	}
	body, err := s.cipher.Seal(text)
	if err != nil {
		return RoomMessage{}, err
	}
	sticker, err := s.cipher.Seal(stickerID)
	if err != nil {
		return RoomMessage{}, err
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return RoomMessage{}, err
	}
	defer tx.Rollback()
	at := time.Now().UnixMilli()
	id, err := insertRoomMessage(tx, revision, roomID, "", body, sticker, at)
	if err != nil {
		return RoomMessage{}, err
	}
	if strings.HasPrefix(stickerID, "custom-") {
		if err := linkCustomSticker(tx, stickerID, id); err != nil {
			return RoomMessage{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return RoomMessage{}, err
	}
	return RoomMessage{ID: id, RoomID: roomID, Text: text, Sticker: stickerID, CreatedAt: at}, nil
}

const roomMessageQuery = `SELECT m.id,m.run_id,m.body,m.created_at,COALESCE(t.revision,0),
		m.sticker,m.reactions,m.reaction_revision
		FROM room_messages m LEFT JOIN team_runs t ON t.id=m.run_id AND t.room_id=m.room_id
		WHERE m.room_id=?`

func (s *Store) scanRoomMessage(row interface{ Scan(...any) error }, roomID string) (RoomMessage, error) {
	m := RoomMessage{RoomID: roomID}
	var body, sticker, reactions []byte
	if err := row.Scan(&m.ID, &m.RunID, &body, &m.CreatedAt, &m.RunRevision, &sticker, &reactions, &m.ReactionRevision); err != nil {
		return RoomMessage{}, err
	}
	var err error
	if m.Text, err = s.cipher.Open(body); err != nil {
		return RoomMessage{}, err
	}
	if m.RunID == "" {
		m.Text, m.Assistant, m.Attachments, err = decodeRoomPost(roomID, m.Text)
		if err != nil {
			return RoomMessage{}, err
		}
	}
	if m.Sticker, err = s.cipher.Open(sticker); err != nil {
		return RoomMessage{}, err
	}
	if len(reactions) > 0 {
		raw, err := s.cipher.Open(reactions)
		if err != nil {
			return RoomMessage{}, err
		}
		if err := json.Unmarshal([]byte(raw), &m.Reactions); err != nil {
			return RoomMessage{}, err
		}
	}
	return m, nil
}

func (s *Store) RoomMessage(roomID string, id int64) (RoomMessage, error) {
	message, err := s.scanRoomMessage(s.db.QueryRow(roomMessageQuery+" AND m.id=?", roomID, id), roomID)
	if errors.Is(err, sql.ErrNoRows) {
		return RoomMessage{}, ErrNotFound
	}
	return message, err
}

func (s *Store) RoomMessages(roomID string, before int64) ([]RoomMessage, error) {
	// IDs are monotonic even when messages have identical timestamps.
	query := roomMessageQuery
	args := []any{roomID}
	if before > 0 {
		query += " AND m.id<?"
		args = append(args, before)
	}
	rows, err := s.db.Query("SELECT * FROM ("+query+" ORDER BY m.id DESC LIMIT 50) ORDER BY id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RoomMessage{}
	for rows.Next() {
		m, err := s.scanRoomMessage(rows, roomID)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
