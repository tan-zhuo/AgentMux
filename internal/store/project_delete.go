package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
)

// The confirmation exposes only aggregate impact. Agents includes archived
// employees. Documents are the room directory's project notes, which become
// inaccessible on deletion. Imported files and their indexes are removed.
type ProjectDeletePreview struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Revision   string `json:"revision"`
	Workspaces int    `json:"workspaces"`
	Agents     int    `json:"agents"`
	Archived   int    `json:"archived"`
	Memories   int    `json:"memories"`
	Files      int    `json:"files"`
	Documents  int    `json:"documents"`
	Groups     int    `json:"groups"`
	Running    int    `json:"running"`
	Queued     int    `json:"queued"`
}

var ErrProjectDeleteChanged = errors.New("project_delete_changed")

func (s *Store) ProjectDeletePreview(id string) (ProjectDeletePreview, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return ProjectDeletePreview{}, err
	}
	defer tx.Rollback()
	return s.projectDeletePreview(tx, id)
}

// A new child must invalidate confirmation, even if another child was removed
// and all counts are identical. Exclude telemetry and other projects. Never
// read memory bodies, file chunks, worker reports, environment values or keys.
func (s *Store) projectDeletePreview(tx *sql.Tx, id string) (ProjectDeletePreview, error) {
	var p Project
	err := tx.QueryRow("SELECT id,name,description,folder_id,sort,created_at FROM projects WHERE id=?", id).
		Scan(&p.ID, &p.Name, &p.Description, &p.FolderID, &p.Sort, &p.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return ProjectDeletePreview{}, ErrProjectDeleteChanged
	}
	if err != nil {
		return ProjectDeletePreview{}, err
	}
	result := ProjectDeletePreview{ID: p.ID, Name: p.Name}
	hash := sha256.New()
	enc := json.NewEncoder(hash)
	if err = enc.Encode(p); err != nil {
		return ProjectDeletePreview{}, err
	}
	bindings, docs, err := s.projectRosterIndex(tx)
	if err != nil {
		return ProjectDeletePreview{}, err
	}
	linked := make([]teamProjectBinding, 0)
	for _, group := range bindings {
		if group.ProjectID == id {
			linked = append(linked, group)
		}
	}
	result.Groups = len(linked)
	if err = enc.Encode(linked); err != nil {
		return ProjectDeletePreview{}, err
	}
	for _, doc := range docs {
		if doc.ProjectID == id {
			result.Documents++
			if err = enc.Encode(doc); err != nil {
				return ProjectDeletePreview{}, err
			}
		}
	}
	rows, err := tx.Query(`
		SELECT 'workspace',id,json_array(name,server_id,remote_path) FROM workspaces WHERE project_id=?
		UNION ALL SELECT CASE WHEN e.archived=1 THEN 'archived' ELSE 'agent' END,
			a.id,json_array(a.workspace_id,a.name,a.tmux_session)
			FROM workspaces w JOIN agents a ON a.workspace_id=w.id
			LEFT JOIN employee_ids e ON e.agent_id=a.id WHERE w.project_id=?
		UNION ALL SELECT 'memory',id,'' FROM memories WHERE project_id=?
		UNION ALL SELECT 'file',id,version FROM knowledge_files WHERE scope='project' AND scope_id=?
		UNION ALL SELECT 'work',t.id,t.status`+projectTeamsFrom+`
			AND t.status IN ('running','queued','scheduled')
		ORDER BY 1,2`, id, id, id, id, jsonEncode(linked))
	if err != nil {
		return ProjectDeletePreview{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, key, detail string
		if err = rows.Scan(&kind, &key, &detail); err != nil {
			return ProjectDeletePreview{}, err
		}
		if err = enc.Encode([3]string{kind, key, detail}); err != nil {
			return ProjectDeletePreview{}, err
		}
		switch kind {
		case "workspace":
			result.Workspaces++
		case "archived":
			result.Archived++
			result.Agents++
		case "agent":
			result.Agents++
		case "file":
			result.Files++
		case "memory":
			result.Memories++
		case "work":
			if detail == "running" {
				result.Running++
			} else {
				result.Queued++
			}
		}
	}
	if err = rows.Err(); err != nil {
		return ProjectDeletePreview{}, err
	}
	result.Revision = hex.EncodeToString(hash.Sum(nil))
	return result, nil
}

// DeleteProjectChecked pins the reviewed impact in the same transaction as
// the cascading delete. Existing sessions, rooms and approvals are untouched.
func (s *Store) DeleteProjectChecked(id, revision string) error {
	if id == "" || revision == "" {
		return ErrProjectDeleteChanged
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	current, err := s.projectDeletePreview(tx, id)
	if err != nil {
		return err
	}
	if current.Revision != revision {
		return ErrProjectDeleteChanged
	}
	res, err := tx.Exec("DELETE FROM projects WHERE id=?", id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return ErrProjectDeleteChanged
	}
	return tx.Commit()
}
