package store

import (
	"database/sql"
	"errors"
)

// The template catalog has its own revision. Updating instructions for a
// future run never changes an approved workflow, roster or chat context.
func (s *Store) RoomWorkflows() (int, string, error) {
	var rev int
	var body []byte
	err := s.db.QueryRow("SELECT revision,payload FROM room_workflows WHERE id=1").Scan(&rev, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, "[]", nil
	}
	if err != nil {
		return 0, "", err
	}
	text, err := s.cipher.Open(body)
	return rev, text, err
}

func (s *Store) SaveRoomWorkflows(rev int, text string) error {
	b, err := s.cipher.Seal(text)
	if err != nil {
		return err
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	var res sql.Result
	if rev == 0 {
		res, err = s.db.Exec("INSERT INTO room_workflows(id,revision,payload) VALUES (1,1,?) ON CONFLICT(id) DO NOTHING", b)
	} else {
		res, err = s.db.Exec("UPDATE room_workflows SET payload=?,revision=revision+1 WHERE id=1 AND revision=?", b, rev)
	}
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return errors.New("workflow templates changed, reopen the editor before saving")
	}
	return nil
}
