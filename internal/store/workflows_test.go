package store

import (
	"bytes"
	"errors"
	"fmt"
	"sync"
	"testing"
)

func TestWorkflowCatalogConcurrentSaves(t *testing.T) {
	s := newRoomStore(t)
	if err := s.SaveRoomDirectory(0, "first roster", nil); err != nil {
		t.Fatal(err)
	}
	for rev := range 2 {
		if err := s.SaveWorkflowCatalog(rev, 0, "stale"); !errors.Is(err, ErrRoomDirectoryChanged) {
			t.Fatalf("accepted stale roster at revision %d: %v", rev, err)
		}
		var wg sync.WaitGroup
		results := make([]error, 2)
		values := []string{fmt.Sprintf("private template %d A", rev), fmt.Sprintf("private template %d B", rev)}
		for i := range values {
			wg.Go(func() { results[i] = s.SaveWorkflowCatalog(rev, 1, values[i]) })
		}
		wg.Wait()
		winner := 0
		if results[0] != nil {
			winner = 1
		}
		if results[winner] != nil || !errors.Is(results[1-winner], ErrRoomWorkflowsChanged) {
			t.Fatalf("expected one winner at revision %d, got %v", rev, results)
		}
		if got, text, err := s.RoomWorkflows(); err != nil || got != rev+1 || text != values[winner] {
			t.Fatalf("read after concurrent save: %d %q %v", got, text, err)
		}
	}
	var raw []byte
	if err := s.db.QueryRow("SELECT payload FROM room_workflows WHERE id=1").Scan(&raw); err != nil || len(raw) == 0 || bytes.Contains(raw, []byte("private")) {
		t.Fatalf("workflow payload should be encrypted: %v", err)
	}
}
