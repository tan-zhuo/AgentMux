package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agentmux/internal/app"
	"agentmux/internal/backup"
	"agentmux/internal/store"
	"agentmux/internal/webserve"
	"github.com/zalando/go-keyring"
)

func TestBackupCLIRecoversToIndependentCore(t *testing.T) {
	keyring.MockInit()
	base := t.TempDir()
	dir := filepath.Join(base, "old")
	t.Setenv("AGENTMUX_DATA_DIR", dir)
	t.Setenv("AGENTMUX_TOKEN", "")
	t.Setenv("AGENTMUX_BACKUP_DIR", "")
	core, err := app.NewCore()
	if err != nil {
		t.Fatal(err)
	}
	defer core.Shutdown()
	oldToken, err := webserve.LoadOrCreateToken(dir)
	if err != nil {
		t.Fatal(err)
	}
	svc := app.NewOrchService(core)
	if _, err := svc.RoomPost("all", "durable team handoff"); err != nil {
		t.Fatal(err)
	}
	if err := core.Store.SetSetting("orch.enabled", "1"); err != nil {
		t.Fatal(err)
	}
	if err := core.Store.SetSetting("serve.enabled", "1"); err != nil {
		t.Fatal(err)
	}
	if other, err := app.NewCore(); err == nil {
		other.Shutdown()
		t.Fatal("second live scheduler accepted")
	}
	var out bytes.Buffer
	run := func(args ...string) error { out.Reset(); return backupCommand(t.Context(), args, &out) }
	key := filepath.Join(base, "recovery.key")
	if err = run("init", "--key-file", key); err == nil {
		t.Fatal("CLI could interrupt a live server")
	}
	core.Shutdown()
	if err = run("init", "--key-file", filepath.Join(dir, "key")); err == nil {
		t.Fatal("key stored with database")
	}
	if err = run("init", "--key-file", key, "--keep", "2"); err != nil {
		t.Fatal(err)
	}
	var written backup.File
	if err = json.Unmarshal(out.Bytes(), &written); err != nil || written.Bytes <= 0 || strings.Contains(out.String(), "AGE-SECRET-KEY") {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "backups", written.Name)
	if err = run("now"); err != nil {
		t.Fatal(err)
	}
	if err = run("verify", "--file", path, "--key-file", key); err != nil {
		t.Fatal(err)
	}
	var counts store.BackupInfo
	if err = json.Unmarshal(out.Bytes(), &counts); err != nil || counts.Messages != 1 {
		t.Fatal(counts, err)
	}
	if err = run("restore", "--file", path, "--key-file", key, "--dest", dir); err == nil {
		t.Fatal("existing profile replaced")
	}
	bootstrap := func(dest, source string) error {
		return run("bootstrap", "--file", source, "--key-file", key, "--dest", dest)
	}
	if err = bootstrap(t.TempDir(), path); err == nil {
		t.Fatal("empty mount accepted as a working profile")
	}
	boot := filepath.Join(base, "standby")
	if err = bootstrap(boot, path); err != nil {
		t.Fatal(err)
	}
	if err = bootstrap(boot, path+".unavailable"); err != nil || !strings.Contains(out.String(), "skipped") {
		t.Fatal("pre-start hook touched an initialized database", err)
	}
	if fi, err := os.Stat(filepath.Join(boot, "agentmux.db")); err != nil || fi.Size() < 512 {
		t.Fatal("missing database after bootstrap", err)
	}
	newDir := filepath.Join(base, "new")
	keyring.MockInit()
	if err = run("restore", "--file", path, "--key-file", key, "--dest", newDir); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AGENTMUX_DATA_DIR", newDir)
	restored, err := app.NewCore()
	if err != nil {
		t.Fatal(err)
	}
	defer restored.Shutdown()
	token, err := webserve.LoadOrCreateToken(newDir)
	if err != nil || token == oldToken {
		t.Fatal("API credentials carried over", err)
	}
	history, err := app.NewOrchService(restored).RoomMessages("all", 0)
	if err != nil || len(history) != 1 || history[0].Text != "durable team handoff" {
		t.Fatal("missing restored record", err)
	}
	if app.NewOrchService(restored).Config().Enabled || restored.Store.GetSetting("serve.enabled", "") == "1" || app.NewBackupService(restored, true).Status().Configured {
		t.Fatal("automation silently resumed")
	}
}
