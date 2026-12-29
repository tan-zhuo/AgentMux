package app

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"agentmux/internal/bootstrap"
	"agentmux/internal/hosting"
	"github.com/zalando/go-keyring"
)

const setupTestGoal = "我想做一个门店库存管理系统"
const setupInitial = "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111"

func setupScope() (SetupSpec, SetupKeys) {
	return SetupSpec{Provider: "github", Repository: "owner/shop", Team: "team_inventory", Org: "org-snow", Region: "aws-us-east-2", Zone: "760db99345094edca4b893124ab13a33", Domain: "shop.example.org", Preview: true},
		SetupKeys{Git: gitKey, Vercel: releaseKey, Neon: "private-database-571c", Cloudflare: "private-dns-57c9"}
}

func setupPublic(t *testing.T, marker string, value any) {
	t.Helper()
	_, keys := setupScope()
	b, err := json.Marshal(value)
	if err != nil || keys.contains(string(b)) || strings.Contains(string(b), bossTestKey) || marker != "" && strings.Contains(string(b), marker) || strings.Contains(string(b), "postgresql://") {
		t.Fatal("credentials in a public projection")
	}
}

// The worker, encrypted SQLite checkpoints, launch bindings and chat all
// run normally. Only the model and external platforms are substituted.
type setupFixture struct {
	s      *CloudService
	calls  []string
	before setupOperation
	marker string
}

func newSetupTest(t *testing.T) *setupFixture {
	t.Helper()
	keyring.MockInit()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	x := &setupFixture{}
	x.open(t)
	return x
}

func (x *setupFixture) open(t *testing.T) {
	t.Helper()
	s := bossTestService(t)
	x.s = s
	t.Cleanup(s.core.setups.shutdown)
	s.bossTurn = func(_ context.Context, _ pluginBook, _, _, system, input string) (string, error) {
		setupPublic(t, x.marker, system+input)
		return `{"reply":"我会跟进库存需求。","hires":[]}`, nil
	}
	s.provision = func(ctx context.Context, f *setupGrant, step string, readOnly bool) error {
		label := step
		if readOnly {
			label = "inspect:" + step
		}
		x.calls = append(x.calls, label)
		if step == "check" {
			x.marker = f.Marker
		} else {
			saved, err := NewOrchService(s.core).readBook("all", true)
			if err != nil || saved.Factory == nil || !saved.Factory.Pending || saved.Factory.State.Done != f.State.Done || saved.Factory.Marker != x.marker {
				t.Error("step started before its durable checkpoint")
				return errSetupScope
			}
		}
		if x.before != nil {
			if err := x.before(ctx, f, step, readOnly); err != nil {
				return err
			}
		}
		switch step {
		case "check":
			if readOnly || f.State.Status != "armed" {
				t.Error("unexpected preflight state")
			}
		case "repository":
			f.Repo = bootstrap.GitRepo{ID: "101", Base: "main", Head: setupInitial, RequestID: f.Marker}
			f.State.Base = f.Repo.Base
		case "staging":
			f.Repo.Staging = f.Repo.Head
		case "scaffold":
			f.Repo.Staging = releaseSHA
		case "hosting":
			f.State.ProjectID = "prj_inventory"
		case "test-db":
			f.State.TestDB = "db-inventory-test"
		case "production-db":
			f.State.ProductionDB = "db-inventory-production"
		case "test-env", "production-env", "domain":
		case "dns":
			f.State.Record = "4d029cf6d11d431fa3448c3be156d379"
		case "preview":
			if readOnly {
				return runSetupStep(ctx, f, step, true)
			}
			if f.Preview == nil {
				f.Preview = &hosting.Info{ID: "dpl_preview", Status: "queued"}
			}
		default:
			t.Error("unexpected setup operation", step)
			return errSetupScope
		}
		return nil
	}
}

func (x *setupFixture) arm(t *testing.T) LaunchState {
	t.Helper()
	spec, keys := setupScope()
	grant := grantBossTest(t, x.s, "all", false)
	st, err := x.s.SetupAuthorize("all", grant.Revision, spec, keys, spec.Repository)
	if err != nil || st.Setup == nil || st.Setup.Status != "armed" || st.Setup.Done != 0 || st.Setup.Spec != spec || st.Setup.Expires <= time.Now().UnixMilli() {
		t.Fatal("authorization", err)
	}
	setupPublic(t, x.marker, st)
	return st
}

func (x *setupFixture) start(t *testing.T, st LaunchState) {
	t.Helper()
	result, err := x.s.BossStartProject("all", st.Revision, st.Setup.ID, setupTestGoal)
	if err != nil || result.State.Setup == nil || result.State.Setup.Status != "running" || len(result.Messages) != 2 || result.Messages[1].Assistant == nil || result.Messages[1].Assistant.SetupID != st.Setup.ID {
		t.Fatal("project turn", err)
	}
	setupPublic(t, x.marker, result)
}

func (x *setupFixture) wait(t *testing.T, status string) LaunchState {
	t.Helper()
	x.s.core.setups.wg.Wait()
	st, err := x.s.LaunchOptions("all")
	if err != nil || st.Setup == nil || st.Setup.Status != status {
		t.Fatalf("expected %s, got %+v, %v", status, st.Setup, err)
	}
	setupPublic(t, x.marker, st)
	return st
}

func TestSetupAuthorizationAndRedaction(t *testing.T) {
	x := newSetupTest(t)
	s := x.s
	spec, keys := setupScope()
	before, err := s.LaunchOptions("all")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.SetupAuthorize("all", before.Revision, spec, keys, spec.Repository); err == nil {
		t.Fatal("missing AI grant accepted")
	}
	st := grantBossTest(t, s, "all", false)
	for _, bad := range []func(*SetupSpec, *SetupKeys){
		func(c *SetupSpec, _ *SetupKeys) { c.Team = "" },
		func(c *SetupSpec, _ *SetupKeys) { c.Zone = "invalid" },
		func(c *SetupSpec, _ *SetupKeys) { c.Region = "aws-other?org=org-two" },
		func(c *SetupSpec, _ *SetupKeys) { c.Domain = "*.example.org" },
		func(_ *SetupSpec, k *SetupKeys) { k.Git = k.Neon },
		func(_ *SetupSpec, k *SetupKeys) { k.Git = bossTestKey },
		func(_ *SetupSpec, k *SetupKeys) { k.Vercel = "" },
	} {
		c, k := spec, keys
		bad(&c, &k)
		if _, err = s.SetupAuthorize("all", st.Revision, c, k, c.Repository); err == nil {
			t.Fatal("invalid grant accepted")
		}
	}
	if _, err = s.SetupAuthorize("all", st.Revision, spec, keys, "another/shop"); err == nil {
		t.Fatal("wrong confirmation accepted")
	}
	if _, err = s.SetupAuthorize("all", before.Revision, spec, keys, spec.Repository); err == nil || len(x.calls) != 0 {
		t.Fatal("preflight ran outside the confirmed scope")
	}
	x.before = func(context.Context, *setupGrant, string, bool) error {
		return errors.New("provider echoed " + keys.Neon)
	}
	if _, err = s.SetupAuthorize("all", st.Revision, spec, keys, spec.Repository); err == nil || keys.contains(err.Error()) {
		t.Fatal("unredacted preflight error")
	}
	if now, e := s.LaunchOptions("all"); e != nil || now.Setup != nil || now.Revision != st.Revision {
		t.Fatal("failed preflight stored credentials", e)
	}
}

func TestSetupScopedIntentAndRevocation(t *testing.T) {
	x := newSetupTest(t)
	st := x.arm(t)
	s := x.s
	id := st.Setup.ID
	b, err := NewOrchService(s.core).readBook("all", true)
	if err != nil {
		t.Fatal(err)
	}
	setupPublic(t, x.marker, []any{b.public(), s.state(b), s.options(b), s.setupOptions(b)})
	b.room.ProjectID = "a-different-project"
	if s.setupState(b) != nil {
		t.Fatal("cross-project grant")
	}
	_, keys := setupScope()
	for _, key := range keys.list() {
		if _, err = s.BossSpeak("all", st.Revision, "", key); err == nil {
			t.Fatal("credential reached the chat")
		}
	}
	for _, text := range []string{"请创建一个员工", "请做一份报告", "我要做个商城，暂缓开通", "我想做一个库存系统，可以吗？", "请帮我创建库存系统的方案", "不要创建仓库", "/立项 ", "please build a store without deploying"} {
		if _, err = s.BossStartProject("all", st.Revision, id, text); !errors.Is(err, errSetupIntent) {
			t.Error("ambiguous intent accepted", text)
		}
	}
	if _, err = s.BossStartProject("all", st.Revision, "wrong", setupTestGoal); !errors.Is(err, errSetupScope) {
		t.Fatal("stale setup ID accepted", err)
	}
	chat, err := s.BossSpeak("all", st.Revision, "", setupTestGoal)
	if err != nil || chat.State.Setup.Status != "armed" || chat.Messages[1].Assistant.SetupID != "" {
		t.Fatal("ordinary chat triggered provisioning", err)
	}
	rev := chat.State.Revision
	s.bossTurn = func(context.Context, pluginBook, string, string, string, string) (string, error) {
		return "", errors.New("unavailable")
	}
	if _, err = s.BossStartProject("all", rev, id, setupTestGoal); err == nil {
		t.Fatal("model failure triggered setup")
	}
	if _, err = s.DeliveryForget("all", rev); !errors.Is(err, errSetupLocked) {
		t.Fatal("changed repository while authorized", err)
	}
	b, err = NewOrchService(s.core).readBook("all", true)
	if err != nil {
		t.Fatal(err)
	}
	b.Factory.State.Expires = time.Now().Add(-time.Minute).UnixMilli()
	if err = b.persist(s.core); err != nil {
		t.Fatal(err)
	}
	now, err := s.BossOptions("all")
	if err != nil || now.Setup == nil || now.Setup.Status != "expired" {
		t.Fatal("expired grant still armed", err)
	}
	s.bossTurn = func(context.Context, pluginBook, string, string, string, string) (string, error) {
		t.Fatal("expired grant reached model")
		return "", nil
	}
	if _, err = s.BossStartProject("all", now.Revision, id, setupTestGoal); !errors.Is(err, errSetupScope) {
		t.Fatal("expired grant accepted", err)
	}
	after, err := s.BossSet("all", now.Revision, BossGrant{}, "")
	if err != nil || after.Setup != nil || after.Enabled || !slices.Equal(x.calls, []string{"check"}) {
		t.Fatal("revocation left an active grant", err)
	}
}

func TestSetupStagesAndManualProduction(t *testing.T) {
	x := newSetupTest(t)
	s := x.s
	st := x.arm(t)
	expected := []string{"repository", "staging", "scaffold", "hosting", "test-db", "test-env", "production-db", "production-env", "domain", "dns", "preview"}
	if !slices.Equal(st.Setup.Steps, expected) {
		t.Fatal("incorrect scope", st.Setup.Steps)
	}
	platform := &launchFixture{head: setupInitial, domain: st.Setup.Spec.Domain}
	s.forge = func(repo deliveryRepoSecret) deliveryForge {
		if repo.Token != gitKey || repo.Repository != st.Setup.Spec.Repository {
			t.Error("wrong repository binding")
		}
		return platform
	}
	s.hosting = func(e launchBinding, _ DeliveryRepo) launchProvider {
		if e.Token != releaseKey || e.Prepared == nil || e.Prepared.RepoID != "101" || !e.Prepared.NeedDatabase || e.Prepared.Marker != x.marker {
			t.Error("wrong hosting binding")
		}
		return launchStub{platform}
	}
	x.start(t, st)
	ready := x.wait(t, "ready")
	if !slices.Equal(x.calls, append([]string{"check"}, expected...)) || ready.Setup.Done != len(expected) || ready.Setup.TestDB == "" || ready.Setup.TestDB == ready.Setup.ProductionDB || ready.Setup.Record == "" || ready.Setup.ProductionDB == "" || ready.Goal != setupTestGoal || ready.Share || ready.Brief != "" || ready.Repo == nil || ready.Repo.Repository != st.Setup.Spec.Repository || len(ready.Targets) != 2 {
		t.Fatal("incorrect staged handover", x.calls)
	}
	test, prod := ready.Targets[0], ready.Targets[1]
	if test.Stage != "test" || test.Branch != "staging" || !test.Active || test.Domain != "" || test.Info == nil || test.Info.Status != "queued" || len(test.History) != 1 || test.History[0].SHA != releaseSHA || prod.Stage != "production" || prod.Branch != "main" || prod.Active || prod.Info != nil || prod.Domain != platform.domain || len(prod.History) != 0 || platform.writes.Load() != 0 {
		t.Fatal("unexpected deployment or scope")
	}
	b, err := NewOrchService(s.core).readBook("all", true)
	if err != nil || b.Factory.Keys != (SetupKeys{}) || b.Factory.Pending || b.Factory.Preview != nil {
		t.Fatal("retained one-time credentials or locks", err)
	}
	if _, err = s.BossStartProject("all", ready.Revision, ready.Setup.ID, setupTestGoal); !errors.Is(err, errSetupScope) {
		t.Fatal("reused a completed grant", err)
	}
	if _, err = s.LaunchCheck("all", ready.Revision, "production"); err == nil {
		t.Fatal("accepted initial production head")
	}
	platform.head = releaseSHA
	reviewed, err := s.LaunchCheck("all", ready.Revision, "production")
	if err != nil {
		t.Fatal(err)
	}
	if reviewed.Setup.Production == nil || reviewed.Setup.Production.Status != "approval" || reviewed.Setup.Production.SHA != releaseSHA {
		t.Fatal("missing approval request in group")
	}
	turn, err := s.BossSpeak("all", reviewed.Revision, "", "上线还需要确认吗？")
	if err != nil || turn.Messages[1].Assistant.SetupID != st.Setup.ID || turn.State.Setup.Production.Status != "approval" || platform.writes.Load() != 0 {
		t.Fatal("status question did not return a read-only receipt", err)
	}
	reviewed.Revision = turn.State.Revision
	if _, err = s.LaunchDeploy("all", reviewed.Revision, "production", releaseSHA, "test"); !errors.Is(err, errLaunchReview) || platform.writes.Load() != 0 {
		t.Fatal("missing release confirmation", err)
	}
	if _, err = s.LaunchDeploy("all", reviewed.Revision, "production", releaseSHA, st.Setup.Spec.Repository); err != nil || platform.writes.Load() != 1 {
		t.Fatal("confirmed release rejected", err)
	}
}

func TestSetupLostWriteRecoverySurvivesRestart(t *testing.T) {
	x := newSetupTest(t)
	st := x.arm(t)
	attempts := 0
	x.before = func(_ context.Context, _ *setupGrant, step string, reconcile bool) error {
		if step != "test-db" {
			return nil
		}
		attempts++
		switch attempts {
		case 1:
			if reconcile {
				t.Error("unexpected read-only mode")
			}
			return bootstrap.ErrDataUnknown
		case 2:
			if !reconcile {
				t.Error("repeated database creation")
			}
			return errors.New("postgresql://never-disclose")
		default:
			if !reconcile {
				t.Error("lost pending flag on failed inspection")
			}
			return nil
		}
	}
	x.start(t, st)
	unknown := x.wait(t, "unknown")
	if unknown.Setup.Done != 4 || unknown.Setup.TestDB != "" || unknown.Setup.Error == "" {
		t.Fatal("missed pending receipt")
	}
	x.open(t)
	resumed, err := x.s.LaunchOptions("all")
	if err != nil || resumed.Setup == nil || resumed.Setup.Status != "unknown" || resumed.Setup.ID != st.Setup.ID {
		t.Fatal("lost state on restart", err)
	}
	if _, err = x.s.SetupResume("all", resumed.Revision, resumed.Setup.ID); err != nil {
		t.Fatal(err)
	}
	again := x.wait(t, "unknown")
	if _, err = x.s.SetupResume("all", again.Revision, again.Setup.ID); err != nil {
		t.Fatal(err)
	}
	ready := x.wait(t, "ready")
	if attempts != 3 || !slices.Equal(x.calls[5:8], []string{"test-db", "inspect:test-db", "inspect:test-db"}) || ready.Setup.TestDB == "" {
		t.Fatal("recovery was not read-only", x.calls)
	}
}

func TestSetupPauseAndForget(t *testing.T) {
	x := newSetupTest(t)
	st := x.arm(t)
	s := x.s
	started := make(chan struct{})
	x.before = func(ctx context.Context, _ *setupGrant, step string, _ bool) error {
		if step != "staging" {
			return nil
		}
		close(started)
		<-ctx.Done()
		return ctx.Err()
	}
	x.start(t, st)
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("worker did not reach staging")
	}
	active, err := s.LaunchOptions("all")
	if err != nil || active.Setup.Status != "running" || active.Setup.Done != 1 {
		t.Fatal("missing checkpoint", err)
	}
	if _, err = s.SetupForget("all", active.Revision, active.Setup.ID); err == nil {
		t.Fatal("forgot in-flight credentials")
	}
	if err = s.SetupPause("all", active.Setup.ID); err != nil {
		t.Fatal(err)
	}
	paused := x.wait(t, "paused")
	if paused.Setup.Done != 1 || paused.Setup.Error == "" || paused.Repo != nil {
		t.Fatal("unsaved progress")
	}
	cleared, err := s.SetupForget("all", paused.Revision, paused.Setup.ID)
	if err != nil || cleared.Setup != nil {
		t.Fatal("could not revoke paused grant", err)
	}
	if _, err = s.SetupResume("all", cleared.Revision, paused.Setup.ID); err == nil || !slices.Equal(x.calls, []string{"check", "repository", "staging"}) {
		t.Fatal("revoked worker restarted")
	}
}

func TestSetupPreviewUnknownKeepsLocalLock(t *testing.T) {
	x := newSetupTest(t)
	st := x.arm(t)
	x.before = func(_ context.Context, _ *setupGrant, step string, reconcile bool) error {
		if step == "preview" && !reconcile {
			return hosting.ErrSetupUnknown
		}
		return nil
	}
	x.start(t, st)
	pending := x.wait(t, "unknown")
	if _, err := x.s.SetupResume("all", pending.Revision, pending.Setup.ID); err != nil {
		t.Fatal(err)
	}
	ready := x.wait(t, "ready")
	test := ready.Targets[0]
	if !test.Active || test.Info == nil || test.Info.ID != "" || test.Info.Status != "unknown" || ready.Setup.Error == "" || ready.Targets[1].Active || !slices.Equal(x.calls[len(x.calls)-2:], []string{"preview", "inspect:preview"}) {
		t.Fatal("lost preview receipt unlocked or repeated")
	}
	if _, err := x.s.LaunchCheck("all", ready.Revision, "test"); !errors.Is(err, errLaunchActive) {
		t.Fatal("preview not locked", err)
	}
	if _, err := x.s.LaunchResolve("all", ready.Revision, "test", st.Setup.Spec.Repository); !errors.Is(err, errLaunchActive) {
		t.Fatal("premature unlock", err)
	}
}

func TestSetupRevokeWhileModelIsResponding(t *testing.T) {
	x := newSetupTest(t)
	st := x.arm(t)
	s := x.s
	s.bossTurn = func(context.Context, pluginBook, string, string, string, string) (string, error) {
		if _, err := s.SetupForget("all", st.Revision, st.Setup.ID); err != nil {
			t.Fatal(err)
		}
		return bossTestTeam, nil
	}
	if _, err := s.BossStartProject("all", st.Revision, st.Setup.ID, setupTestGoal); !errors.Is(err, errBossChanged) {
		t.Fatal("accepted a revoked turn", err)
	}
	s.core.setups.wg.Wait()
	now, err := s.BossOptions("all")
	if err != nil || now.Setup != nil || len(now.Employees) != 0 || !slices.Equal(x.calls, []string{"check"}) {
		t.Fatal("started a revoked project", err)
	}
}

// Simulate a process exiting after it persisted the write intent but before
// it could say whether the platform acknowledged that write.
func TestSetupInterruptedGitOnlyGrant(t *testing.T) {
	x := newSetupTest(t)
	spec := SetupSpec{Provider: "gitlab", Repository: "owner/apps/shop"}
	grant := grantBossTest(t, x.s, "all", false)
	st, err := x.s.SetupAuthorize("all", grant.Revision, spec, SetupKeys{Git: gitKey}, spec.Repository)
	if err != nil || st.Setup == nil || !slices.Equal(st.Setup.Steps, []string{"repository", "staging"}) {
		t.Fatal("unexpected Git-only scope", err)
	}
	b, err := NewOrchService(x.s.core).readBook("all", true)
	if err != nil {
		t.Fatal(err)
	}
	b.Factory.State.Status = "running"
	b.Factory.Pending = true
	if err = b.persist(x.s.core); err != nil {
		t.Fatal(err)
	}
	x.open(t)
	recovered := x.wait(t, "unknown")
	if !slices.Equal(x.calls, []string{"check"}) || recovered.Setup.Error == "" {
		t.Fatal("restarted without confirmation")
	}
	if _, err = x.s.SetupResume("all", recovered.Revision, st.Setup.ID); err != nil {
		t.Fatal(err)
	}
	ready := x.wait(t, "ready")
	if !slices.Equal(x.calls, []string{"check", "inspect:repository", "staging"}) || ready.Repo == nil || ready.Repo.Provider != spec.Provider || ready.Repo.Repository != spec.Repository || len(ready.Targets) != 0 {
		t.Fatal("replayed creation or exceeded Git-only scope")
	}
}
