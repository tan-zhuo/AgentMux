package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

var errRailwayCredentialInUse = errors.New("请使用独立的 Railway 令牌，不能与其他配置共用")

// Guard both orders of concurrent authorization and private binding. A room
// edit may have started before the credential was authorized globally.
func (s *Store) checkRailwayWrite(tx *sql.Tx, roomID, payload string) error {
	record := payload
	if roomID != RailwayAccessID {
		var sealed []byte
		err := tx.QueryRow("SELECT payload FROM room_plugins WHERE room_id=?", RailwayAccessID).Scan(&sealed)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		record, err = s.cipher.Open(sealed)
		if err != nil {
			return err
		}
	}
	var grant struct{ Token string }
	if err := json.Unmarshal([]byte(record), &grant); err != nil {
		return err
	}
	if grant.Token == "" {
		return nil
	}
	if roomID == RailwayAccessID {
		return s.checkRailwayCredential(tx, grant.Token)
	}
	if strings.Contains(payload, railwayNeedle(grant.Token)) {
		return errRailwayCredentialInUse
	}
	return nil
}

// Room plugin payloads use json.Marshal, including HTML and quote escapes.
func railwayNeedle(token string) string {
	escaped, _ := json.Marshal(token)
	return string(escaped[1 : len(escaped)-1])
}

// CheckRailwayCredential rejects a private credential already used in any
// room or another provider. Only account authorization needs this scan.
func (s *Store) CheckRailwayCredential(token string) error {
	return s.checkRailwayCredential(s.db, token)
}

func (s *Store) checkRailwayCredential(db interface {
	Query(string, ...any) (*sql.Rows, error)
}, token string) error {
	rows, err := db.Query("SELECT payload FROM room_plugins WHERE room_id<>?", RailwayAccessID)
	if err != nil {
		return err
	}
	defer rows.Close()
	needle := railwayNeedle(token)
	for rows.Next() {
		var sealed []byte
		if err = rows.Scan(&sealed); err != nil {
			return err
		}
		payload, err := s.cipher.Open(sealed)
		if err != nil {
			return err
		}
		if strings.Contains(payload, needle) {
			return errRailwayCredentialInUse
		}
	}
	return rows.Err()
}

// RailwayBindingCurrent rechecks the exact versions used to resolve a token
// after potentially slow calls to the Git host or provider preflight. No
// database transaction or lock is held across network operations.
func (s *Store) RailwayBindingCurrent(room string, revision, directory, railway int, project string) bool {
	var current bool
	err := s.db.QueryRow(`SELECT
		COALESCE((SELECT revision FROM room_directory WHERE id=1),0)=?
		AND COALESCE((SELECT revision FROM room_plugins WHERE room_id=?),0)=?
		AND EXISTS(SELECT 1 FROM room_plugins WHERE room_id=? AND revision=?)
		AND (?='' OR EXISTS(SELECT 1 FROM projects WHERE id=?))`,
		directory, room, revision, RailwayAccessID, railway, project, project).Scan(&current)
	return err == nil && current
}
