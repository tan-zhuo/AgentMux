// Package backup schedules snapshots on the core that owns the database.
// Clients only change the plan or request a run. No job depends on an HTTP
// connection, a foreground window, a user's laptop or a browser timer.
package backup

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"agentmux/internal/store"
)

var (
	ErrBusy         = errors.New("backup: busy")
	ErrInvalid      = errors.New("backup: invalid")
	ErrUnconfigured = errors.New("backup: unconfigured")
	ErrChanged      = errors.New("backup: changed")
	ErrUnavailable  = errors.New("backup: unavailable")
	ErrWrite        = errors.New("backup: write_failed")
	ErrPolicy       = errors.New("backup: policy")
	ErrMissing      = errors.New("backup: missing")
	ErrUnsafe       = errors.New("backup: unsafe")
)

type Plan struct {
	Recipient     string `json:"recipient"`
	Enabled       bool   `json:"enabled"`
	IntervalHours int    `json:"intervalHours"`
	Keep          int    `json:"keep"`
}

func ValidSchedule(hours, keep int) bool {
	return slices.Contains([]int{1, 6, 12, 24, 168}, hours) && keep >= 1 && keep <= 100
}
func (p Plan) valid() bool {
	return ValidSchedule(p.IntervalHours, p.Keep) && len(p.Recipient) <= 128 && store.ValidateRecipient(p.Recipient) == nil
}

type File struct {
	Name      string `json:"name"`
	Bytes     int64  `json:"bytes"`
	CreatedAt int64  `json:"createdAt"`
}

type Key struct {
	Recipient string `json:"recipient"`
	Identity  string `json:"identity"`
}

type Status struct {
	Plan
	Mode        string `json:"mode"`
	Configured  bool   `json:"configured"`
	Directory   string `json:"directory"`
	External    bool   `json:"external"`
	Running     bool   `json:"running"`
	LastSuccess int64  `json:"lastSuccess"`
	LastAttempt int64  `json:"lastAttempt"`
	NextRun     int64  `json:"nextRun"`
	Error       string `json:"error"`
	Files       []File `json:"files"`
}

// Only a public recipient and a bounded catalog live in the policy. Keeping
// the policy outside SQLite also prevents TreeService.SetSetting or portable
// configuration imports from replacing a trusted backup destination/key.
type policy struct {
	Plan
	Version     int
	ID          string
	Directory   string
	LastSuccess int64
	LastAttempt int64
	Error       string
	Files       []File
}

type Manager struct {
	mu                       sync.Mutex
	st                       *store.Store
	directory                string
	external                 bool
	pending                  string
	state                    policy
	policyErr                error
	running, started, closed bool
	ctx                      context.Context
	cancel                   context.CancelFunc
	wg                       sync.WaitGroup
	notify                   func()
	now                      func() time.Time
}

func New(st *store.Store, notify func()) *Manager {
	dir := os.Getenv("AGENTMUX_BACKUP_DIR")
	external := dir != ""
	if !external {
		dir = filepath.Join(st.Dir, "backups")
	}
	if notify == nil {
		notify = func() {}
	}
	ctx, cancel := context.WithCancel(context.Background())
	m := &Manager{st: st, directory: filepath.Clean(dir), external: external, ctx: ctx, cancel: cancel, notify: notify, now: time.Now}
	if external && !filepath.IsAbs(dir) {
		m.policyErr = ErrPolicy
		return m
	}
	m.directory, m.policyErr = filepath.Abs(dir)
	if m.policyErr != nil {
		m.policyErr = ErrPolicy
		return m
	}
	m.state, m.policyErr = m.load()
	return m
}

// A due job runs on startup too, so offline hours don't push every snapshot
// into the future. Only one worker can publish to a profile at a time.
func (m *Manager) Start() {
	m.mu.Lock()
	if m.started || m.closed {
		m.mu.Unlock()
		return
	}
	m.started = true
	m.wg.Add(1)
	m.mu.Unlock()
	go func() {
		defer m.wg.Done()
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			m.checkDue()
			select {
			case <-m.ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

func (m *Manager) Close() {
	m.mu.Lock()
	m.closed = true
	m.cancel()
	m.mu.Unlock()
	m.wg.Wait()
}

func (m *Manager) nextLocked() int64 {
	p := m.state
	if m.policyErr != nil || !p.Enabled || p.ID == "" || m.running {
		return 0
	}
	now := m.now().Unix()
	if p.Error != "" && p.LastAttempt > 0 {
		return min(p.LastAttempt, now) + 300
	}
	if p.LastSuccess == 0 || p.LastSuccess > now {
		return now
	}
	return p.LastSuccess + int64(p.IntervalHours)*3600
}

func (m *Manager) checkDue() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if next := m.nextLocked(); !m.closed && next != 0 && next <= m.now().Unix() {
		m.launchLocked()
	}
}

func (m *Manager) statusLocked() Status {
	p := m.state
	status := Status{Plan: p.Plan, Configured: p.ID != "", Directory: m.directory, External: m.external, Running: m.running,
		LastSuccess: p.LastSuccess, LastAttempt: p.LastAttempt, NextRun: m.nextLocked(), Error: p.Error, Files: append([]File{}, p.Files...)}
	if !status.Configured {
		status.IntervalHours = 24
		status.Keep = 14
	}
	if m.policyErr != nil {
		status.Error = m.policyErr.Error()
	}
	return status
}

func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.statusLocked()
}

// The identity is returned once for the owner to keep offline. Only the
// pending public key is retained. A second setup cannot silently redirect
// the scheduled snapshots to a different recipient.
func (m *Manager) NewKey() (Key, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.policyErr != nil {
		return Key{}, m.policyErr
	}
	if m.closed || m.state.ID != "" {
		return Key{}, ErrChanged
	}
	recipient, identity, err := store.NewRecoveryKey()
	if err != nil {
		return Key{}, ErrUnavailable
	}
	m.pending = recipient
	return Key{recipient, identity}, nil
}

func randomHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func (m *Manager) Configure(plan Plan) (Status, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.policyErr != nil {
		return Status{}, m.policyErr
	}
	if m.running || m.closed {
		return Status{}, ErrBusy
	}
	if !plan.valid() {
		return Status{}, ErrInvalid
	}
	p := m.state
	if p.ID == "" {
		if plan.Recipient != m.pending {
			return Status{}, ErrChanged
		}
		p = policy{Version: 1, ID: randomHex(16), Directory: m.directory}
		if err := m.initializeDir(p); err != nil {
			return Status{}, err
		}
	} else if plan.Recipient != p.Recipient {
		return Status{}, ErrChanged
	}
	enabling := !p.Enabled && plan.Enabled
	p.Plan = plan
	if err := m.save(p); err != nil {
		return Status{}, err
	}
	m.state = p
	m.pending = ""
	if enabling || plan.Enabled && m.nextLocked() <= m.now().Unix() {
		m.launchLocked()
	}
	return m.statusLocked(), nil
}

func (m *Manager) Run() (Status, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.policyErr != nil {
		return Status{}, m.policyErr
	}
	if m.running || m.closed {
		return Status{}, ErrBusy
	}
	if m.state.ID == "" {
		return Status{}, ErrUnconfigured
	}
	m.launchLocked()
	return m.statusLocked(), nil
}

func (m *Manager) launchLocked() {
	m.running = true
	m.state.LastAttempt = m.now().Unix()
	p := m.state
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		m.notify()
		ctx, cancel := context.WithTimeout(m.ctx, 2*time.Hour)
		defer cancel()
		previous := p
		item, err := m.write(ctx, p)
		var retired []File
		if err == nil {
			p.Error = ""
			p.LastSuccess = m.now().Unix()
			p.Files = append([]File{item}, p.Files...)
			if len(p.Files) > p.Keep {
				retired = p.Files[p.Keep:]
				p.Files = p.Files[:p.Keep]
			}
		} else {
			p.Error = err.Error()
		}
		// Commit the catalog before pruning. Disk-full, cancellation or a broken
		// destination can never evict the last successfully published snapshot.
		if saveErr := m.save(p); saveErr != nil {
			// An unregistered file on disk is not an available recovery point.
			p = previous
			p.Error = saveErr.Error()
		} else if len(retired) > 0 {
			if err := m.prune(p, retired); err != nil {
				p.Error = err.Error()
				_ = m.save(p)
			}
		}
		m.mu.Lock()
		m.state = p
		m.running = false
		m.mu.Unlock()
		m.notify()
	}()
}

// Wait is used by the offline CLI with no periodic scheduler running.
func (m *Manager) Wait() Status {
	m.wg.Wait()
	return m.Status()
}
