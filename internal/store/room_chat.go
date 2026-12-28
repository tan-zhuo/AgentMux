package store

// HasRoomRun distinguishes live messages from archived team records. Deleting
// a group removes its messages but retains its runs, even if the ID is reused.
func (s *Store) HasRoomRun(roomID, runID string) (bool, error) {
	var linked bool
	err := s.db.QueryRow(`SELECT EXISTS (
		SELECT 1 FROM room_messages WHERE room_id=? AND run_id=? AND run_id<>''
	)`, roomID, runID).Scan(&linked)
	return linked, err
}
