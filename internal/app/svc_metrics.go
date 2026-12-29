package app

import (
	"context"
	"errors"
	"sync"
	"time"

	"agentmux/internal/metrics"
	"agentmux/internal/sshx"
	"agentmux/internal/store"
)

// MetricsService reads host vitals on demand.
//
// There is no background ticker: the panel polls while it is open and stops
// when it is closed. A monitoring feature that keeps hammering fifty servers
// after you navigate away is a cost with no reader.
type MetricsService struct {
	core *Core

	hwMu sync.Mutex
	hw   map[string]metrics.Hardware

	// A desktop renderer and multiple browsers may view the same fleet.
	// Share active probes only, never cache results across a reconnect.
	fleetMu    sync.Mutex
	fleet      map[string]*fleetProbe
	fleetSlots chan struct{}
}

// NewMetricsService binds a metrics service to the core.
func NewMetricsService(c *Core) *MetricsService {
	return &MetricsService{core: c, hw: map[string]metrics.Hardware{}, fleet: make(map[string]*fleetProbe), fleetSlots: make(chan struct{}, fleetLimit)}
}

// ServiceName identifies the service in Wails logs.
func (m *MetricsService) ServiceName() string { return "MetricsService" }

// Sample reads one set of vitals from a server.
func (m *MetricsService) Sample(serverID string) metrics.Sample {
	return m.collect(serverID, time.Now().Unix())
}

// collect asks in whichever shell dialect the host speaks.
func (m *MetricsService) collect(serverID string, at int64) metrics.Sample {
	if m.core.IsWinHost(serverID) {
		return metrics.CollectWindows(m.core.Run, serverID, at)
	}
	if m.core.IsDarwinHost(serverID) {
		return metrics.CollectDarwin(m.core.Run, serverID, at)
	}
	return metrics.Collect(m.core.Run, serverID, at)
}

// Hardware reads what a server is made of: CPU model, memory modules, physical
// drives and graphics adapters. The answer cannot change while a box stays up,
// so a good reading is kept for the rest of the session; a failed one is not,
// so a host that was offline is asked again next time the panel opens.
func (m *MetricsService) Hardware(serverID string) metrics.Hardware {
	m.hwMu.Lock()
	if h, ok := m.hw[serverID]; ok {
		m.hwMu.Unlock()
		return h
	}
	m.hwMu.Unlock()

	var h metrics.Hardware
	switch {
	case m.core.IsWinHost(serverID):
		h = metrics.CollectWindowsHardware(m.core.Run, serverID)
	case m.core.IsDarwinHost(serverID):
		h = metrics.CollectDarwinHardware(m.core.Run, serverID)
	default:
		h = metrics.CollectHardware(m.core.Run, serverID)
	}
	if h.OK {
		m.hwMu.Lock()
		m.hw[serverID] = h
		m.hwMu.Unlock()
	}
	return h
}

// SampleMany reads several servers concurrently, for an overview across a fleet.
func (m *MetricsService) SampleMany(serverIDs []string) []metrics.Sample {
	out := make([]metrics.Sample, len(serverIDs))
	work := make(chan int)
	var workers sync.WaitGroup
	now := time.Now().Unix()
	for range min(len(serverIDs), fleetLimit) {
		workers.Go(func() {
			for i := range work {
				out[i] = m.collect(serverIDs[i], now)
			}
		})
	}
	for i := range serverIDs {
		work <- i
	}
	close(work)
	workers.Wait()
	return out
}

const (
	fleetLimit   = 6
	fleetTimeout = 8 * time.Second
)

type fleetRunner func(id, cmd string) (sshx.ExecResult, error)

func (r fleetRunner) Exec(id, cmd string) (sshx.ExecResult, error) { return r(id, cmd) }

// No passive probe is allowed to resolve credentials, connect a host,
// or run forever waiting for a stalled local or remote command.
func (m *MetricsService) sampleFleet(ctx context.Context, id string) metrics.FleetSample {
	empty := metrics.FleetSample{ServerID: id}
	s, err := m.core.Store.GetServer(id)
	if err != nil || ctx.Err() != nil {
		return empty
	}
	windows := s.Kind == store.KindLocalWin || s.Kind == store.KindSSHWin
	var run fleetRunner
	switch s.Kind {
	case store.KindLocal:
		run = func(id, cmd string) (sshx.ExecResult, error) {
			return m.core.Local.ExecInput(ctx, id, cmd, "")
		}
	case store.KindLocalWin:
		run = func(id, cmd string) (sshx.ExecResult, error) {
			return m.core.NativeLocal.ExecContext(ctx, id, cmd)
		}
	case store.KindSSH, store.KindSSHWin:
		run = func(id, cmd string) (sshx.ExecResult, error) {
			if windows {
				cmd = sshx.PowerShellCommand(cmd)
			}
			return m.core.Pool.ExecConnected(ctx, id, cmd)
		}
	default:
		return empty
	}
	return metrics.CollectFleet(run, id, windows)
}

type fleetProbe struct {
	done   chan struct{}
	result metrics.FleetSample
}

// Sharing is bounded both by server ID and by the service-wide slot limit.
// A caller with a slow connection cannot hold up the next batch forever,
// even if the platform itself is blocked opening a session.
func (m *MetricsService) probe(ctx context.Context, id string, collect func(context.Context, string) metrics.FleetSample) *fleetProbe {
	m.fleetMu.Lock()
	defer m.fleetMu.Unlock()
	if pending := m.fleet[id]; pending != nil {
		return pending
	}
	p := &fleetProbe{done: make(chan struct{}), result: metrics.FleetSample{ServerID: id}}
	m.fleet[id] = p
	go func() {
		defer func() {
			m.fleetMu.Lock()
			delete(m.fleet, id)
			close(p.done)
			m.fleetMu.Unlock()
		}()
		select {
		case m.fleetSlots <- struct{}{}:
			defer func() { <-m.fleetSlots }()
		case <-ctx.Done():
			return
		}
		if ctx.Err() == nil {
			result := collect(ctx, id)
			if ctx.Err() == nil {
				p.result = result
			}
		}
	}()
	return p
}

// Fleet is called in small batches, only while the hosts page is visible.
func (m *MetricsService) Fleet(ids []string) ([]metrics.FleetSample, error) {
	if len(ids) > fleetLimit {
		return nil, errors.New("too many hosts per sample")
	}
	ctx, cancel := context.WithTimeout(context.Background(), fleetTimeout)
	defer cancel()
	return m.fleetBatch(ctx, ids, m.sampleFleet), nil
}

func (m *MetricsService) fleetBatch(ctx context.Context, ids []string, collect func(context.Context, string) metrics.FleetSample) []metrics.FleetSample {
	out := make([]metrics.FleetSample, len(ids))
	active := make(map[string]*fleetProbe, len(ids))
	for _, id := range ids {
		if active[id] == nil {
			active[id] = m.probe(ctx, id, collect)
		}
	}
	for i, id := range ids {
		p := active[id]
		out[i].ServerID = id
		select {
		case <-p.done:
			out[i] = p.result
		case <-ctx.Done():
			// Keep completed siblings if another host used the entire deadline.
			select {
			case <-p.done:
				out[i] = p.result
			default:
			}
		}
	}
	return out
}
