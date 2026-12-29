package app

import (
	"agentmux/internal/metrics"
	"context"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"agentmux/internal/sshx"
	"agentmux/internal/store"
)

func TestFleetDisconnectedStaysDisconnected(t *testing.T) {
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	c, err := NewCore()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Shutdown)
	s, err := c.Store.SaveServer(store.ServerInput{Kind: store.KindSSH, Name: "offline", Host: "unreachable.invalid", Username: "test", AuthType: store.AuthAgent})
	if err != nil {
		t.Fatal(err)
	}
	// A nil resolver ensures even an attempt to dial fails the test.
	pool := sshx.NewPool(nil, 0, nil)
	defer pool.Stop()
	m := NewMetricsService(&Core{Store: c.Store, Pool: pool})
	rows, err := m.Fleet([]string{s.ID, "missing"})
	if err != nil || len(rows) != 2 || rows[0].ServerID != s.ID || rows[0].CPU != nil || rows[1].Memory != nil {
		t.Fatalf("unexpected fleet data: %#v %v", rows, err)
	}
	if _, err := m.Fleet(make([]string, 7)); err == nil {
		t.Fatal("unbounded batch")
	}
}

func TestFleetOneProbePerHostAcrossPanels(t *testing.T) {
	m := NewMetricsService(&Core{})
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	var active, peak, calls atomic.Int32
	gate := make(chan struct{})
	entered := make(chan string, 18)
	measure := func(ctx context.Context, id string) metrics.FleetSample {
		calls.Add(1)
		n := active.Add(1)
		defer active.Add(-1)
		for old := peak.Load(); n > old && !peak.CompareAndSwap(old, n); old = peak.Load() {
		}
		entered <- id
		select {
		case <-gate:
		case <-ctx.Done():
		}
		return metrics.FleetSample{ServerID: id, Cores: 3}
	}
	var probes []*fleetProbe
	for i := range 16 {
		id := strconv.Itoa(i)
		probe := m.probe(ctx, id, measure)
		if probe != m.probe(ctx, id, measure) {
			t.Fatal("concurrent viewers started duplicate probes")
		}
		probes = append(probes, probe)
	}
	for range fleetLimit {
		select {
		case <-entered:
		case <-ctx.Done():
			t.Fatal("workers failed to start")
		}
	}
	close(gate)
	for _, p := range probes {
		select {
		case <-p.done:
			if p.result.Cores != 3 {
				t.Fatal("lost reading")
			}
		case <-ctx.Done():
			t.Fatal("queued probe did not complete")
		}
	}
	if peak.Load() != fleetLimit || calls.Load() != 16 {
		t.Fatalf("%d active, %d samples", peak.Load(), calls.Load())
	}
	next := m.fleetBatch(ctx, []string{"0", "0"}, measure)
	if calls.Load() != 17 || len(next) != 2 || next[1].Cores != 3 {
		t.Fatal("did not retire a previous sample or coalesce duplicate IDs")
	}
}

func TestFleetTimeoutRetainsCompletedSiblings(t *testing.T) {
	m := NewMetricsService(&Core{})
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	unblock := make(chan struct{})
	defer close(unblock)
	entered := make(chan struct{})
	completed := make(chan struct{})
	collect := func(_ context.Context, id string) metrics.FleetSample {
		if id == "blocked" {
			close(entered)
			<-unblock
		} else {
			close(completed)
		}
		return metrics.FleetSample{ServerID: id, Cores: 4}
	}
	done := make(chan []metrics.FleetSample, 1)
	go func() { done <- m.fleetBatch(ctx, []string{"blocked", "ready"}, collect) }()
	select {
	case <-entered:
	case <-time.After(time.Second):
		t.Fatal("blocked probe was not started")
	}
	// The slow probe must stay reserved while its OS call is still blocked.
	slow := m.probe(ctx, "blocked", collect)
	select {
	case <-completed:
	case <-time.After(time.Second):
		t.Fatal("sibling failed to finish")
	}
	m.fleetMu.Lock()
	p := m.fleet["ready"]
	m.fleetMu.Unlock()
	if p != nil {
		select {
		case <-p.done:
		case <-time.After(time.Second):
			t.Fatal("sibling result missing")
		}
	}
	cancel()
	select {
	case rows := <-done:
		if rows[0].Cores != 0 || rows[0].ServerID != "blocked" || rows[1].Cores != 4 {
			t.Fatalf("bad partial result: %#v", rows)
		}
	case <-time.After(time.Second):
		t.Fatal("timeout blocked waiting for an OS call")
	}
	if m.probe(t.Context(), "blocked", collect) != slow {
		t.Fatal("blocked probe duplicated")
	}
}

func TestFleetThousandOfflineHostsStayPassive(t *testing.T) {
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	c, err := NewCore()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Shutdown)
	pool := sshx.NewPool(nil, 0, nil)
	defer pool.Stop()
	core := &Core{Store: c.Store, Pool: pool}
	for i := range 1001 {
		_, err := c.Store.SaveServer(store.ServerInput{Kind: store.KindSSH, Name: strconv.Itoa(i), Host: "offline.invalid", Username: "test", AuthType: store.AuthAgent})
		if err != nil {
			t.Fatal(err)
		}
	}
	status, err := NewServerService(core).Connections()
	if err != nil || len(status) != 1001 {
		t.Fatalf("connection snapshot: %d, %v", len(status), err)
	}
	m := NewMetricsService(core)
	for i := 0; i < len(status); i += fleetLimit {
		var ids []string
		for _, host := range status[i:min(i+fleetLimit, len(status))] {
			if host.Connected || host.Leases > 0 {
				t.Fatal("sampler created a connection")
			}
			ids = append(ids, host.ServerID)
		}
		rows, err := m.Fleet(ids)
		if err != nil || len(rows) != len(ids) {
			t.Fatalf("bad batch: %v, %v", rows, err)
		}
		for j, row := range rows {
			if row.ServerID != ids[j] || row.Memory != nil || row.CPU != nil || row.Disk != nil || row.Load != nil {
				t.Fatal("offline reading presented as a measurement")
			}
		}
	}
}
