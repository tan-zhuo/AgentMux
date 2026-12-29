package backup

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"agentmux/internal/store"
	"github.com/zalando/go-keyring"
)

func testStore(t *testing.T) *store.Store {
	t.Helper()
	keyring.MockInit()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	t.Setenv("AGENTMUX_BACKUP_DIR", "")
	st, err := store.Open()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if _, err := st.PostRoomMessage(0, "all", "yesterday's approved report"); err != nil {
		t.Fatal(err)
	}
	return st
}

func setup(t *testing.T, m *Manager) Key {
	t.Helper()
	pair, err := m.NewKey()
	if err != nil {
		t.Fatal(err)
	}
	p := Plan{Recipient: pair.Recipient, IntervalHours: 1, Keep: 2, Enabled: true}
	if s, err := m.Configure(p); err != nil || !s.Running {
		t.Fatal(s, err)
	}
	return pair
}

func complete(t *testing.T, m *Manager, n int) Status {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for {
		s := m.Status()
		if !s.Running && len(s.Files) == n && s.Error == "" {
			return s
		}
		if time.Now().After(deadline) || !s.Running && s.Error != "" {
			t.Fatal("job failed or missing", s)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestScheduledBackupCatchupAndRetention(t *testing.T) {
	st := testStore(t)
	when := time.Now().Truncate(time.Second)
	now := func() time.Time { return when }
	m := New(st, nil)
	defer m.Close()
	m.now = now
	key := setup(t, m)
	first := complete(t, m, 1)
	if first.NextRun != when.Unix()+3600 || first.LastSuccess != when.Unix() {
		t.Fatal(first)
	}
	sentinel := filepath.Join(first.Directory, "unrelated.age")
	if err := os.WriteFile(sentinel, []byte("other profile"), 0600); err != nil {
		t.Fatal(err)
	}
	when = when.Add(3599 * time.Second)
	m.checkDue()
	if m.Status().Running {
		t.Fatal("early run")
	}
	when = when.Add(1 * time.Second)
	m.checkDue()
	second := complete(t, m, 2)
	m.Close()
	if _, err := st.PostRoomMessage(0, "all", "commit before offline period"); err != nil {
		t.Fatal(err)
	}
	when = when.Add(3 * time.Hour)
	fresh := New(st, nil)
	fresh.now = now
	fresh.Start()
	defer fresh.Close()
	deadline := time.Now().Add(30 * time.Second)
	for fresh.Status().LastSuccess != when.Unix() {
		if time.Now().After(deadline) {
			t.Fatal(fresh.Status())
		}
		time.Sleep(10 * time.Millisecond)
	}
	final := complete(t, fresh, 2)
	if final.Files[1] != second.Files[0] {
		t.Fatal("wrong retention order", final)
	}
	if _, err := os.Stat(filepath.Join(final.Directory, first.Files[0].Name)); !os.IsNotExist(err) {
		t.Fatal("not pruned", err)
	}
	if _, err := os.Stat(sentinel); err != nil {
		t.Fatal("unrelated file pruned", err)
	}
	policyBytes, err := os.ReadFile(filepath.Join(st.Dir, policyName))
	if err != nil || bytes.Contains(policyBytes, []byte(key.Identity)) {
		t.Fatal("private recovery key leaked", err)
	}
	raw, _ := json.Marshal(final)
	if bytes.Contains(raw, []byte(key.Identity)) {
		t.Fatal("private key in status")
	}
	var file bytes.Buffer
	for int64(file.Len()) < final.Files[0].Bytes {
		part, err := fresh.Read(final.Files[0].Name, int64(file.Len()))
		if err != nil {
			t.Fatal(err)
		}
		data, err := base64.StdEncoding.DecodeString(part)
		if err != nil || len(data) == 0 || len(data) > ReadSize {
			t.Fatal(err)
		}
		file.Write(data)
	}
	if bytes.Contains(file.Bytes(), []byte("approved report")) {
		t.Fatal("plaintext in backup")
	}
	info, err := store.VerifyBackup(t.Context(), &file, key.Identity)
	if err != nil || info.Messages != 2 {
		t.Fatal(info, err)
	}
	plan := final.Plan
	plan.Enabled = false
	if s, err := fresh.Configure(plan); err != nil || s.NextRun != 0 {
		t.Fatal(s, err)
	}
}

func TestBackupLostMountDoesNotPruneOrRedirect(t *testing.T) {
	st := testStore(t)
	dir := t.TempDir()
	t.Setenv("AGENTMUX_BACKUP_DIR", dir)
	m := New(st, nil)
	defer m.Close()
	setup(t, m)
	s := complete(t, m, 1)
	policy := s.Plan
	policy.Keep = 1
	if _, err := m.Configure(policy); err != nil {
		t.Fatal(err)
	}
	parked := filepath.Join(dir, "hidden-marker")
	sentinel := filepath.Join(dir, marker(m.state))
	if err := os.Rename(sentinel, parked); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Run(); err != nil {
		t.Fatal(err)
	}
	after := m.Wait()
	if after.Error != ErrUnavailable.Error() || after.Files[0] != s.Files[0] || after.LastSuccess != s.LastSuccess || after.NextRun != after.LastAttempt+300 {
		t.Fatal(after)
	}
	if _, err := os.Stat(filepath.Join(dir, s.Files[0].Name)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(st.Dir, "backups")); !os.IsNotExist(err) {
		t.Fatal("fell back to local disk")
	}
	if err := os.Rename(parked, sentinel); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Run(); err != nil {
		t.Fatal(err)
	}
	complete(t, m, 1)
	m.Close()
	t.Setenv("AGENTMUX_BACKUP_DIR", "")
	another := New(st, nil)
	defer another.Close()
	if _, err := another.Run(); !errors.Is(err, ErrPolicy) {
		t.Fatal("redirected", err)
	}
}

func TestBackupPinsRecipientAndOnlyExposesManagedFiles(t *testing.T) {
	st := testStore(t)
	m := New(st, nil)
	defer m.Close()
	if _, err := m.Run(); !errors.Is(err, ErrUnconfigured) {
		t.Fatal(err)
	}
	stale, err := m.NewKey()
	if err != nil {
		t.Fatal(err)
	}
	setup(t, m)
	s := complete(t, m, 1)
	p := s.Plan
	p.Recipient = stale.Recipient
	if _, err := m.Configure(p); !errors.Is(err, ErrChanged) {
		t.Fatal("replaced key", err)
	}
	if _, err := m.NewKey(); !errors.Is(err, ErrChanged) {
		t.Fatal(err)
	}
	for _, bad := range []int{0, 2, 48, 169} {
		p = s.Plan
		p.IntervalHours = bad
		if _, err := m.Configure(p); !errors.Is(err, ErrInvalid) {
			t.Fatal(err)
		}
	}
	name := s.Files[0].Name
	for _, bad := range []string{"../agentmux.db", "master.key", strings.ToUpper(name), "amx-" + randomHex(16) + name[36:]} {
		if _, err := m.Read(bad, 0); err == nil {
			t.Fatal("returned unlisted file", bad)
		}
	}
	for _, bad := range []int64{-1, s.Files[0].Bytes} {
		if _, err := m.Read(name, bad); !errors.Is(err, ErrInvalid) {
			t.Fatal(err)
		}
	}
	file := filepath.Join(s.Directory, name)
	if err := os.Rename(file, file+".moved"); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Read(name, 0); !errors.Is(err, ErrMissing) {
		t.Fatal(err)
	}
	if err := os.Symlink(file+".moved", file); err == nil {
		if _, err := m.Read(name, 0); !errors.Is(err, ErrUnsafe) {
			t.Fatal("symlink followed", err)
		}
	}
}

func TestBackupOneJobAndControlledShutdown(t *testing.T) {
	st := testStore(t)
	ready, release := make(chan struct{}), make(chan struct{})
	var gate sync.Once
	m := New(st, func() { gate.Do(func() { close(ready); <-release }) })
	setup(t, m)
	<-ready
	if _, err := m.Run(); !errors.Is(err, ErrBusy) {
		t.Fatal(err)
	}
	if _, err := m.Configure(m.Status().Plan); !errors.Is(err, ErrBusy) {
		t.Fatal(err)
	}
	m.cancel()
	close(release)
	m.Close()
	if s := m.Status(); s.Running || s.LastSuccess > 0 || len(s.Files) > 0 || s.Error == "" {
		t.Fatal(s)
	}
	if files, err := os.ReadDir(m.directory); err != nil || len(files) != 0 {
		t.Fatal(files, err)
	}
}

func TestBackupDamagedPolicyFailsClosed(t *testing.T) {
	st := testStore(t)
	if err := os.WriteFile(filepath.Join(st.Dir, policyName), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	m := New(st, nil)
	defer m.Close()
	if _, err := m.NewKey(); !errors.Is(err, ErrPolicy) {
		t.Fatal(err)
	}
	if m.Status().Error != ErrPolicy.Error() {
		t.Fatal(m.Status())
	}
}

func TestBackupCatalogWriteFailureKeepsLastGoodCopy(t *testing.T) {
	st := testStore(t)
	m := New(st, nil)
	defer m.Close()
	setup(t, m)
	first := complete(t, m, 1)
	p := first.Plan
	p.Keep = 1
	if _, err := m.Configure(p); err != nil {
		t.Fatal(err)
	}
	// A rename onto a directory must fail even when tests run as root.
	path := filepath.Join(st.Dir, policyName)
	if err := os.Rename(path, path+".original"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Run(); err != nil {
		t.Fatal(err)
	}
	after := m.Wait()
	if after.Error != ErrPolicy.Error() || len(after.Files) != 1 || after.Files[0] != first.Files[0] || after.LastSuccess != first.LastSuccess {
		t.Fatal(after)
	}
	if _, err := m.Read(first.Files[0].Name, 0); err != nil {
		t.Fatal(err)
	}
}
