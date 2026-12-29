package store

type CloudRoomScope struct {
	RoomID, ProjectID string
}

type CloudMember struct {
	Name, ProjectID string
}

// VisitHostCloud pins the caller's directory, project existence, active
// memberships and plugin books to a single SQLite snapshot. Only requested
// rooms are opened, never the separate service credential records. Internal
// callback only: decrypted plugin data must not cross the RPC boundary.
func (s *Store) VisitHostCloud(revision int, rooms []CloudRoomScope, visit func(room, project, book string, active map[string]CloudMember) error) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var current int
	if err = tx.QueryRow("SELECT COALESCE((SELECT revision FROM room_directory WHERE id=1),0)").Scan(&current); err != nil {
		return err
	}
	if current != revision {
		return ErrRoomDirectoryChanged
	}
	rows, err := tx.Query(`SELECT a.id,a.name,w.project_id FROM agents a
		JOIN employee_ids e ON e.agent_id=a.id AND e.archived=0
		JOIN workspaces w ON w.id=a.workspace_id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	active := make(map[string]CloudMember)
	for rows.Next() {
		var id string
		var m CloudMember
		if err = rows.Scan(&id, &m.Name, &m.ProjectID); err != nil {
			return err
		}
		active[id] = m
	}
	if err = rows.Err(); err != nil {
		return err
	}
	books, err := tx.Query(`SELECT json_extract(r.value,'$.RoomID'),COALESCE(p.name,''),b.payload
		FROM json_each(?) r
		LEFT JOIN projects p ON p.id=json_extract(r.value,'$.ProjectID')
		LEFT JOIN room_plugins b ON b.room_id=json_extract(r.value,'$.RoomID')
		WHERE json_extract(r.value,'$.ProjectID')='' OR p.id IS NOT NULL`, jsonEncode(rooms))
	if err != nil {
		return err
	}
	defer books.Close()
	for books.Next() {
		var id, project, body string
		var encrypted []byte
		if err = books.Scan(&id, &project, &encrypted); err != nil {
			return err
		}
		if encrypted != nil {
			body, err = s.cipher.Open(encrypted)
			if err != nil {
				return err
			}
		}
		if err = visit(id, project, body, active); err != nil {
			return err
		}
	}
	return books.Err()
}
