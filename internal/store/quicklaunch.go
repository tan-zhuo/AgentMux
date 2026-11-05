package store

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// QuickLaunchRecord is a durable delivery receipt. An uncertain receipt means
// the command may already be running and must never be automatically resent.
type QuickLaunchRecord struct {
	RequestID   string
	ServerID    string
	Dir         string
	Command     string
	AgentID     string
	WorkspaceID string
	Name        string
	Session     string
	State       string
	Created     bool
	Error       string
}

const quickLaunchCols = `request_id, server_id, dir, command, agent_id, workspace_id, name, session, state, created, error`

func scanQuickLaunch(row interface{ Scan(...any) error }) (QuickLaunchRecord, error) {
	var r QuickLaunchRecord
	err := row.Scan(&r.RequestID, &r.ServerID, &r.Dir, &r.Command, &r.AgentID, &r.WorkspaceID, &r.Name, &r.Session, &r.State, &r.Created, &r.Error)
	return r, err
}

func (s *Store) QuickLaunch(requestID string) (QuickLaunchRecord, error) {
	return scanQuickLaunch(s.db.QueryRow(`SELECT `+quickLaunchCols+` FROM quick_launches WHERE request_id = ?`, requestID))
}

// PrepareQuickLaunch atomically reuses a matching directory workspace, creates
// its agent and reserves the request. A caller retry cannot create extra agents.
func (s *Store) PrepareQuickLaunch(r QuickLaunchRecord, folder string) (QuickLaunchRecord, error) {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return r, err
	}
	defer tx.Rollback()
	old, err := scanQuickLaunch(tx.QueryRow(`SELECT `+quickLaunchCols+` FROM quick_launches WHERE request_id = ?`, r.RequestID))
	if err == nil {
		if old.ServerID != r.ServerID || old.Dir != r.Dir || old.Command != r.Command {
			return r, errors.New("launch request ID is already bound to different parameters")
		}
		// Deleting an agent is not permission for a delayed request to recreate it.
		var exists int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM agents WHERE id = ?`, old.AgentID).Scan(&exists); err != nil {
			return r, err
		}
		if exists == 0 {
			return r, errors.New("the agent for this launch request was deleted")
		}
		return old, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return r, err
	}
	var serverExists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM servers WHERE id = ?`, r.ServerID).Scan(&serverExists); err != nil {
		return r, err
	}
	if serverExists == 0 {
		return r, fmt.Errorf("server %s: %w", r.ServerID, ErrNotFound)
	}
	err = tx.QueryRow(`SELECT id FROM workspaces WHERE server_id = ? AND remote_path = ? ORDER BY id LIMIT 1`, r.ServerID, r.Dir).Scan(&r.WorkspaceID)
	if errors.Is(err, sql.ErrNoRows) {
		projectID := uuid.NewString()
		if _, err = tx.Exec(`INSERT INTO projects(id, name, created_at) VALUES(?,?,?)`, projectID, folder, time.Now().Unix()); err != nil {
			return r, err
		}
		r.WorkspaceID = uuid.NewString()
		if _, err = tx.Exec(`INSERT INTO workspaces(id, project_id, server_id, name, remote_path) VALUES(?,?,?,?,?)`, r.WorkspaceID, projectID, r.ServerID, folder, r.Dir); err != nil {
			return r, err
		}
	} else if err != nil {
		return r, err
	}
	r.AgentID = uuid.NewString()
	r.State = "pending"
	if _, err = tx.Exec(`INSERT INTO agents(id, workspace_id, name, command, tmux_session, status, created_at) VALUES(?,?,?,?,?,?,?)`, r.AgentID, r.WorkspaceID, r.Name, r.Command, r.Session, string(StatusUnknown), time.Now().Unix()); err != nil {
		return r, err
	}
	if _, err = tx.Exec(`INSERT INTO quick_launches(`+quickLaunchCols+`) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, r.RequestID, r.ServerID, r.Dir, r.Command, r.AgentID, r.WorkspaceID, r.Name, r.Session, r.State, false, ""); err != nil {
		return r, err
	}
	return r, tx.Commit()
}

func (s *Store) MarkQuickLaunchCreated(requestID string) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	_, err := s.db.Exec(`UPDATE quick_launches SET created = 1 WHERE request_id = ?`, requestID)
	return err
}

// ClaimQuickLaunchSend persists uncertainty BEFORE remote input. Even after a
// process crash or a lost reply, another call cannot send that input again.
func (s *Store) ClaimQuickLaunchSend(requestID string) (bool, error) {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	res, err := s.db.Exec(`UPDATE quick_launches SET state = 'uncertain', error = 'Command delivery was interrupted; connect to the session to inspect it.' WHERE request_id = ? AND state = 'pending'`, requestID)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

func (s *Store) FinishQuickLaunch(requestID string, sendErr error) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	if sendErr != nil {
		_, err := s.db.Exec(`UPDATE quick_launches SET error = ? WHERE request_id = ? AND state = 'uncertain'`, sendErr.Error(), requestID)
		return err
	}
	_, err := s.db.Exec(`UPDATE quick_launches SET state = 'started', error = '' WHERE request_id = ? AND state = 'uncertain'`, requestID)
	return err
}

func (s *Store) SetQuickLaunchError(requestID string, failure error) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	_, err := s.db.Exec(`UPDATE quick_launches SET error = ? WHERE request_id = ? AND state = 'pending'`, failure.Error(), requestID)
	return err
}
