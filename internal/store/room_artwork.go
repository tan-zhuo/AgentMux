package store

import (
	"database/sql"
	"errors"

	"github.com/google/uuid"
)

// Images are kept out of the paged transcript and event payloads. Removing a
// sticker from the picker must not break existing messages in other rooms.
const roomStickerSchema = `
CREATE TABLE IF NOT EXISTS room_artwork (
  id TEXT PRIMARY KEY, image BLOB NOT NULL, listed INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS room_artwork_uses (
  message_id INTEGER PRIMARY KEY REFERENCES room_messages(id) ON DELETE CASCADE,
  sticker_id TEXT NOT NULL REFERENCES room_artwork(id)
);
CREATE INDEX IF NOT EXISTS idx_room_artwork_uses ON room_artwork_uses(sticker_id);
CREATE TRIGGER IF NOT EXISTS discard_unlisted_sticker AFTER DELETE ON room_artwork_uses
BEGIN
  DELETE FROM room_artwork WHERE id=OLD.sticker_id AND listed=0
    AND NOT EXISTS (SELECT 1 FROM room_artwork_uses WHERE sticker_id=OLD.sticker_id);
END;
`

var errStickerGone = errors.New("sticker is no longer in the library")

func linkCustomSticker(tx *sql.Tx, stickerID string, messageID int64) error {
	res, err := tx.Exec(`INSERT INTO room_artwork_uses(message_id, sticker_id)
 SELECT ?,id FROM room_artwork WHERE id=? AND listed=1`, messageID, stickerID)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return errStickerGone
	}
	return nil
}

func (s *Store) ListRoomStickers() ([]string, error) {
	rows, err := s.db.Query("SELECT id FROM room_artwork WHERE listed=1 ORDER BY rowid DESC")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Store) AddRoomSticker(image string) (string, error) {
	data, err := s.cipher.Seal(image)
	if err != nil {
		return "", err
	}
	id := "custom-" + uuid.NewString()
	s.wmu.Lock()
	defer s.wmu.Unlock()
	res, err := s.db.Exec(`INSERT INTO room_artwork(id,image) SELECT ?,?
 WHERE (SELECT count(*) FROM room_artwork WHERE listed=1)<64`, id, data)
	if err != nil {
		return "", err
	}
	if n, err := res.RowsAffected(); err != nil {
		return "", err
	} else if n != 1 {
		return "", errors.New("sticker library full (64)")
	}
	return id, nil
}

func (s *Store) GetRoomSticker(id string) (string, error) {
	var data []byte
	if err := s.db.QueryRow("SELECT image FROM room_artwork WHERE id=?", id).Scan(&data); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", errStickerGone
		}
		return "", err
	}
	return s.cipher.Open(data)
}

func (s *Store) RemoveRoomSticker(id string) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("UPDATE room_artwork SET listed=0 WHERE id=?", id); err != nil {
		return err
	}
	if _, err = tx.Exec(`DELETE FROM room_artwork WHERE id=?
 AND NOT EXISTS(SELECT 1 FROM room_artwork_uses WHERE sticker_id=?)`, id, id); err != nil {
		return err
	}
	return tx.Commit()
}
