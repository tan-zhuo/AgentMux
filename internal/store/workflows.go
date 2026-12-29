package store

import (
	"database/sql"
	"errors"
)

var ErrRoomWorkflowsChanged = errors.New("workflow templates changed, reopen the editor before saving")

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
	return s.saveRoomWorkflows(rev, nil, text)
}

// A room may have been removed or rebound since the template editor opened.
// Check the exact directory used to resolve its scope, even on the first save.
func (s *Store) SaveWorkflowCatalog(rev, directoryRevision int, text string) error {
	if directoryRevision < 0 || rev < 0 || text == "" {
		return errors.New("invalid workflow catalog snapshot")
	}
	return s.saveRoomWorkflows(rev, &directoryRevision, text)
}

func (s *Store) saveRoomWorkflows(rev int, directoryRevision *int, text string) error {
	b, err := s.cipher.Seal(text)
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
	if directoryRevision != nil {
		var current int
		if err := tx.QueryRow("SELECT COALESCE((SELECT revision FROM room_directory WHERE id=1),0)").Scan(&current); err != nil {
			return err
		}
		if current != *directoryRevision {
			return ErrRoomDirectoryChanged
		}
	}
	var res sql.Result
	if rev == 0 {
		res, err = tx.Exec("INSERT INTO room_workflows(id,revision,payload) VALUES (1,1,?) ON CONFLICT(id) DO NOTHING", b)
	} else {
		res, err = tx.Exec("UPDATE room_workflows SET payload=?,revision=revision+1 WHERE id=1 AND revision=?", b, rev)
	}
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return ErrRoomWorkflowsChanged
	}
	return tx.Commit()
}
