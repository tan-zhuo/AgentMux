package store

import (
	"database/sql"
	"errors"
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
	var result sql.Result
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
	}
	return tx.Commit()
}

type RoomMessage struct {
	ID          int64  `json:"id"`
	RoomID      string `json:"roomId"`
	Text        string `json:"text"`
	RunID       string `json:"runId"`
	RunRevision int    `json:"runRevision,omitempty"`
	CreatedAt   int64  `json:"createdAt"`
}

// Check the directory revision in the INSERT itself. This also works for a
// fresh profile with only the built-in room and no directory row yet.
func insertRoomMessage(tx *sql.Tx, revision int, roomID, runID string, body []byte, at int64) (int64, error) {
	result, err := tx.Exec(`INSERT INTO room_messages(room_id,run_id,body,created_at)
		SELECT ?,?,?,? WHERE COALESCE((SELECT revision FROM room_directory WHERE id=1),0)=?`,
		roomID, runID, body, at, revision)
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
	body, err := s.cipher.Seal(text)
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
	id, err := insertRoomMessage(tx, revision, roomID, "", body, at)
	if err != nil {
		return RoomMessage{}, err
	}
	if err := tx.Commit(); err != nil {
		return RoomMessage{}, err
	}
	return RoomMessage{ID: id, RoomID: roomID, Text: text, CreatedAt: at}, nil
}

func (s *Store) RoomMessages(roomID string, before int64) ([]RoomMessage, error) {
	// IDs are monotonic even when messages have identical timestamps.
	query := `SELECT m.id,m.run_id,m.body,m.created_at,COALESCE(t.revision,0)
		FROM room_messages m LEFT JOIN team_runs t ON t.id=m.run_id AND t.room_id=m.room_id
		WHERE m.room_id=?`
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
		m := RoomMessage{RoomID: roomID}
		var body []byte
		if err := rows.Scan(&m.ID, &m.RunID, &body, &m.CreatedAt, &m.RunRevision); err != nil {
			return nil, err
		}
		m.Text, err = s.cipher.Open(body)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
