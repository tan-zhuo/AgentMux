package store

// RoomProgress counts work orders, never attempts, chat replies or milestones.
// Only projected statuses are needed; don't open task payloads, goals or logs.
type RoomProgress struct {
	Queued   int `json:"queued"`
	Running  int `json:"running"`
	Review   int `json:"review"`
	Blocked  int `json:"blocked"`
	Accepted int `json:"accepted"`
}

func (s *Store) RoomProgress(room string) (RoomProgress, error) {
	var p RoomProgress
	// Match only work still attached to a message in the selected room. A
	// recreated room must not inherit runs detached when its namesake was removed.
	// Both the message link and the run's own scope must agree.
	err := s.db.QueryRow(`SELECT
		COUNT(*) FILTER(WHERE status IN ('todo','scheduling','queued','scheduled')),
		COUNT(*) FILTER(WHERE status='running'),
		COUNT(*) FILTER(WHERE status='review'),
		COUNT(*) FILTER(WHERE status='failed'),
		COUNT(*) FILTER(WHERE status='accepted')
		FROM team_runs t
		WHERE t.room_id=? AND t.is_chat=0 AND EXISTS (
			SELECT 1 FROM room_messages m WHERE m.run_id<>'' AND m.run_id=t.id AND m.room_id=t.room_id
		)`, room).Scan(&p.Queued, &p.Running, &p.Review, &p.Blocked, &p.Accepted)
	return p, err
}
