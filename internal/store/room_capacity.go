package store

// VisitRoomAssignments streams only live room assignments relevant to the
// requested counts. Closed work in other rooms is never decrypted, and the
// result is independent of the paginated history and chat transcript limits.
// The visitor runs inside a single read snapshot and must not query the DB.
func (s *Store) VisitRoomAssignments(roomID string, visit func(info TeamInfo, payload string) error) error {
	rows, err := s.db.Query(`SELECT t.id, t.room_id, t.status, t.updated_at, t.payload FROM team_runs t
		WHERE t.is_chat=0 AND t.room_id<>''
		AND (t.status IN ('running','queued','scheduled','scheduling','todo')
			OR (t.room_id=? AND t.status IN ('accepted','review','failed')))
		AND EXISTS (SELECT 1 FROM room_messages m
			WHERE m.run_id<>'' AND m.run_id=t.id AND m.room_id=t.room_id)
          ORDER BY t.updated_at DESC,t.rowid DESC`, roomID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var info TeamInfo
		var body []byte
		if err := rows.Scan(&info.ID, &info.RoomID, &info.Status, &info.UpdatedAt, &body); err != nil {
			return err
		}
		payload, err := s.cipher.Open(body)
		if err != nil {
			return err
		}
		if err := visit(info, payload); err != nil {
			return err
		}
	}
	return rows.Err()
}
