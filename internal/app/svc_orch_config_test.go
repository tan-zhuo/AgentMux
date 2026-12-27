package app

import (
	"testing"
	"time"

	"agentmux/internal/store"

	"github.com/zalando/go-keyring"
)

// Unlike launching a goal, toggling orchestration only changes a shared
// server setting. Reopen SQLite between steps to catch UI-only toggles.
func TestOrchestrationSwitchPersistence(t *testing.T) {
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	keyring.MockInit()
	check := func(want, next OrchConfig, toggle bool) {
		t.Helper()
		db, err := store.Open()
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		svc := NewOrchService(&Core{Store: db})
		if got := svc.Config(); got != want {
			t.Fatalf("config after reopen = %+v, want %+v", got, want)
		}
		if runs, err := svc.TeamRuns(); err != nil || len(runs) != 0 {
			t.Fatalf("unexpected team runs after switch: %v, %v", runs, err)
		}
		if runs, err := svc.Runs(10); err != nil || len(runs) != 0 {
			t.Fatalf("unexpected automation runs after switch: %v, %v", runs, err)
		}
		if !toggle {
			return
		}
		if got, err := svc.SaveConfig(next); err != nil || got != next {
			t.Fatalf("saving %+v: got %+v, %v", next, got, err)
		}
	}
	off, on := OrchConfig{}, OrchConfig{Enabled: true}
	check(off, on, true)
	check(on, off, true)
	check(off, off, false)
}

// An explicit shutdown must cancel team planning without clearing the user's
// patrol interval. No worker, model, scheduler or network service is started.
func TestOrchestrationDisableCancelsPlanning(t *testing.T) {
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	keyring.MockInit()
	db, err := store.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	svc := NewOrchService(&Core{Store: db})
	cfg := OrchConfig{Enabled: true, PatrolMinutes: 15}
	if _, err := svc.SaveConfig(cfg); err != nil {
		t.Fatal(err)
	}
	ctx, release, err := svc.core.teams.begin("planning", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	cfg.Enabled = false
	if got, err := svc.SaveConfig(cfg); err != nil || got != cfg {
		t.Fatalf("disabling: got %+v, %v", got, err)
	}
	if ctx.Err() == nil {
		t.Fatal("team planning continued after orchestration was turned off")
	}
}
