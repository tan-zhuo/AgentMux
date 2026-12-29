package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
)

// Old runs have no proof of the original room generation. Keep them in
// history, but never attach them to a project using today's roster.
const addTeamProjectScope = `ALTER TABLE team_runs ADD COLUMN project_scope TEXT NOT NULL DEFAULT ''`

type ProjectTeamCount struct {
	RoomID    string `json:"roomId"`
	ProjectID string `json:"projectId"`
	Status    string `json:"status"`
	Count     int    `json:"count"`
}

type teamProjectBinding struct {
	ID        string
	ProjectID string
	Scope     string
}

type projectDocumentRef struct {
	ID, ProjectID string
	Version       int
}

func (s *Store) teamProjectBindings(tx *sql.Tx) ([]teamProjectBinding, error) {
	bindings, _, err := s.projectRosterIndex(tx)
	return bindings, err
}

// Only the directory owns the room/project relationship. Bind all three
// identifiers, including the server's generation stamp, without copying
// private roster data to the team index. Existing unstamped rooms can start
// new work; changing their project or recreating them rotates the stamp.
func (s *Store) projectRosterIndex(tx *sql.Tx) ([]teamProjectBinding, []projectDocumentRef, error) {
	var body []byte
	err := tx.QueryRow("SELECT payload FROM room_directory WHERE id=1").Scan(&body)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	raw, err := s.cipher.Open(body)
	if err != nil {
		return nil, nil, err
	}
	if !strings.HasPrefix(strings.TrimSpace(raw), "{") {
		return nil, nil, nil // an opaque directory contains no usable binding
	}
	var d struct {
		Groups           []struct{ ID, ProjectID, ScopeStamp string }
		ProjectKnowledge []projectDocumentRef
	}
	if err := json.Unmarshal([]byte(raw), &d); err != nil {
		return nil, nil, err
	}
	out := make([]teamProjectBinding, 0, len(d.Groups))
	seen := make(map[string]bool)
	for _, g := range d.Groups {
		if seen[g.ID] {
			return nil, nil, ErrRoomDirectoryChanged
		}
		seen[g.ID] = true
		if g.ID == "" || g.ID == "all" || g.ProjectID == "" {
			continue
		}
		sum := sha256.Sum256([]byte(jsonEncode([]string{g.ID, g.ProjectID, g.ScopeStamp})))
		out = append(out, teamProjectBinding{ID: g.ID, ProjectID: g.ProjectID, Scope: hex.EncodeToString(sum[:])})
	}
	return out, d.ProjectKnowledge, nil
}

// Pin the directory, project existence and linked run to the same SQLite
// snapshot. A retained run for a deleted room has no matching message.
const projectTeamsJoin = `
	FROM json_each(?) b
	JOIN projects p ON p.id=json_extract(b.value,'$.ProjectID')
	JOIN team_runs t ON t.room_id=json_extract(b.value,'$.ID')
		AND t.project_scope=json_extract(b.value,'$.Scope')
		AND t.is_chat=0 AND t.project_scope<>''`

const projectTeamsFrom = projectTeamsJoin + `
	WHERE EXISTS (
		SELECT 1 FROM room_messages m WHERE m.run_id<>'' AND m.run_id=t.id AND m.room_id=t.room_id
	)`

// ProjectTeamCounts returns every matching order once, without opening the
// encrypted goals, task details or reports.
func (s *Store) ProjectTeamCounts() ([]ProjectTeamCount, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	bindings, err := s.teamProjectBindings(tx)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(`SELECT t.room_id,p.id,t.status,COUNT(*)`+projectTeamsFrom+`
		GROUP BY t.room_id,p.id,t.status`, jsonEncode(bindings))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ProjectTeamCount{}
	for rows.Next() {
		var c ProjectTeamCount
		if err := rows.Scan(&c.RoomID, &c.ProjectID, &c.Status, &c.Count); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func projectTeamBucket(bucket string) (string, []any, error) {
	switch bucket {
	case "":
		return "", nil, nil
	case "pending":
		return " AND t.status IN ('draft','todo','queued','scheduling','scheduled')", nil, nil
	case "running", "review", "failed", "accepted", "cancelled":
		return " AND t.status=?", []any{bucket}, nil
	default:
		return "", nil, errors.New("invalid project task status")
	}
}

func (s *Store) visibleProjectTeams(tx *sql.Tx, projectID, roomID string) ([]teamProjectBinding, error) {
	bindings, err := s.teamProjectBindings(tx)
	if err != nil {
		return nil, err
	}
	visible := bindings[:0]
	for _, b := range bindings {
		if (projectID == "" || b.ProjectID == projectID) && (roomID == "" || b.ID == roomID) {
			visible = append(visible, b)
		}
	}
	return visible, nil
}

// ProjectTeams applies all optional filters before taking the newest 100.
func (s *Store) ProjectTeams(projectID, roomID, bucket string) ([]TeamInfo, error) {
	filter, params, err := projectTeamBucket(bucket)
	if err != nil {
		return nil, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	visible, err := s.visibleProjectTeams(tx, projectID, roomID)
	if err != nil {
		return nil, err
	}
	if len(visible) == 0 {
		return []TeamInfo{}, nil
	}
	args := append([]any{jsonEncode(visible)}, params...)
	return s.teamList(tx.Query(`SELECT t.id,t.revision,t.status,t.updated_at,t.goal,t.room_id,t.is_chat,p.id`+
		projectTeamsFrom+filter+" ORDER BY t.updated_at DESC,t.rowid DESC LIMIT 100", args...))
}
