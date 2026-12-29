package sshx

import (
	"testing"
	"time"
)

func TestConnectedLeasesNonBlocking(t *testing.T) {
	p, _ := inputPool(t)
	l, err := p.Acquire("host")
	if err != nil {
		t.Fatal(err)
	}
	blocked := p.slotFor("blocked")
	blocked.mu.Lock()
	defer blocked.mu.Unlock()
	result := make(chan map[string]int, 1)
	go func() { result <- p.ConnectedLeases() }()
	select {
	case live := <-result:
		if len(live) != 1 || live["host"] != 1 {
			t.Fatalf("unexpected live connections: %v", live)
		}
	case <-time.After(time.Second):
		t.Fatal("snapshot blocked behind host operation")
	}
	l.Release()
	if n, ok := p.ConnectedLeases()["host"]; !ok || n != 0 {
		t.Fatal("idle live connection disappeared")
	}
	p.Disconnect("host")
	if len(p.ConnectedLeases()) != 0 {
		t.Fatal("disconnected host remained live")
	}
}

func TestLateReleaseCannotChangeReconnectedHost(t *testing.T) {
	p, _ := inputPool(t)
	old, err := p.Acquire("host")
	if err != nil {
		t.Fatal(err)
	}
	p.Disconnect("host")
	next, _ := inputPool(t)
	sl := p.slotFor("host")
	sl.client = next.slotFor("host").client
	current, err := p.Acquire("host")
	if err != nil {
		t.Fatal(err)
	}
	defer current.Release()
	old.Release()
	if p.ConnectedLeases()["host"] != 1 || p.ActiveRefs("host") != 1 {
		t.Fatal("old client released the replacement's active lease")
	}
}
