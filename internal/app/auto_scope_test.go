package app

import (
	"context"
	"errors"
	"testing"

	"agentmux/internal/bootstrap"
	"agentmux/internal/cloudlogin"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

// Authorization tests exercise the public RPCs and real encrypted store.
// Only provider checks and model responses are replaced.
func grantScopedSetup(t *testing.T, s *CloudService, room, project string) LaunchState {
	t.Helper()
	before, err := s.LaunchOptions("all")
	if err != nil {
		t.Fatal(err)
	}
	old := ""
	c, k := accountTestInputs()
	c.RoomID, c.ProjectID, c.Global = room, project, room == "" && project == ""
	if before.AutoSetup != nil {
		old, k = before.AutoSetup.ID, SetupKeys{}
		c.Reauthorize = before.AutoSetup.Unavailable
	}
	worker := s.provision
	defer func() { s.provision = worker }()
	s.provision = func(_ context.Context, _ *setupGrant, step string, _ bool) error {
		if step != "check" {
			t.Fatal("authorization created a resource")
		}
		return nil
	}
	st, err := s.AutoAuthorize("all", before.Revision, old, c, k, c.Owner)
	if err != nil || st.AutoSetup == nil || st.AutoSetup.RoomID != room || st.AutoSetup.ProjectID != project || st.AutoSetup.Unavailable || st.AutoSetup.Reauthorize {
		t.Fatal("grant scope", err)
	}
	return st
}

func TestAutoScopeAuthority(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	s := NewCloudService(o.core, false)
	team, other := d.Groups[0], d.Groups[1]
	bot := grantBossTest(t, s, team.ID, false)
	s.bossTurn = func(context.Context, pluginBook, string, string, string, string) (string, error) {
		t.Fatal("out-of-scope project reached a model")
		return "", nil
	}
	s.provision = func(context.Context, *setupGrant, string, bool) error {
		t.Fatal("invalid scope reached a provider")
		return nil
	}
	reject := func(room, project string, global bool) {
		t.Helper()
		before, err := s.LaunchOptions("all")
		if err != nil {
			t.Fatal(err)
		}
		old := ""
		if before.AutoSetup != nil {
			old = before.AutoSetup.ID
		}
		c, k := accountTestInputs()
		c.RoomID, c.ProjectID, c.Global = room, project, global
		if _, err := s.AutoAuthorize("all", before.Revision, old, c, k, c.Owner); !errors.Is(err, errAutoAccount) {
			t.Fatal("invalid scope accepted", err)
		}
	}
	reject(team.ID, team.ProjectID, false)
	reject("all", "", true)
	reject(uuid.NewString(), "", false)
	reject("", uuid.NewString(), false)
	check := func(room string, allowed bool) {
		t.Helper()
		st, err := s.BossOptions(room)
		if err != nil || (st.AutoSetup != nil) != allowed {
			t.Fatalf("room %q access should be %t: %v", room, allowed, err)
		}
	}
	st := grantScopedSetup(t, s, "all", "")
	check("all", true)
	check(team.ID, false)
	if _, err := s.BossStartProject(team.ID, bot.Revision, st.AutoSetup.ID, setupTestGoal); !errors.Is(err, errSetupScope) {
		t.Fatal("a grant ID should not authorize an unrelated room", err)
	}
	reject("", "", false) // a legacy credential update must not expand access
	grantScopedSetup(t, s, "", "")
	check("all", true)
	check(team.ID, true)
	grantScopedSetup(t, s, "", team.ProjectID)
	check("all", false)
	check(other.ID, false)
	check(team.ID, true)
	d.Groups[1].ProjectID = team.ProjectID
	if _, err := o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	check(other.ID, true)
	if err := o.core.Store.DeleteProject(team.ProjectID); err != nil {
		t.Fatal(err)
	}
	check(team.ID, false)
	check(other.ID, false)
	management, err := s.LaunchOptions("all")
	if err != nil || management.AutoSetup == nil || !management.AutoSetup.Unavailable {
		t.Fatal("deleted project must remain visible for revocation", err)
	}
	if _, err := s.AutoRevoke("all", management.Revision, management.AutoSetup.ID); err != nil {
		t.Fatal(err)
	}
}

func TestAutoScopeGroupGeneration(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	s := NewCloudService(o.core, false)
	room := d.Groups[1]
	grantScopedSetup(t, s, room.ID, "")
	save := func() {
		t.Helper()
		var err error
		d, err = o.SaveRoomDirectory(d)
		if err != nil {
			t.Fatal(err)
		}
	}
	d.Groups[0].Name = "Rename another team"
	d.Groups[1].ScopeStamp = "" // older clients omit it
	save()
	check := func(allowed bool) {
		t.Helper()
		st, err := s.BossOptions(room.ID)
		if err != nil || (st.AutoSetup != nil) != allowed {
			t.Fatalf("room access should be %t: %v", allowed, err)
		}
	}
	check(true)
	d.Groups[1].ProjectID = d.Groups[0].ProjectID
	save()
	check(false)
	d.Groups[1] = room
	d.Groups[1].clearProject = true
	save()
	check(false)
	grantScopedSetup(t, s, room.ID, "")
	check(true)
	room = d.Groups[1]
	d.Groups = d.Groups[:1]
	save()
	d.Groups = append(d.Groups, room) // same ID and attempted replay of prior stamp
	save()
	check(false)
	// An infrastructure-only edit reuses the Git credential. It must not
	// silently grant access to a different group with the same ID.
	stale, err := s.LaunchOptions("all")
	if err != nil || stale.AutoSetup == nil || !stale.AutoSetup.Unavailable {
		t.Fatal("stale account missing", err)
	}
	s.provision = func(context.Context, *setupGrant, string, bool) error {
		t.Fatal("unconfirmed reauthorization reached a provider")
		return nil
	}
	replacement := AutoSetup{Provider: stale.AutoSetup.Provider, Owner: stale.AutoSetup.Owner, RoomID: room.ID}
	if _, err := s.AutoAuthorize("all", stale.Revision, stale.AutoSetup.ID, replacement, SetupKeys{}, replacement.Owner); !errors.Is(err, errAutoAccount) {
		t.Fatal("credentials transferred to a recreated group", err)
	}
	check(false)
	grantScopedSetup(t, s, room.ID, "")
	check(true)
}

func TestAutoScopeChildCanOnlyFinishOriginalPlan(t *testing.T) {
	s := newSetupTest(t).s
	ai, err := s.DefaultAssistant()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetDefaultAssistant(ai.Revision, DefaultAssistantGrant{RoomID: "all", Provider: "openai", Model: "gpt-4.1-mini"}, bossTestKey); err != nil {
		t.Fatal(err)
	}
	st := grantScopedSetup(t, s, "all", "")
	s.bossTurn = func(context.Context, pluginBook, string, string, string, string) (string, error) {
		return gitOnlyPlan, nil
	}
	s.provision = func(context.Context, *setupGrant, string, bool) error { return errors.New("interrupted") }
	result, err := s.BossStartProject("all", st.Revision, st.AutoSetup.ID, setupTestGoal)
	if err != nil || len(result.Messages) != 2 || result.Messages[1].Assistant == nil {
		t.Fatal("project request", err)
	}
	s.core.setups.wg.Wait()
	child := result.Messages[1].Assistant.SetupRoom
	paused, err := s.BossOptions(child)
	if err != nil || paused.AutoSetup != nil || paused.Enabled || paused.Setup == nil || paused.Setup.Status != "paused" {
		t.Fatal("isolated child inherited access or lost its plan", err)
	}
	grantScopedSetup(t, s, child, "")
	if _, err = s.SetupResume(child, paused.Revision, paused.Setup.ID); !errors.Is(err, errAutoAccount) {
		t.Fatal("a child grant cannot resume a plan from an unauthorized parent", err)
	}
	updated := grantScopedSetup(t, s, "all", "")
	s.provision = func(_ context.Context, f *setupGrant, step string, _ bool) error {
		switch step {
		case "check":
		case "repository":
			f.Repo = bootstrap.GitRepo{ID: "123", Base: "main", Head: setupInitial, RequestID: f.Marker}
			f.State.Base = "main"
		case "staging":
			f.Repo.Staging = setupInitial
		default:
			return errSetupScope
		}
		return nil
	}
	if _, err := s.SetupResume(child, paused.Revision, paused.Setup.ID); err != nil {
		t.Fatal(err)
	}
	s.core.setups.wg.Wait()
	if _, err := s.AutoRevoke("all", updated.Revision, updated.AutoSetup.ID); err != nil {
		t.Fatal(err)
	}
	done, err := s.LaunchOptions(child)
	if err != nil || done.AutoSetup != nil || done.Repo == nil || done.Setup == nil || done.Setup.Status != "ready" {
		t.Fatal("revocation of future setup affected a completed binding", err)
	}
}

func TestAutoScopeStaleCheckpoints(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	s := NewCloudService(o.core, false)
	room := d.Groups[0]
	ai, err := s.DefaultAssistant()
	if err != nil {
		t.Fatal(err)
	}
	ai, err = s.SetDefaultAssistant(ai.Revision, DefaultAssistantGrant{ProjectID: room.ProjectID, Provider: "openai", Model: "gpt-4.1-mini"}, bossTestKey)
	if err != nil {
		t.Fatal(err)
	}
	grant := grantScopedSetup(t, s, "", room.ProjectID)
	// Simulate revocation after the provider's reply was checked, right
	// before committing the result. The book and directory are unchanged.
	b, err := o.readBook(room.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.AutoRevoke("all", grant.Revision, grant.AutoSetup.ID); err != nil {
		t.Fatal(err)
	}
	if err := b.persistGuarded(s.core, store.RoomPluginGuard{AccountRevision: b.account.revision}); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("persisted a revoked setup grant", err)
	}
	if _, err := s.SetDefaultAssistant(ai.Revision, DefaultAssistantGrant{}, ""); err != nil {
		t.Fatal(err)
	}
	if err := b.persist(s.core); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("persisted a revoked assistant", err)
	}
	grantScopedSetup(t, s, "", room.ProjectID)
	b, err = o.readBook(room.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.core.Store.DeleteProject(room.ProjectID); err != nil {
		t.Fatal(err)
	}
	if err := b.persistGuarded(s.core, store.RoomPluginGuard{AccountRevision: b.account.revision, ProjectID: room.ProjectID}); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("persisted a deleted project's checkpoint", err)
	}
}

func TestAutoScopeProjectDeletedDuringApproval(t *testing.T) {
	for _, provider := range []string{"codex", "github"} {
		t.Run(provider, func(t *testing.T) {
			o, d, _, _, _ := newPluginTest(t)
			s := NewCloudService(o.core, true)
			g := d.Groups[0]
			var err error
			if provider == "codex" {
				s.inspect = func(context.Context, string) (cloudlogin.Status, error) {
					return cloudlogin.Status{Installed: true, SignedIn: true, Identity: "session"}, o.core.Store.DeleteProject(g.ProjectID)
				}
				st, e := s.DefaultAssistant()
				if e != nil {
					t.Fatal(e)
				}
				_, err = s.SetDefaultAssistant(st.Revision, DefaultAssistantGrant{Provider: provider, Identity: "session", RoomID: g.ID}, "")
			} else {
				s.provision = func(context.Context, *setupGrant, string, bool) error {
					return o.core.Store.DeleteProject(g.ProjectID)
				}
				st, e := s.LaunchOptions("all")
				if e != nil {
					t.Fatal(e)
				}
				scope, keys := accountTestInputs()
				scope.ProjectID = g.ProjectID
				_, err = s.AutoAuthorize("all", st.Revision, "", scope, keys, scope.Owner)
			}
			if !errors.Is(err, store.ErrRoomPluginsChanged) {
				t.Fatal("retained grant after its project was removed", err)
			}
		})
	}
}
