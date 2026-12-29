package app

import (
	"context"
	"errors"
	"sync"
	"time"

	"agentmux/internal/bootstrap"
	"agentmux/internal/hosting"
	"agentmux/internal/store"
)

type setupJob struct {
	id     string
	cancel context.CancelFunc
}
type setupWorkers struct {
	mu     sync.Mutex
	jobs   map[string]setupJob
	closed bool
	wg     sync.WaitGroup
}

func (w *setupWorkers) live(room, id string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	j, ok := w.jobs[room]
	return ok && j.id == id
}
func (w *setupWorkers) pause(room, id string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if j, ok := w.jobs[room]; ok && j.id == id {
		j.cancel()
		return nil
	}
	return errSetupScope
}
func (w *setupWorkers) shutdown() {
	w.mu.Lock()
	w.closed = true
	for _, j := range w.jobs {
		j.cancel()
	}
	w.mu.Unlock()
	w.wg.Wait()
}

func (s *CloudService) startSetup(room, id string) {
	w := &s.core.setups
	w.mu.Lock()
	defer w.mu.Unlock()
	if _, busy := w.jobs[room]; busy || w.closed {
		return
	}
	if w.jobs == nil {
		w.jobs = make(map[string]setupJob)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Minute)
	w.jobs[room] = setupJob{id: id, cancel: cancel}
	w.wg.Add(1)
	go func() {
		defer w.wg.Done()
		defer cancel()
		for ctx.Err() == nil && s.advanceSetup(ctx, room, id) {
		}
		w.mu.Lock()
		delete(w.jobs, room)
		w.mu.Unlock()
		s.core.Emit("rooms:changed", room)
	}()
}

// Re-read under the same per-room lock as chat/settings writes. Persist using
// both room and plugin revisions. Never hold that lock across network I/O.
func (s *CloudService) setupCheckpoint(ctx context.Context, room, id string, change func(*pluginBook) error) error {
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if _, chat := s.core.bossBusy.Load(room); !chat {
			if _, busy := s.core.pluginBusy.LoadOrStore(room, true); !busy {
				break
			}
		}
		select {
		case <-time.After(35 * time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	defer s.core.pluginBusy.Delete(room)
	b, err := NewOrchService(s.core).readBook(room, true)
	if err != nil {
		return err
	}
	f := b.Factory
	if f == nil || f.State.ID != id || f.Project != b.room.ProjectID || f.State.Status != "running" || b.Repo != nil && b.Repo.Project == f.Project {
		return errSetupScope
	}
	if err = change(&b); err != nil {
		return err
	}
	b.Factory.State.Updated = time.Now().UnixMilli()
	var guard store.RoomPluginGuard
	if f.State.Auto && f.AccountID == b.account.Scope.ID {
		guard.AccountRevision = b.account.revision
		guard.ProjectID = b.account.project
	}
	if err = b.persistGuarded(s.core, guard); err != nil {
		return err
	}
	s.core.Emit("rooms:changed", room)
	return nil
}

func (s *CloudService) advanceSetup(ctx context.Context, room, id string) bool {
	var op setupGrant
	if err := s.setupCheckpoint(ctx, room, id, func(b *pluginBook) error {
		op = *b.Factory
		var err error
		if op.Keys, err = s.setupKeys(*b, false); err != nil {
			return err
		}
		if op.State.Done < 0 || op.State.Done >= len(op.State.Steps) {
			return errSetupScope
		}
		b.Factory.Pending = op.State.Steps[op.State.Done] != "check"
		return nil
	}); err != nil {
		return false
	}

	cursor := op.State.Done
	step := op.State.Steps[cursor]
	request, cancel := context.WithTimeout(ctx, 60*time.Second)
	err := s.setupOp()(request, &op, step, op.Pending)
	cancel()

	// Even on cancellation try to record a known response. If this save fails,
	// Pending remains durable, so a restarted worker will only reconcile.
	// A user can ask about progress while this call is in flight. Allow
	// their turn to finish before advancing the shared revision. On shutdown
	// or pause, bound the wait even if the model is still responding.
	if _, chat := s.core.bossBusy.Load(room); chat {
		for ctx.Err() == nil {
			if _, ok := s.core.bossBusy.Load(room); !ok {
				break
			}
			select {
			case <-ctx.Done():
			case <-time.After(100 * time.Millisecond):
			}
		}
	}
	finish, stop := context.WithTimeout(context.Background(), 4*time.Second)
	defer stop()
	again := false
	saved := s.setupCheckpoint(finish, room, id, func(b *pluginBook) error {
		f := b.Factory
		if !f.Pending && step != "check" || f.State.Done != cursor || op.Marker != f.Marker {
			return errSetupScope
		}
		if err != nil {
			f.Pending = op.Pending || errors.Is(err, bootstrap.ErrDataUnknown) || errors.Is(err, bootstrap.ErrGitUnknown) || errors.Is(err, hosting.ErrSetupUnknown)
			f.State.Status = "paused"
			f.State.Error = setupError(&op, err).Error()
			if f.Pending {
				f.State.Status = "unknown"
				f.State.Error = errSetupPending.Error() + " · " + f.State.Error
			} else if ctx.Err() != nil {
				f.State.Error = "初始化已暂停，已建资源仍保留。"
			}
			return nil
		}
		*f = op
		f.State.Done++
		f.Pending = false
		switch {
		case f.State.Done == len(f.State.Steps):
			// A grant may be withdrawn while the final provider request
			// is in flight. Never seal its credentials in a new binding
			// then. Keep the pending checkpoint for reconciliation.
			if f.State.Auto {
				if _, err := s.setupKeys(*b, false); err != nil {
					return err
				}
			}
			f.bind(b)
		case ctx.Err() != nil:
			f.State.Status = "paused"
			f.State.Error = "初始化已暂停，已建资源仍保留。"
		default:
			again = true
		}
		if f.State.Auto {
			f.Keys = SetupKeys{}
		}
		return nil
	})
	return saved == nil && again
}
