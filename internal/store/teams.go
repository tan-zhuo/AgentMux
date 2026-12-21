package store

import (
	"errors"
	"time"
)

// TeamInfo is small enough to list without opening every report and patch.
type TeamInfo struct {
	ID        string `json:"id"`
	Revision  int    `json:"revision"`
	Goal      string `json:"goal"`
	Status    string `json:"status"`
	UpdatedAt int64  `json:"updatedAt"`
}

// SaveTeam changes the snapshot and its version atomically. Two browser tabs
// approving the same draft cannot both dispatch it.
func (s *Store) SaveTeam(info TeamInfo, payload string) (TeamInfo, error) {
	goal, err := s.cipher.Seal(info.Goal)
	if err != nil {
		return info, err
	}
	body, err := s.cipher.Seal(payload)
	if err != nil {
		return info, err
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	info.UpdatedAt = time.Now().UnixMilli()
	if info.Revision == 0 {
		_, err = s.db.Exec("INSERT INTO team_runs (id,revision,status,updated_at,goal,payload) VALUES (?,1,?,?,?,?)", info.ID, info.Status, info.UpdatedAt, goal, body)
		if err != nil {
			return info, err
		}
	} else {
		res, err := s.db.Exec("UPDATE team_runs SET revision=revision+1, status=?, updated_at=?, payload=? WHERE id=? AND revision=?", info.Status, info.UpdatedAt, body, info.ID, info.Revision)
		if err != nil {
			return info, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return info, err
		}
		if n != 1 {
			return info, errors.New("team changed, refresh before continuing")
		}
	}
	info.Revision++
	return info, nil
}

func (s *Store) GetTeam(id string) (TeamInfo, string, error) {
	i := TeamInfo{ID: id}
	var goal, body []byte
	err := s.db.QueryRow("SELECT revision,status,updated_at,goal,payload FROM team_runs WHERE id=?", id).Scan(&i.Revision, &i.Status, &i.UpdatedAt, &goal, &body)
	if err != nil {
		return i, "", err
	}
	if i.Goal, err = s.cipher.Open(goal); err != nil {
		return i, "", err
	}
	payload, err := s.cipher.Open(body)
	return i, payload, err
}

func (s *Store) ListTeams() ([]TeamInfo, error) {
	rows, err := s.db.Query("SELECT id,revision,status,updated_at,goal FROM team_runs ORDER BY updated_at DESC, rowid DESC LIMIT 100")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TeamInfo{}
	for rows.Next() {
		var i TeamInfo
		var goal []byte
		if err := rows.Scan(&i.ID, &i.Revision, &i.Status, &i.UpdatedAt, &goal); err != nil {
			return nil, err
		}
		if i.Goal, err = s.cipher.Open(goal); err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}

// Work may have changed a remote checkout before the process died. Never
// replay something automatically when its outcome is unknown.
func (s *Store) InterruptTeams() error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	_, err := s.db.Exec("UPDATE team_runs SET status='cancelled',revision=revision+1 WHERE status='running'")
	return err
}
