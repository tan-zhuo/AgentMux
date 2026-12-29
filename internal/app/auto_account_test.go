package app

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func accountTestInputs() (AutoSetup, SetupKeys) {
	return AutoSetup{Provider: "github", Owner: "acme-labs", Team: "team_design", Org: "org-fixture", Region: "aws-us-east-2", Zone: strings.Repeat("a", 32), Root: "apps.example.com", Preview: true},
		SetupKeys{Git: "account-git-cc89", Vercel: "account-host-7af4", Neon: "account-data-a366", Cloudflare: "account-dns-1add"}
}

// Tests use real encrypted room storage and substitute only the cloud operations.
func enableTestAccount(t *testing.T, s *CloudService) LaunchState {
	t.Helper()
	scope, keys := accountTestInputs()
	before, err := s.LaunchOptions("all")
	if err != nil {
		t.Fatal(err)
	}
	checks := 0
	s.provision = func(_ context.Context, f *setupGrant, step string, reconcile bool) error {
		checks++
		if step != "check" || reconcile || f.Keys != keys || !strings.HasPrefix(f.State.Spec.Repository, scope.Owner+"/am-check-") || f.State.Spec.Domain != f.slug()+"."+scope.Root {
			t.Fatal("authorization must only probe the approved scope")
		}
		return nil
	}
	state, err := s.AutoAuthorize("all", before.Revision, "", scope, keys, scope.Owner)
	if err != nil || state.AutoSetup == nil || !roomUUID(state.AutoSetup.ID) || checks != 1 {
		t.Fatal("grant", err)
	}
	scope.ID = state.AutoSetup.ID
	if *state.AutoSetup != scope {
		t.Fatal("incorrect public scope")
	}
	return state
}

func TestAutoAccountRestartAndChatIsolation(t *testing.T) {
	x := newSetupTest(t)
	once := x.arm(t)
	st := enableTestAccount(t, x.s)
	if st.Setup == nil || st.Setup.ID != once.Setup.ID || st.Setup.Status != "armed" {
		t.Fatal("single-use grant changed")
	}
	_, keys := accountTestInputs()
	if err := x.s.core.Store.Close(); err != nil {
		t.Fatal(err)
	}
	dir, err := store.AppDir()
	if err != nil {
		t.Fatal(err)
	}
	db, err := os.ReadFile(filepath.Join(dir, "agentmux.db"))
	if err != nil || len(db) == 0 || keys.contains(string(db)) {
		t.Fatal("account was not sealed", err)
	}
	x.open(t)
	s := x.s
	orch := NewOrchService(s.core)
	a, err := orch.readAutoAccount()
	if err != nil || a.Keys != keys || a.Scope != *st.AutoSetup {
		t.Fatal("account did not survive restart", err)
	}
	b, err := orch.readBook("all", true)
	if err != nil {
		t.Fatal(err)
	}
	boss, err := s.BossOptions("all")
	if err != nil || boss.AutoSetup == nil || *boss.AutoSetup != a.Scope {
		t.Fatal("scope missing from chat", err)
	}
	data, err := json.Marshal([]any{boss, st, b.public(), s.state(b), s.options(b), s.setupOptions(b)})
	if err != nil || keys.contains(string(data)) {
		t.Fatal("account secret in public state")
	}
	turns := 0
	s.bossTurn = func(_ context.Context, _ pluginBook, _, _, system, input string) (string, error) {
		turns++
		for _, hidden := range append(keys.list(), a.Scope.ID, a.Scope.Owner, a.Scope.Team, a.Scope.Org, a.Scope.Zone, a.Scope.Root) {
			if strings.Contains(input+system, hidden) {
				t.Fatal("account settings sent to model")
			}
		}
		return `{"reply":"收到。","hires":[]}`, nil
	}
	for _, secret := range keys.list() {
		if _, err := s.BossSpeak("all", boss.Revision, "", "这是一条测试消息 "+secret); err == nil {
			t.Fatal("account credential accepted in ordinary chat")
		}
	}
	if turns != 0 {
		t.Fatal("blocked chat reached the model")
	}
	turn, err := s.BossSpeak("all", boss.Revision, "", "早上好")
	if err != nil || turns != 1 || turn.State.Setup == nil || turn.State.Setup.ID != once.Setup.ID {
		t.Fatal("ordinary chat", err)
	}
	_, body, err := s.core.Store.RoomPlugins("all")
	if err != nil || keys.contains(body) {
		t.Fatal("service keys copied into the group")
	}
	revoked, err := s.AutoRevoke("all", turn.State.Revision, a.Scope.ID)
	if err != nil || revoked.AutoSetup != nil || revoked.Setup == nil || revoked.Setup.ID != once.Setup.ID {
		t.Fatal("revocation affected independent setup", err)
	}
	a, err = orch.readAutoAccount()
	if err != nil || a.Keys != (SetupKeys{}) || a.public() != nil {
		t.Fatal("revocation retained credentials")
	}
}

func TestAutoAccountInvalidScope(t *testing.T) {
	s := newSetupTest(t).s
	before := grantBossTest(t, s, "all", false)
	scope, keys := accountTestInputs()
	s.provision = func(context.Context, *setupGrant, string, bool) error { t.Fatal("unauthorized probe"); return nil }
	reject := func(c AutoSetup, k SetupKeys, confirmation string) {
		t.Helper()
		if _, err := s.AutoAuthorize("all", before.Revision, "", c, k, confirmation); err == nil || keys.contains(err.Error()) {
			t.Fatal("invalid scope or unsafe error")
		}
	}
	reject(scope, keys, "wrong owner")
	for _, owner := range []string{"", "repo/name", "../group", "user@example.com", "https://example.org", "bad name"} {
		c := scope
		c.Owner = owner
		reject(c, keys, owner)
	}
	for _, root := range []string{"*.example.com", "https://site.org", "127.0.0.1", "a..b.com", "example.org/page", "bad."} {
		c := scope
		c.Root = root
		reject(c, keys, c.Owner)
	}
	for _, bad := range []string{keys.Git, keys.Neon, keys.Cloudflare, bossTestKey} {
		k := keys
		k.Vercel = bad
		reject(scope, k, scope.Owner)
	}
	s.provision = func(context.Context, *setupGrant, string, bool) error {
		return errors.New("provider error " + keys.Git)
	}
	reject(scope, keys, scope.Owner)
	now, err := s.LaunchOptions("all")
	if err != nil || now.AutoSetup != nil {
		t.Fatal("invalid grant persisted", err)
	}
}

func TestAutoAccountRotation(t *testing.T) {
	s := newSetupTest(t).s
	grantBossTest(t, s, "all", false)
	st := enableTestAccount(t, s)
	scope, keys := accountTestInputs()
	previous := st.AutoSetup.ID
	s.provision = func(context.Context, *setupGrant, string, bool) error {
		t.Fatal("stale or mismatched authority reached provider")
		return nil
	}
	reject := func(c AutoSetup, k SetupKeys) {
		t.Helper()
		if _, err := s.AutoAuthorize("all", st.Revision, previous, c, k, c.Owner); err == nil {
			t.Fatal("reused credentials outside scope")
		}
	}
	c := scope
	c.Owner = "other"
	reject(c, SetupKeys{})
	c = scope
	c.Team = "team_other"
	reject(c, SetupKeys{})
	c = scope
	c.Org = "org-other"
	reject(c, SetupKeys{})
	c = scope
	c.Root = "other.example.org"
	reject(c, SetupKeys{})
	c = scope
	c.Zone = strings.Repeat("b", 32)
	reject(c, SetupKeys{})
	c = scope
	c.Provider = "gitlab"
	reject(c, SetupKeys{})
	reject(c, keys)
	reject(scope, SetupKeys{Git: keys.Cloudflare, Cloudflare: keys.Git})
	if _, err := s.AutoAuthorize("all", st.Revision+1, previous, scope, keys, scope.Owner); err == nil {
		t.Fatal("stale room accepted")
	}
	if _, err := s.AutoAuthorize("all", st.Revision, "stale", scope, keys, scope.Owner); err == nil {
		t.Fatal("stale account accepted")
	}
	keys.Neon = "new-neon-key-392"
	s.provision = func(_ context.Context, f *setupGrant, step string, _ bool) error {
		if step != "check" || f.Keys != keys {
			t.Fatal("credential reuse")
		}
		return nil
	}
	rotated, err := s.AutoAuthorize("all", st.Revision, previous, scope, SetupKeys{Neon: keys.Neon}, scope.Owner)
	if err != nil || rotated.AutoSetup == nil || rotated.AutoSetup.ID == previous {
		t.Fatal("rotation", err)
	}
	if _, err := s.AutoRevoke("all", rotated.Revision, previous); err == nil {
		t.Fatal("revoked with stale grant")
	}
	// An account revoked during a slow network preflight must stay revoked.
	s.provision = func(context.Context, *setupGrant, string, bool) error {
		if _, err := s.AutoRevoke("all", rotated.Revision, rotated.AutoSetup.ID); err != nil {
			t.Fatal(err)
		}
		return nil
	}
	if _, err := s.AutoAuthorize("all", rotated.Revision, rotated.AutoSetup.ID, scope, SetupKeys{}, scope.Owner); err == nil {
		t.Fatal("revoked grant resurrected")
	}
	now, err := s.LaunchOptions("all")
	if err != nil || now.AutoSetup != nil {
		t.Fatal("preflight overwrote revocation")
	}
}

func TestAutoAccountRevokedDuringWorkerCheck(t *testing.T) {
	x := newSetupTest(t)
	s := x.s
	grantBossTest(t, s, "all", false)
	st := enableTestAccount(t, s)
	scope, keys := accountTestInputs()
	b, err := NewOrchService(s.core).readBook("all", true)
	if err != nil {
		t.Fatal(err)
	}
	id := uuid.NewString()
	b.Factory = &setupGrant{AccountID: st.AutoSetup.ID, Marker: uuid.NewString(), State: SetupState{
		ID: id, Auto: true, RoomID: "all", Status: "running", Steps: []string{"check", "repository", "staging"},
		Spec: SetupSpec{Provider: scope.Provider, Repository: scope.Owner + "/inventory"},
	}}
	if err = b.persist(s.core); err != nil {
		t.Fatal(err)
	}
	checks := 0
	s.provision = func(_ context.Context, f *setupGrant, step string, _ bool) error {
		if step != "check" || f.Keys != (SetupKeys{Git: keys.Git}) {
			t.Error("scope exceeded during check")
			return errAutoAccount
		}
		checks++
		_, body, err := s.core.Store.RoomPlugins("all")
		if err != nil || keys.contains(body) {
			t.Error("group copied account credentials")
			return errAutoAccount
		}
		now, err := s.LaunchOptions("all")
		if err != nil {
			return err
		}
		_, err = s.AutoRevoke("all", now.Revision, st.AutoSetup.ID)
		return err
	}
	s.startSetup("all", id)
	paused := x.wait(t, "paused")
	if checks != 1 || paused.AutoSetup != nil || paused.Setup.Error == "" || paused.Repo != nil {
		t.Fatal("revoked worker did not stop")
	}
	if _, err := s.SetupResume("all", paused.Revision, id); !errors.Is(err, errAutoAccount) {
		t.Fatal("resumed unauthorized operation", err)
	}
	_, body, err := s.core.Store.RoomPlugins("all")
	if err != nil || keys.contains(body) {
		t.Fatal("account secret retained by interrupted setup")
	}
}

func TestAutoAccountResolveBounds(t *testing.T) {
	c, keys := accountTestInputs()
	c.ID = uuid.NewString()
	a := autoAccount{Scope: c, Keys: keys}
	spec := a.probe().State.Spec
	if got, err := a.resolve(spec); err != nil || got != keys {
		t.Fatal("approved setup blocked", err)
	}
	for _, mutate := range []func(*SetupSpec){
		func(s *SetupSpec) { s.Repository = "other/" + s.Repository },
		func(s *SetupSpec) { s.Repository = c.Owner + "/sub/team" },
		func(s *SetupSpec) { s.Provider = "gitlab" },
		func(s *SetupSpec) { s.Team = "team_other" },
		func(s *SetupSpec) { s.Team = "" },
		func(s *SetupSpec) { s.Org = "org-other" },
		func(s *SetupSpec) { s.Region = "aws-eu-west-1" },
		func(s *SetupSpec) { s.Zone = strings.Repeat("b", 32) },
		func(s *SetupSpec) { s.Domain = "different." + c.Root },
		func(s *SetupSpec) { s.Domain += ".other.org" },
		func(s *SetupSpec) { s.Domain = "" },
	} {
		target := spec
		mutate(&target)
		if got, err := a.resolve(target); !errors.Is(err, errAutoAccount) || got != (SetupKeys{}) {
			t.Fatal("resolved a target outside the grant")
		}
	}
	a.Scope.Preview = false
	if _, err := a.resolve(spec); !errors.Is(err, errAutoAccount) {
		t.Fatal("preview without permission")
	}
}
