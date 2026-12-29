package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"agentmux/internal/hosting"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

const railwayAccessSecret = "private-railway-workspace-198a7"

func railwayTestGrant(t *testing.T, s *CloudService, scope RailwayAccessGrant) RailwayAccessState {
	t.Helper()
	st, err := s.RailwayAccess()
	if err != nil {
		t.Fatal(err)
	}
	checks := 0
	s.railwayCheck = func(_ context.Context, c hosting.Client) error {
		checks++
		if c.Target != (hosting.Target{Provider: "railway"}) || c.Token != railwayAccessSecret || c.BeforeRailwayDeploy != nil {
			t.Fatal("expected an account-only read")
		}
		return nil
	}
	got, err := s.SetRailwayAccess(st.Revision, scope, railwayAccessSecret)
	if err != nil || checks != 1 || !roomUUID(got.ID) || got.ID == st.ID || got.Unavailable || got.RoomID != scope.RoomID || got.ProjectID != scope.ProjectID {
		t.Fatalf("failed to grant access, checks %d: %v", checks, err)
	}
	return got
}

func railwayTestTarget(id string) LaunchTargetConfig {
	return LaunchTargetConfig{RailwayAccessID: id, Provider: "railway", Stage: "production", Branch: "main", Domain: "shop.example.org",
		Project: uuid.NewString(), Service: uuid.NewString(), Environment: uuid.NewString()}
}

func TestRailwayAccessScope(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	s := NewCloudService(o.core, false)
	team, other := d.Groups[0], d.Groups[1]
	initial, err := s.RailwayAccess()
	if err != nil || initial.ID != "" || initial.Revision == 0 {
		t.Fatal("missing empty state", err)
	}
	s.railwayCheck = func(context.Context, hosting.Client) error { t.Fatal("invalid scope reached provider"); return nil }
	for _, bad := range []RailwayAccessGrant{
		{}, {Global: true, RoomID: "all"}, {RoomID: team.ID, ProjectID: team.ProjectID},
		{RoomID: uuid.NewString()}, {ProjectID: uuid.NewString()}, {Revoke: true},
	} {
		if _, err = s.SetRailwayAccess(initial.Revision, bad, railwayAccessSecret); err == nil {
			t.Fatal("accepted invalid scope")
		}
	}
	check := func(room, id string, allowed bool) {
		t.Helper()
		st, err := s.LaunchOptions(room)
		if err != nil || (st.RailwayAccessID == id) != allowed || !allowed && st.RailwayAccessID != "" {
			t.Fatal("wrong room access", room, err)
		}
		b, err := o.readBookOnly(room, true)
		if err != nil {
			t.Fatal(err)
		}
		token, err := s.railwayTokenForBook(b, id)
		if allowed && (err != nil || token != railwayAccessSecret) || !allowed && (err == nil || token != "") {
			t.Fatal("scope bypass", room, err)
		}
	}
	save := func() {
		t.Helper()
		d, err = o.SaveRoomDirectory(d)
		if err != nil {
			t.Fatal(err)
		}
	}
	a := railwayTestGrant(t, s, RailwayAccessGrant{RoomID: "all"})
	check("all", a.ID, true)
	check(team.ID, a.ID, false)
	if _, err = s.SetRailwayAccess(a.Revision, RailwayAccessGrant{}, railwayAccessSecret); err == nil {
		t.Fatal("implicit expansion to global")
	}
	if _, err = s.SetRailwayAccess(a.Revision, RailwayAccessGrant{Global: true}, ""); err == nil {
		t.Fatal("previous token reused")
	}
	a = railwayTestGrant(t, s, RailwayAccessGrant{Global: true})
	check(team.ID, a.ID, true)
	check(other.ID, a.ID, true)
	a = railwayTestGrant(t, s, RailwayAccessGrant{RoomID: other.ID})
	check(other.ID, a.ID, true)
	check(team.ID, a.ID, false)
	d.Groups[0].Name = "Other team rename"
	save()
	check(other.ID, a.ID, true)
	d.Groups[1].ProjectID = team.ProjectID
	save()
	check(other.ID, a.ID, false)
	d.Groups[1] = other
	d.Groups[1].clearProject = true
	save()
	check(other.ID, a.ID, false)
	a = railwayTestGrant(t, s, RailwayAccessGrant{RoomID: other.ID})
	d.Groups = d.Groups[:1]
	save()
	d.Groups = append(d.Groups, other)
	save()
	check(other.ID, a.ID, false)
	stale, err := s.RailwayAccess()
	if err != nil || !stale.Unavailable || stale.ID != a.ID {
		t.Fatal("missing stale grant", err)
	}
	if _, err = s.SetRailwayAccess(stale.Revision, RailwayAccessGrant{RoomID: other.ID}, ""); err == nil {
		t.Fatal("old key transferred to new group")
	}
	a = railwayTestGrant(t, s, RailwayAccessGrant{ProjectID: team.ProjectID})
	check(team.ID, a.ID, true)
	check(other.ID, a.ID, false)
	check("all", a.ID, false)
	d.Groups[1].ProjectID = team.ProjectID
	save()
	check(other.ID, a.ID, true)
	if err = o.core.Store.DeleteProject(team.ProjectID); err != nil {
		t.Fatal(err)
	}
	check(team.ID, a.ID, false)
	check(other.ID, a.ID, false)
	stale, err = s.RailwayAccess()
	if err != nil || !stale.Unavailable {
		t.Fatal("missing deleted project warning", err)
	}
	if _, err = s.SetRailwayAccess(stale.Revision, RailwayAccessGrant{Revoke: true}, ""); err != nil {
		t.Fatal("cannot revoke stale grant", err)
	}
}

func TestRailwayAccessCASAndSecretIsolation(t *testing.T) {
	s, _, st := newLaunch(t)
	before, err := s.RailwayAccess()
	if err != nil {
		t.Fatal(err)
	}
	scope := RailwayAccessGrant{Global: true}
	calls := 0
	s.railwayCheck = func(_ context.Context, c hosting.Client) error { calls++; return errors.New("rejected " + c.Token) }
	for _, token := range []string{"", "tiny", "bad key with spaces", gitKey, releaseKey} {
		if _, err = s.SetRailwayAccess(before.Revision, scope, token); err == nil || calls != 0 {
			t.Fatal("submitted an invalid or reused token")
		}
	}
	if _, err = s.SetRailwayAccess(before.Revision, scope, railwayAccessSecret); err == nil || strings.Contains(err.Error(), railwayAccessSecret) || calls != 1 {
		t.Fatal("probe response leaked")
	}
	if after, err := s.RailwayAccess(); err != nil || before != after {
		t.Fatal("failed check changed grant")
	}
	a := railwayTestGrant(t, s, scope)
	fresh := NewCloudService(s.core, false)
	if saved, err := fresh.RailwayAccess(); err != nil || saved != a {
		t.Fatal("grant lost across service restart")
	}
	if _, err = s.SetRailwayAccess(before.Revision, RailwayAccessGrant{Revoke: true}, ""); err == nil {
		t.Fatal("stale revocation")
	}
	if _, err = s.LaunchBrief("all", st.Revision, railwayAccessSecret, "", true); err == nil {
		t.Fatal("shared token in brief")
	}
	if _, err = s.DeliveryRepo("all", st.Revision, *st.Repo, railwayAccessSecret); err == nil {
		t.Fatal("repository reused deployment key")
	}
	assistant, err := s.DefaultAssistant()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.SetDefaultAssistant(assistant.Revision, DefaultAssistantGrant{Global: true, Provider: "openai", Model: "gpt-4o"}, railwayAccessSecret); err == nil {
		t.Fatal("model reused deployment key")
	}
	s.railwayCheck = func(context.Context, hosting.Client) error {
		if _, err := fresh.SetRailwayAccess(a.Revision, RailwayAccessGrant{Revoke: true}, ""); err != nil {
			t.Fatal(err)
		}
		return nil
	}
	if _, err = s.SetRailwayAccess(a.Revision, scope, "replacement-railway-key"); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("stale account write", err)
	}
	if got, err := s.RailwayAccess(); err != nil || got.ID != "" {
		t.Fatal("revoked grant resurrected")
	}
	if _, raw, err := s.core.Store.RoomPlugins(store.RailwayAccessID); err != nil || strings.Contains(raw, railwayAccessSecret) {
		t.Fatal("retained revoked credential")
	}
}

func TestRailwayAccessProjectDeletedDuringProbe(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	s := NewCloudService(o.core, false)
	initial, err := s.RailwayAccess()
	if err != nil {
		t.Fatal(err)
	}
	s.railwayCheck = func(context.Context, hosting.Client) error { return o.core.Store.DeleteProject(d.Groups[0].ProjectID) }
	if _, err = s.SetRailwayAccess(initial.Revision, RailwayAccessGrant{RoomID: d.Groups[0].ID}, railwayAccessSecret); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("deleted project authorized", err)
	}
}

func TestRailwayAccessDeployment(t *testing.T) {
	s, f, st := newLaunch(t)
	a := railwayTestGrant(t, s, RailwayAccessGrant{Global: true})
	c := railwayTestTarget(a.ID)
	other := st.Targets[0].LaunchTargetConfig
	other.RailwayAccessID = a.ID
	for _, bad := range []struct {
		target LaunchTargetConfig
		token  string
	}{
		{c, "manual-private-token"}, {other, ""}, {railwayTestTarget(uuid.NewString()), ""}, {railwayTestTarget(""), railwayAccessSecret},
	} {
		if _, err := s.LaunchTarget("all", st.Revision, bad.target, bad.token); err == nil {
			t.Fatal("accepted mismatched grant")
		}
	}
	st, err := s.LaunchTarget("all", st.Revision, c, "")
	if err != nil || st.Targets[0].RailwayUnavailable {
		t.Fatal("cannot bind", err)
	}
	s.hosting = func(e launchBinding, r DeliveryRepo) launchProvider {
		if e.Token != railwayAccessSecret || e.View.RailwayAccessID != a.ID || r.Repository != "owner/shop" {
			t.Fatal("incorrect transient credential")
		}
		return launchStub{f}
	}
	st, err = s.LaunchCheck("all", st.Revision, c.Stage)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.LaunchDeploy("all", st.Revision, c.Stage, releaseSHA, "test"); !errors.Is(err, errLaunchReview) || f.writes.Load() != 0 {
		t.Fatal("bypassed confirmation", err)
	}
	st, err = s.LaunchDeploy("all", st.Revision, c.Stage, releaseSHA, "owner/shop")
	if err != nil || !st.Targets[0].Active || f.writes.Load() != 1 {
		t.Fatal("failed to submit", err)
	}
	st, err = s.LaunchStatus("all", st.Revision, c.Stage)
	if err != nil || st.Targets[0].Active || st.Targets[0].Info.Status != "ready" {
		t.Fatal("missing receipt", err)
	}
	pub, _ := json.Marshal([]any{a, st})
	_, raw, err := s.core.Store.RoomPlugins("all")
	if err != nil || strings.Contains(string(pub)+raw, railwayAccessSecret) || !strings.Contains(raw, a.ID) {
		t.Fatal("secret copied or reference missing")
	}
	b, err := NewOrchService(s.core).readBook("all", true)
	if err != nil || b.Launch.Targets[0].Token != "" {
		t.Fatal("stored token in group")
	}
	// Verify the actual provider client checks the alias again after its
	// private preflight and before it submits a deployment.
	s.hosting = nil
	client, err := s.launchClient(b, b.Launch.Targets[0], true)
	if err != nil {
		t.Fatal(err)
	}
	real := client.(hosting.Client)
	if real.Token != railwayAccessSecret || real.BeforeRailwayDeploy == nil || real.BeforeRailwayDeploy() != nil {
		t.Fatal("missing provider guard")
	}
	a2 := railwayTestGrant(t, s, RailwayAccessGrant{Global: true})
	if a.ID == a2.ID || real.BeforeRailwayDeploy() == nil {
		t.Fatal("old client still allowed to submit")
	}
	st, err = s.LaunchOptions("all")
	if err != nil || !st.Targets[0].RailwayUnavailable || st.RailwayAccessID != a2.ID {
		t.Fatal("silent rotation")
	}
	s.forge = func(deliveryRepoSecret) deliveryForge { t.Fatal("stale target reached Git"); return nil }
	if _, err = s.LaunchCheck("all", st.Revision, c.Stage); !errors.Is(err, errRailwayAccess) {
		t.Fatal("stale check", err)
	}
	if _, err = s.LaunchDeploy("all", st.Revision, c.Stage, releaseSHA, "owner/shop"); !errors.Is(err, errRailwayAccess) {
		t.Fatal("stale deploy", err)
	}
	if _, err = s.LaunchTarget("all", st.Revision, c, ""); err == nil {
		t.Fatal("rebound retired ID")
	}
	c.RailwayAccessID = ""
	st, err = s.LaunchTarget("all", st.Revision, c, "replacement-private-key")
	if err != nil || st.Targets[0].RailwayUnavailable || st.Targets[0].Head != "" {
		t.Fatal("explicit private fallback", err)
	}
	st, err = s.LaunchTarget("all", st.Revision, c, "")
	if err != nil {
		t.Fatal("private token reuse", err)
	}
	if _, err = s.LaunchForget("all", st.Revision, c.Stage); err != nil {
		t.Fatal("cannot unbind", err)
	}
}

func TestRailwayAccessRevokedPendingRecovery(t *testing.T) {
	s, f, st := newLaunch(t)
	a := railwayTestGrant(t, s, RailwayAccessGrant{RoomID: "all"})
	c := railwayTestTarget(a.ID)
	st, err := s.LaunchTarget("all", st.Revision, c, "")
	if err != nil {
		t.Fatal(err)
	}
	s.hosting = func(launchBinding, DeliveryRepo) launchProvider { return launchStub{f} }
	st, err = s.LaunchCheck("all", st.Revision, c.Stage)
	if err != nil {
		t.Fatal(err)
	}
	st, err = s.LaunchDeploy("all", st.Revision, c.Stage, releaseSHA, "owner/shop")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.SetRailwayAccess(a.Revision, RailwayAccessGrant{Revoke: true}, ""); err != nil {
		t.Fatal(err)
	}
	s.hosting = func(launchBinding, DeliveryRepo) launchProvider { t.Fatal("revoked token used"); return nil }
	if _, err = s.LaunchStatus("all", st.Revision, c.Stage); !errors.Is(err, errRailwayAccess) {
		t.Fatal("status used old authorization", err)
	}
	if _, err = s.LaunchForget("all", st.Revision, c.Stage); !errors.Is(err, errLaunchActive) {
		t.Fatal("lost durable lock", err)
	}
	if _, err = s.LaunchResolve("all", st.Revision, c.Stage, "owner/shop"); !errors.Is(err, errLaunchActive) {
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
	st, err = s.LaunchResolve("all", b.version(), c.Stage, "owner/shop")
	if err != nil || st.Targets[0].Active || st.Targets[0].History[0].Status != "unknown" || f.writes.Load() != 1 {
		t.Fatal("manual recovery after revocation", err)
	}
	if _, err = s.LaunchForget("all", st.Revision, c.Stage); err != nil {
		t.Fatal(err)
	}
}

func TestRailwayAccessBoundRoomGeneration(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	s := NewCloudService(o.core, false)
	a := railwayTestGrant(t, s, RailwayAccessGrant{Global: true})
	room := d.Groups[1].ID
	options, err := s.LaunchOptions(room)
	if err != nil {
		t.Fatal(err)
	}
	withRepo, err := s.DeliveryRepo(room, options.Revision, DeliveryRepo{"github", "owner/shop", "main"}, gitKey)
	if err != nil {
		t.Fatal(err)
	}
	c := railwayTestTarget(a.ID)
	if _, err = s.LaunchTarget(room, withRepo.Revision, c, ""); err != nil {
		t.Fatal(err)
	}
	// Changing the room's project twice must not resurrect the previous
	// deployment approval even though its global account is still active.
	d.Groups[1].ProjectID = d.Groups[0].ProjectID
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	d.Groups[1].ProjectID = ""
	d.Groups[1].clearProject = true
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	options, err = s.LaunchOptions(room)
	if err != nil || options.RailwayAccessID != a.ID || len(options.Targets) != 1 || !options.Targets[0].RailwayUnavailable {
		t.Fatal("old binding resurrected", err)
	}
	s.forge = func(deliveryRepoSecret) deliveryForge {
		t.Fatal("contacted Git before checking room identity")
		return nil
	}
	if _, err = s.LaunchCheck(room, options.Revision, c.Stage); !errors.Is(err, errRailwayAccess) {
		t.Fatal("accepted prior room binding", err)
	}
	options, err = s.LaunchTarget(room, options.Revision, c, "")
	if err != nil || options.Targets[0].RailwayUnavailable {
		t.Fatal("explicit rebind rejected", err)
	}
}

func TestRailwayAccessRevokedDuringCheck(t *testing.T) {
	s, f, st := newLaunch(t)
	a := railwayTestGrant(t, s, RailwayAccessGrant{Global: true})
	c := railwayTestTarget(a.ID)
	st, err := s.LaunchTarget("all", st.Revision, c, "")
	if err != nil {
		t.Fatal(err)
	}
	s.hosting = func(launchBinding, DeliveryRepo) launchProvider {
		if _, err := s.SetRailwayAccess(a.Revision, RailwayAccessGrant{Revoke: true}, ""); err != nil {
			t.Fatal(err)
		}
		return launchStub{f}
	}
	if _, err = s.LaunchCheck("all", st.Revision, c.Stage); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("saved stale provider response", err)
	}
	after, err := s.LaunchOptions("all")
	if err != nil || !after.Targets[0].RailwayUnavailable || after.Targets[0].CheckedAt != 0 || after.Targets[0].Info != nil {
		t.Fatal("stale approval persisted", err)
	}
}
