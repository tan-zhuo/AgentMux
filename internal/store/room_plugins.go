package store

import (
	"database/sql"
	"errors"
)

const roomPluginsSchema = `CREATE TABLE IF NOT EXISTS room_plugins (
  room_id TEXT NOT NULL PRIMARY KEY,
  revision INTEGER NOT NULL,
  payload BLOB NOT NULL
);`

var ErrRoomPluginsChanged = errors.New("room plugins changed, refresh before continuing")

// Reserved installation-level record, independent of all room snapshots.
const RailwayAccessID = "@railway-access"

// RoomPlugins keeps configuration and history together, separate from
// portable settings and the roster delivered to older clients.
func (s *Store) RoomPlugins(roomID string) (revision int, payload string, err error) {
	var body []byte
	err = s.db.QueryRow("SELECT revision,payload FROM room_plugins WHERE room_id=?", roomID).Scan(&revision, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, "", nil
	}
	if err != nil {
		return 0, "", err
	}
	payload, err = s.cipher.Open(body)
	return revision, payload, err
}

// The caller validates the room against directoryRevision. Check that
// revision in the write itself so even a late first save cannot recreate
// a deleted room's settings.
func (s *Store) SaveRoomPlugins(roomID string, revision, directoryRevision int, payload string) error {
	return s.SaveGuardedRoomPlugins(roomID, revision, directoryRevision, payload, RoomPluginGuard{})
}

// Unset fields indicate a write that does not rely on that grant.
type RoomPluginGuard struct {
	AccountRevision   int
	AssistantRevision int
	RailwayRevision   int
	ProjectID         string
	PreviousProjectID string // source of a reused credential when changing scope
}

// SaveGuardedRoomPlugins checks the grants used for this write in the same
// transaction. Revocation in a different room or deletion of a project can
// happen without changing the local room or directory revision.
func (s *Store) SaveGuardedRoomPlugins(roomID string, revision, directoryRevision int, payload string, guard RoomPluginGuard) error {
	if roomID == "" || revision < 0 || directoryRevision < 0 || payload == "" {
		return errors.New("invalid room plugin snapshot")
	}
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
	if err = s.checkRailwayWrite(tx, roomID, payload); err != nil {
		return err
	}
	if guard != (RoomPluginGuard{}) {
		var approved bool
		if err := tx.QueryRow(`SELECT (?=0 OR EXISTS(SELECT 1 FROM room_plugins WHERE room_id=? AND revision=?))
			AND (?=0 OR EXISTS(SELECT 1 FROM room_plugins WHERE room_id=? AND revision=?))
			AND (?=0 OR EXISTS(SELECT 1 FROM room_plugins WHERE room_id=? AND revision=?))
			AND (?='' OR EXISTS(SELECT 1 FROM projects WHERE id=?))
			AND (?='' OR EXISTS(SELECT 1 FROM projects WHERE id=?))`,
			guard.AccountRevision, SetupAccountID, guard.AccountRevision,
			guard.AssistantRevision, DefaultAssistantID, guard.AssistantRevision,
			guard.RailwayRevision, RailwayAccessID, guard.RailwayRevision,
			guard.ProjectID, guard.ProjectID,
			guard.PreviousProjectID, guard.PreviousProjectID).Scan(&approved); err != nil {
			return err
		}
		if !approved {
			return ErrRoomPluginsChanged
		}
	}
	const current = "COALESCE((SELECT revision FROM room_directory WHERE id=1),0)"
	var result sql.Result
	if revision == 0 {
		result, err = tx.Exec(`INSERT INTO room_plugins(room_id,revision,payload)
			SELECT ?,1,? WHERE `+current+`=? ON CONFLICT(room_id) DO NOTHING`, roomID, body, directoryRevision)
	} else {
		result, err = tx.Exec(`UPDATE room_plugins SET revision=revision+1,payload=?
			WHERE room_id=? AND revision=? AND `+current+`=?`, body, roomID, revision, directoryRevision)
	}
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		var actual int
		if err := tx.QueryRow("SELECT " + current).Scan(&actual); err != nil {
			return err
		}
		if actual != directoryRevision {
			return ErrRoomDirectoryChanged
		}
		return ErrRoomPluginsChanged
	}
	return tx.Commit()
}
