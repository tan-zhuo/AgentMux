package store

import (
	"database/sql"
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

// Keep fleet organization separate from SSH settings, tags and credentials.
// Deleting a server or group removes only the affected membership rows.
const hostGroupsSchema = `
CREATE TABLE IF NOT EXISTS host_groups (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS host_group_members (
  server_id TEXT NOT NULL PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES host_groups(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_host_group_members ON host_group_members(group_id);
CREATE TABLE IF NOT EXISTS host_group_state (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision TEXT NOT NULL
);
INSERT OR IGNORE INTO host_group_state(id,revision) VALUES(1,lower(hex(randomblob(16))));
`

type HostGroup struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type HostGroupState struct {
	Revision   string            `json:"revision"`
	Groups     []HostGroup       `json:"groups"`
	Membership map[string]string `json:"membership"`
}

type HostGroupChange struct {
	Revision  string   `json:"revision"`
	Action    string   `json:"action"`
	GroupID   string   `json:"groupId"`
	Name      string   `json:"name"`
	ServerIDs []string `json:"serverIds"`
}

var (
	ErrHostGroupsChanged  = errors.New("host_groups_changed")
	ErrHostGroupName      = errors.New("host_group_invalid_name")
	ErrHostGroupDuplicate = errors.New("host_group_duplicate_name")
	ErrHostGroupNotFound  = errors.New("host_group_not_found")
	ErrHostGroupSelection = errors.New("host_group_invalid_selection")
	ErrHostGroupChange    = errors.New("host_group_invalid_change")
)

// A new nonce is committed with every group edit, even one that returns
// the catalog to an earlier state. Deleting a server can additionally
// remove a membership by cascade without calling UpdateHostGroups. Count
// those rows in the revision so that operation invalidates pending edits too.
const hostGroupRevisionSQL = "(revision || '/' || (SELECT count(*) FROM host_group_members))"

func loadHostGroups(tx *sql.Tx) (HostGroupState, error) {
	var rev string
	if err := tx.QueryRow("SELECT " + hostGroupRevisionSQL + " FROM host_group_state WHERE id=1").Scan(&rev); err != nil {
		return HostGroupState{}, err
	}
	st := HostGroupState{Revision: rev, Groups: []HostGroup{}, Membership: map[string]string{}}
	rows, err := tx.Query(`SELECT g.id,g.name,m.server_id
		FROM host_groups g LEFT JOIN host_group_members m ON m.group_id=g.id
		ORDER BY g.rowid`)
	if err != nil {
		return HostGroupState{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var group HostGroup
		var server sql.NullString
		if err = rows.Scan(&group.ID, &group.Name, &server); err != nil {
			return HostGroupState{}, err
		}
		if n := len(st.Groups); n == 0 || st.Groups[n-1].ID != group.ID {
			st.Groups = append(st.Groups, group)
		}
		if server.Valid {
			st.Membership[server.String] = group.ID
		}
	}
	return st, rows.Err()
}

func (s *Store) HostGroups() (HostGroupState, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return HostGroupState{}, err
	}
	defer tx.Rollback()
	return loadHostGroups(tx)
}

func hostGroupName(raw string) (name, key string, err error) {
	if !utf8.ValidString(raw) || strings.IndexFunc(raw, func(r rune) bool {
		return unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Zl, unicode.Zp)
	}) != -1 {
		return "", "", ErrHostGroupName
	}
	name = norm.NFC.String(strings.TrimSpace(raw))
	if utf8.RuneCountInString(name) > 64 || strings.IndexFunc(name, func(r rune) bool {
		return unicode.IsLetter(r) || unicode.IsNumber(r) || unicode.IsPunct(r) || unicode.IsSymbol(r)
	}) == -1 {
		return "", "", ErrHostGroupName
	}
	return name, cases.Fold().String(name), nil
}

// Each change describes one operation. A create can atomically move the
// current selection into the new group. Only move accepts an empty destination.
func changeHostGroups(tx *sql.Tx, c HostGroupChange) error {
	if c.Action == "create" && c.GroupID != "" ||
		(c.Action == "rename" || c.Action == "delete") && (c.GroupID == "" || len(c.ServerIDs) != 0) ||
		(c.Action == "delete" || c.Action == "move") && c.Name != "" {
		return ErrHostGroupChange
	}
	switch c.Action {
	case "create", "rename", "delete", "move":
	default:
		return ErrHostGroupChange
	}
	if c.GroupID != "" {
		var present bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM host_groups WHERE id=?)", c.GroupID).Scan(&present); err != nil {
			return err
		}
		if !present {
			return ErrHostGroupNotFound
		}
	}
	if c.Action == "delete" {
		_, err := tx.Exec("DELETE FROM host_groups WHERE id=?", c.GroupID)
		return err
	}
	if c.Action == "create" || c.Action == "rename" {
		name, key, err := hostGroupName(c.Name)
		if err != nil {
			return err
		}
		var duplicate bool
		if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM host_groups WHERE name_key=? AND id<>?)", key, c.GroupID).Scan(&duplicate); err != nil {
			return err
		}
		if duplicate {
			return ErrHostGroupDuplicate
		}
		if c.Action == "rename" {
			_, err = tx.Exec("UPDATE host_groups SET name=?,name_key=? WHERE id=?", name, key, c.GroupID)
			return err
		}
		c.GroupID = uuid.NewString()
		if _, err = tx.Exec("INSERT INTO host_groups(id,name,name_key) VALUES(?,?,?)", c.GroupID, name, key); err != nil {
			return err
		}
		if len(c.ServerIDs) == 0 {
			return nil
		}
	}
	if len(c.ServerIDs) == 0 {
		return ErrHostGroupSelection
	}
	// One bound JSON array avoids SQL variable limits for large fleets. The
	// distinct join count rejects both duplicate and nonexistent host IDs.
	ids := jsonEncode(c.ServerIDs)
	var valid int
	if err := tx.QueryRow(`SELECT count(DISTINCT s.id) FROM json_each(?) selected
		JOIN servers s ON s.id=selected.value`, ids).Scan(&valid); err != nil {
		return err
	}
	if valid != len(c.ServerIDs) {
		return ErrHostGroupSelection
	}
	if c.GroupID == "" {
		_, err := tx.Exec("DELETE FROM host_group_members WHERE server_id IN (SELECT value FROM json_each(?))", ids)
		return err
	}
	_, err := tx.Exec(`INSERT INTO host_group_members(server_id,group_id)
		SELECT value,? FROM json_each(?) WHERE 1
		ON CONFLICT(server_id) DO UPDATE SET group_id=excluded.group_id`, c.GroupID, ids)
	return err
}

func (s *Store) UpdateHostGroups(c HostGroupChange) (HostGroupState, error) {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return HostGroupState{}, err
	}
	defer tx.Rollback()
	// Take the SQLite writer lock on the first statement. Even two Store
	// instances sharing a profile then compare against the latest revision
	// instead of trying to promote an old read snapshot to a writer.
	res, err := tx.Exec("UPDATE host_group_state SET revision=? WHERE id=1 AND "+hostGroupRevisionSQL+"=?", uuid.NewString(), c.Revision)
	if err != nil {
		return HostGroupState{}, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return HostGroupState{}, err
	}
	if n != 1 {
		return HostGroupState{}, ErrHostGroupsChanged
	}
	if err = changeHostGroups(tx, c); err != nil {
		return HostGroupState{}, err
	}
	updated, err := loadHostGroups(tx)
	if err != nil {
		return HostGroupState{}, err
	}
	if err = tx.Commit(); err != nil {
		return HostGroupState{}, err
	}
	return updated, nil
}
