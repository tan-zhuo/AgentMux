package app

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"agentmux/internal/forge"
	"agentmux/internal/hosting"
	"github.com/zalando/go-keyring"
)

const releaseKey = "private-deploy-046e25"
const gitKey = "private-repo-58f26b"
const releaseSHA = "c4621ac464891022de813465787496f521c28dce"

type launchFixture struct {
	forge.Client
	head, observed, domain string
	writes                 atomic.Int32
	lost                   bool
}

func (f *launchFixture) Head(context.Context, string) (string, error) { return f.head, nil }

type launchStub struct{ f *launchFixture }

func (s launchStub) Check(context.Context) (hosting.Info, error) {
	return hosting.Info{Name: "shop", Status: "connected", Domains: []string{s.f.domain}}, nil
}
func (s launchStub) Deploy(_ context.Context, sha string) (hosting.Info, error) {
	if sha != releaseSHA {
		panic("wrong commit")
	}
	s.f.writes.Add(1)
	if s.f.lost {
		return hosting.Info{}, errors.New("simulated loss " + releaseKey)
	}
	return hosting.Info{ID: "dpl_release01", Status: "ready", SHA: sha}, nil
}
func (s launchStub) Status(_ context.Context, id string) (hosting.Info, error) {
	return hosting.Info{ID: id, Status: "ready", SHA: s.f.observed}, nil
}

func newLaunch(t *testing.T) (*CloudService, *launchFixture, LaunchState) {
	t.Helper()
	keyring.MockInit()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	s := bossTestService(t)
	f := &launchFixture{head: releaseSHA, observed: releaseSHA, domain: "shop.example.org"}
	s.forge = func(r deliveryRepoSecret) deliveryForge {
		if r.Token != gitKey {
			t.Error("wrong repository credential")
		}
		return f
	}
	s.hosting = func(e launchBinding, r DeliveryRepo) launchProvider {
		if e.Token != releaseKey || r.Repository != "owner/shop" {
			t.Error("bad binding")
		}
		return launchStub{f}
	}
	state, err := s.LaunchOptions("all")
	if err != nil || state.Repo != nil || state.Share || state.Brief != "" {
		t.Fatalf("not empty: %+v %v", state, err)
	}
	if _, err = s.LaunchTarget("all", state.Revision, LaunchTargetConfig{}, releaseKey); !errors.Is(err, errLaunchRepo) {
		t.Fatal("missing repository not caught", err)
	}
	options, err := s.DeliveryRepo("all", state.Revision, DeliveryRepo{"github", "https://github.com/owner/shop.git", "main"}, gitKey)
	if err != nil {
		t.Fatal(err)
	}
	if sha, err := s.LaunchRepository("all", options.Revision); err != nil || sha != releaseSHA {
		t.Fatal(sha, err)
	}
	st, err := s.LaunchTarget("all", options.Revision, LaunchTargetConfig{Provider: "vercel", Project: "prj_release", Stage: "production", Branch: "main", Domain: "shop.example.org"}, releaseKey)
	if err != nil {
		t.Fatal(err)
	}
	return s, f, st
}
func TestLaunchAccessAndIsolation(t *testing.T) {
	s, _, st := newLaunch(t)
	c := st.Targets[0].LaunchTargetConfig
	for _, bad := range []string{"127.0.0.1", "x.example.org:80", "https://evil.test", "company", "*.example.com", "host.example.com/a", "a..example.com", "example.com?foo"} {
		c.Domain = bad
		if _, err := s.LaunchTarget("all", st.Revision, c, releaseKey); err == nil {
			t.Fatal("accepted bad domain", bad)
		}
	}
	c.Domain = "shop.example.org"
	c.Stage = "test"
	if _, err := s.LaunchTarget("all", st.Revision, c, releaseKey); err == nil {
		t.Fatal("testing on main")
	}
	c.Branch = "staging"
	if _, err := s.LaunchTarget("all", st.Revision, c, releaseKey); err == nil {
		t.Fatal("shared domain")
	}
	c.Domain = "demo.example.org"
	if _, err := s.LaunchTarget("all", st.Revision, c, ""); err == nil {
		t.Fatal("cross-stage token reuse")
	}
	for _, secret := range []string{gitKey, releaseKey, "密码：private", "token=unsafe"} {
		if _, err := s.LaunchBrief("all", st.Revision, secret, "", true); err == nil || strings.Contains(err.Error(), secret) {
			t.Fatal("unredacted context")
		}
	}
	st, err := s.LaunchBrief("all", st.Revision, "开通门店自提", "联调中", true)
	if err != nil || !strings.Contains(st.Brief, "owner/shop") || !strings.Contains(st.Brief, "production") || strings.Contains(st.Brief, "shop.example.org") || strings.Contains(st.Brief, "prj_") {
		t.Fatal(st.Brief, err)
	}
	b, err := NewOrchService(s.core).readBook("all", true)
	if err != nil {
		t.Fatal(err)
	}
	if !b.bossSensitive(releaseKey) {
		t.Fatal("hosting token not protected")
	}
	pub, _ := json.Marshal([]any{b.public(), s.state(b), s.options(b), st})
	if strings.Contains(string(pub), gitKey) || strings.Contains(string(pub), releaseKey) {
		t.Fatal("plaintext credentials in public state")
	}
	b.room.ProjectID = "another"
	if state := launchOptions(b); state.Goal != "" || state.Brief != "" || state.Repo != nil || len(state.Targets) > 0 {
		t.Fatal("cross-project state")
	}
	if _, err = s.DeliveryForget("all", st.Revision); err != nil {
		t.Fatal(err)
	}
	noRepo, _ := s.LaunchOptions("all")
	if len(noRepo.Targets) > 0 || strings.Contains(noRepo.Brief, "owner/shop") {
		t.Fatal("unlinked target retained")
	}
}
func TestLaunchRequiresReviewedHeadAndBoundDomain(t *testing.T) {
	s, f, st := newLaunch(t)
	f.domain = "other.example.org"
	st, err := s.LaunchCheck("all", st.Revision, "production")
	if err != nil {
		t.Fatal(err)
	}
	deploy := func(sha, confirm string) error {
		_, err := s.LaunchDeploy("all", st.Revision, "production", sha, confirm)
		return err
	}
	if deploy(releaseSHA, "owner/shop") == nil {
		t.Fatal("unregistered domain")
	}
	f.domain = "shop.example.org"
	st, err = s.LaunchCheck("all", st.Revision, "production")
	if err != nil {
		t.Fatal(err)
	}
	if deploy(releaseSHA, "test") == nil || deploy("changed", "owner/shop") == nil {
		t.Fatal("unreviewed deployment")
	}
	f.head = strings.Repeat("f", 40)
	if deploy(releaseSHA, "owner/shop") == nil || f.writes.Load() != 0 {
		t.Fatal("deployed a moved branch")
	}
	f.head = releaseSHA
	var wg sync.WaitGroup
	var ok atomic.Int32
	for range 8 {
		wg.Go(func() {
			if deploy(releaseSHA, "owner/shop") == nil {
				ok.Add(1)
			}
		})
	}
	wg.Wait()
	if f.writes.Load() != 1 || ok.Load() != 1 {
		t.Fatal("expected exactly one submission", f.writes.Load(), ok.Load())
	}
	st, _ = s.LaunchOptions("all")
	if !st.Targets[0].Active || st.Targets[0].Info.Status != "queued" || st.Targets[0].Head != "" {
		t.Fatal("unsafe submission receipt")
	}
	if _, err = s.DeliveryForget("all", st.Revision); err == nil {
		t.Fatal("forgot active target")
	}
	f.observed = strings.Repeat("e", 40)
	if _, err := s.LaunchStatus("all", st.Revision, "production"); err == nil {
		t.Fatal("accepted another commit")
	}
	f.observed = ""
	st, err = s.LaunchStatus("all", st.Revision, "production")
	if err != nil || !st.Targets[0].Active || st.Targets[0].Info.Status != "unknown" {
		t.Fatal("ready without SHA", err)
	}
	f.observed = releaseSHA
	st, err = s.LaunchStatus("all", st.Revision, "production")
	if err != nil || st.Targets[0].Active || st.Targets[0].History[0].Status != "ready" {
		t.Fatal("didn't reconcile", err)
	}
	if deploy(releaseSHA, "owner/shop") == nil {
		t.Fatal("replayed consumed confirmation")
	}
}
func TestLaunchLostResultSurvivesServiceRestart(t *testing.T) {
	s, f, st := newLaunch(t)
	f.lost = true
	st, err := s.LaunchCheck("all", st.Revision, "production")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.LaunchDeploy("all", st.Revision, "production", releaseSHA, "owner/shop"); err != errLaunchUnknown {
		t.Fatal(err)
	}
	fresh := NewCloudService(s.core, false)
	fresh.forge, fresh.hosting = s.forge, s.hosting
	st, err = fresh.LaunchOptions("all")
	if err != nil || !st.Targets[0].Active || st.Targets[0].Info.ID != "" {
		t.Fatal("uncertain receipt lost")
	}
	if _, err = fresh.LaunchForget("all", st.Revision, "production"); err == nil {
		t.Fatal("cleared uncertain receipt")
	}
	if _, err = fresh.LaunchDeploy("all", st.Revision, "production", releaseSHA, "owner/shop"); err == nil || f.writes.Load() != 1 {
		t.Fatal("replayed write")
	}
	if _, err = fresh.LaunchResolve("all", st.Revision, "production", "owner/shop"); err == nil {
		t.Fatal("immediate unlock")
	}
	b, err := NewOrchService(s.core).readBook("all", true)
	if err != nil {
		t.Fatal(err)
	}
	b.Launch.Targets[0].View.CheckedAt = time.Now().Add(-2 * time.Minute).UnixMilli()
	if err = b.persist(s.core); err != nil {
		t.Fatal(err)
	}
	if _, err = fresh.LaunchResolve("all", b.version(), "production", "wrong"); err == nil {
		t.Fatal("confirmation bypass")
	}
	st, err = fresh.LaunchResolve("all", b.version(), "production", "owner/shop")
	if err != nil || st.Targets[0].Active || st.Targets[0].History[0].Status != "unknown" || f.writes.Load() != 1 {
		t.Fatal("bad recovery", err)
	}
}

func TestLaunchPreflightDoesNotRequireManualUnlock(t *testing.T) {
	s, _, st := newLaunch(t)
	st, err := s.LaunchCheck("all", st.Revision, "production")
	if err != nil {
		t.Fatal(err)
	}
	// A malformed client is rejected before reaching the network.
	s.hosting = func(launchBinding, DeliveryRepo) launchProvider { return hosting.Client{} }
	if _, err = s.LaunchDeploy("all", st.Revision, "production", releaseSHA, "owner/shop"); err == nil || errors.Is(err, errLaunchUnknown) {
		t.Fatal(err)
	}
	state, err := s.LaunchOptions("all")
	if err != nil || state.Targets[0].Active || state.Targets[0].Head != "" || len(state.Targets[0].History) != 0 {
		t.Fatal("read failure left a phantom receipt", err)
	}
}

func TestLaunchDNSResolution(t *testing.T) {
	for _, tc := range []struct {
		ips           []string
		err           error
		found, failed bool
	}{
		{[]string{"192.0.2.1"}, nil, true, false},
		{nil, &net.DNSError{IsNotFound: true}, false, false},
		{nil, &net.DNSError{IsTimeout: true}, false, true},
	} {
		ok, err := resolveLaunchDomain(t.Context(), "shop.example.org", func(_ context.Context, name string) ([]string, error) {
			if name != "shop.example.org." {
				t.Fatal("not an absolute name", name)
			}
			return tc.ips, tc.err
		})
		if ok != tc.found || (err != nil) != tc.failed {
			t.Fatal("bad resolution", tc, ok, err)
		}
	}
}
