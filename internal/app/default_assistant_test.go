package app

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"agentmux/internal/bootstrap"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

const sharedKey = "only-in-default-80473<sam>&"

func setDefaultTest(t *testing.T, s *CloudService, grant DefaultAssistantGrant, key string) DefaultAssistantState {
	t.Helper()
	before, err := s.DefaultAssistant()
	if err != nil {
		t.Fatal(err)
	}
	got, err := s.SetDefaultAssistant(before.Revision, grant, key)
	if err != nil || got.Revision == before.Revision || got.Provider != grant.Provider || got.Unavailable || got.ID == before.ID {
		t.Fatal("grant not updated", err)
	}
	if _, err := s.SetDefaultAssistant(before.Revision, grant, key); err == nil {
		t.Fatal("replayed stale grant")
	}
	return got
}

func expectDefaultTest(t *testing.T, s *CloudService, room, id string) BossState {
	t.Helper()
	st, err := s.BossOptions(room)
	if err != nil || st.Enabled != (id != "") || st.Inherited != (id != "") || st.DefaultID != id {
		t.Fatalf("unexpected group state: %+v, %v", st, err)
	}
	if visible := slices.ContainsFunc(st.Sources, func(c BossSource) bool { return c.ID == defaultSource }); visible != (id != "") {
		t.Fatal("source did not follow authorization scope")
	}
	return st
}

func TestDefaultAssistantPersistenceAndRotation(t *testing.T) {
	x := newSetupTest(t)
	s := x.s
	grant := DefaultAssistantGrant{Provider: "openai", Model: "gpt-4.1-mini", Auto: true}
	before, err := s.DefaultAssistant()
	if err != nil || before.ID != "" || before.Provider != "" || before.Auto || len(before.Models) < 4 {
		t.Fatal("unexpected fresh profile", err)
	}
	a := setDefaultTest(t, s, grant, sharedKey)
	first := expectDefaultTest(t, s, "all", a.ID)
	for _, secret := range []string{sharedKey, `only-in-default-80473\u003csam\u003e\u0026`} {
		if _, err := s.BossSpeak("all", first.Revision, "", secret); err == nil {
			t.Fatal("accepted a shared credential in chat")
		}
	}
	if rev, raw, err := s.core.Store.RoomPlugins("all"); err != nil || rev != 0 || raw != "" {
		t.Fatal("reading status wrote to a group")
	}
	s.bossTurn = func(_ context.Context, b pluginBook, id, model, system, input string) (string, error) {
		ai, personal, err := s.bossTarget(b, id, model)
		if err != nil || ai.Token != sharedKey || personal != nil || model != grant.Model || strings.Contains(system+input, sharedKey) {
			t.Fatal("wrong shared account resolution", err)
		}
		return bossTestTeam, nil
	}
	got, err := s.BossSpeak("all", first.Revision, "", "only-first-conversation")
	if err != nil || len(got.State.Employees) != 2 || !got.State.Inherited || len(got.Messages) != 2 {
		t.Fatal("first default turn", err)
	}
	_, body, err := s.core.Store.RoomPlugins("all")
	pub, _ := json.Marshal([]any{got, first, a})
	if err != nil || strings.Contains(body+string(pub), "only-in-default-80473") || !strings.Contains(body, a.ID) {
		t.Fatal("room copied a credential or lost its reference", err)
	}
	if err = s.core.Store.Close(); err != nil {
		t.Fatal(err)
	}
	x.open(t)
	s = x.s
	reopened := expectDefaultTest(t, s, "all", a.ID)
	if reopened.Revision != got.State.Revision {
		t.Fatal("restart lost shared authorization")
	}
	next := setDefaultTest(t, s, grant, "next-conversation-key-10933")
	if _, err := s.BossSpeak("all", reopened.Revision, "", "old draft"); err == nil {
		t.Fatal("draft rerouted to new credential")
	}
	rotated := expectDefaultTest(t, s, "all", next.ID)
	if len(rotated.Employees) != 2 {
		t.Fatal("missing prior employees")
	}
	s.bossTurn = func(_ context.Context, b pluginBook, id, model, _, input string) (string, error) {
		ai, _, err := s.bossTarget(b, id, model)
		if err != nil || ai.Token != "next-conversation-key-10933" || strings.Contains(input, "only-first-conversation") {
			t.Fatal("context leaked across accounts", err)
		}
		return `{"reply":"ok","hires":[]}`, nil
	}
	if _, err = s.BossSpeak("all", rotated.Revision, rotated.Employees[0].ID, "hello"); err != nil {
		t.Fatal(err)
	}
	setDefaultTest(t, s, DefaultAssistantGrant{}, "")
	expectDefaultTest(t, s, "all", "")
	_, raw, err := s.core.Store.RoomPlugins(store.DefaultAssistantID)
	if err != nil || strings.Contains(raw, "next-conversation-key") {
		t.Fatal("revocation retained a key", err)
	}
}

func TestDefaultAssistantScopeAndLocalOverrides(t *testing.T) {
	o, member, _ := newRoomFixture(t)
	s := NewCloudService(o.core, false)
	projects, err := s.core.Store.ListProjects()
	if err != nil {
		t.Fatal(err)
	}
	project := projects[0].ID
	left, right := uuid.NewString(), uuid.NewString()
	d, err := o.SaveRoomDirectory(RoomDirectory{Groups: []RoomGroup{
		{ID: left, Name: "Left", MemberIDs: []string{member}, ProjectID: project},
		{ID: right, Name: "Right", MemberIDs: []string{member}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	spec := DefaultAssistantGrant{Provider: "gemini", Model: "gemini-2.5-flash", RoomID: "all"}
	a := setDefaultTest(t, s, spec, sharedKey)
	expectDefaultTest(t, s, "all", a.ID)
	expectDefaultTest(t, s, left, "")
	for _, bad := range []DefaultAssistantGrant{
		{Provider: "gemini", Model: spec.Model, RoomID: "all", ProjectID: project},
		{Provider: "gemini", Model: spec.Model, RoomID: "all", Global: true},
		{Provider: "gemini", Model: spec.Model, Global: false}, // no scope fields in an older client
		{Provider: "gemini", Model: spec.Model, RoomID: uuid.NewString()},
		{Provider: "gemini", Model: spec.Model, ProjectID: uuid.NewString()},
		{Provider: "openai", Model: "gpt-4.1-mini", Global: true},
		{Provider: "gemini", Model: spec.Model, Identity: "invalid", Global: true},
	} {
		if _, err := s.SetDefaultAssistant(a.Revision, bad, ""); err == nil {
			t.Fatal("granted unknown scope, provider or credential reuse")
		}
	}
	spec.RoomID, spec.ProjectID = "", project
	a = setDefaultTest(t, s, spec, "")
	expectDefaultTest(t, s, "all", "")
	expectDefaultTest(t, s, left, a.ID)
	noAccess := expectDefaultTest(t, s, right, "")
	if _, err := s.BossSet(right, noAccess.Revision, BossGrant{SourceID: defaultSource}, ""); err == nil {
		t.Fatal("opt-in bypassed project restriction")
	}
	if _, err := s.BossSet(right, noAccess.Revision, BossGrant{}, ""); err != nil {
		t.Fatal(err)
	}
	grantBossTest(t, s, left, false)
	spec.ProjectID, spec.Global = "", true
	a = setDefaultTest(t, s, spec, "")
	own, err := s.BossOptions(left)
	if err != nil || !own.Enabled || own.Inherited || own.SourceID != "direct" {
		t.Fatal("overrode a local credential", err)
	}
	disabled, err := s.BossOptions(right)
	if err != nil || disabled.Enabled || disabled.Inherited {
		t.Fatal("overrode explicit opt-out", err)
	}
	for _, item := range []struct {
		room string
		rev  int64
	}{{left, own.Revision}, {right, disabled.Revision}} {
		if st, err := s.BossSet(item.room, item.rev, BossGrant{SourceID: defaultSource}, ""); err != nil || st.DefaultID != a.ID {
			t.Fatal("cannot opt back in", err)
		}
	}
	spec.RoomID, spec.Global = left, false
	a = setDefaultTest(t, s, spec, "")
	expectDefaultTest(t, s, left, a.ID)
	expectDefaultTest(t, s, right, "")
	leftGroup := d.Groups[0]
	d.Groups = d.Groups[1:]
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	d.Groups = append(d.Groups, leftGroup)
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	expectDefaultTest(t, s, left, "")
	stale, err := s.DefaultAssistant()
	if err != nil || !stale.Unavailable {
		t.Fatal("reused group ID restored an old scope")
	}
	if _, err := s.SetDefaultAssistant(a.Revision, spec, "replacement-key"); !errors.Is(err, errDefaultAssistant) {
		t.Fatal("stale page rewrote a recreated group's authorization", err)
	}
	for _, target := range []DefaultAssistantGrant{
		spec,
		{Provider: spec.Provider, Model: spec.Model, RoomID: right},
		{Provider: spec.Provider, Model: spec.Model, ProjectID: project},
		{Provider: spec.Provider, Model: spec.Model, Global: true},
	} {
		if _, err := s.SetDefaultAssistant(stale.Revision, target, ""); err == nil || !strings.Contains(err.Error(), "API Key") {
			t.Fatal("reused a key from a removed group", err)
		}
	}
	expectDefaultTest(t, s, left, "")
	expectDefaultTest(t, s, right, "")
	expectDefaultTest(t, s, "all", "")
	a = setDefaultTest(t, s, spec, "replacement-key")
	expectDefaultTest(t, s, left, a.ID)
	spec.RoomID, spec.ProjectID = "", project
	setDefaultTest(t, s, spec, "")
	if err = s.core.Store.DeleteProject(project); err != nil {
		t.Fatal(err)
	}
	expectDefaultTest(t, s, left, "")
	setDefaultTest(t, s, DefaultAssistantGrant{}, "") // stale scope is still revocable
}

func TestDefaultAssistantReuseAfterProjectDeletion(t *testing.T) {
	for _, scope := range []string{"project", "group"} {
		t.Run(scope, func(t *testing.T) {
			o, d, _, _, _ := newPluginTest(t)
			s := NewCloudService(o.core, false)
			g := d.Groups[0]
			spec := DefaultAssistantGrant{Provider: "openai", Model: "gpt-4.1-mini", ProjectID: g.ProjectID}
			if scope == "group" {
				spec.ProjectID, spec.RoomID = "", g.ID
			}
			a := setDefaultTest(t, s, spec, sharedKey)
			target, err := s.core.Store.SaveProject(store.Project{Name: "other"})
			if err != nil {
				t.Fatal(err)
			}
			// Simulate deletion after reading the old grant but before the
			// write. Neither version changes when a project is removed.
			b, err := o.readBook("all", true)
			if err != nil || b.defaultAI.unavailable {
				t.Fatal("failed to load valid authorization", err)
			}
			if err := s.core.Store.DeleteProject(g.ProjectID); err != nil {
				t.Fatal(err)
			}
			for _, next := range []DefaultAssistantGrant{
				{Provider: spec.Provider, Model: spec.Model, ProjectID: target.ID},
				{Provider: spec.Provider, Model: spec.Model, Global: true},
			} {
				if _, err := s.replaceDefaultAssistant(b, next, ""); !errors.Is(err, store.ErrRoomPluginsChanged) {
					t.Fatal("deletion during save transferred a key", err)
				}
				if _, err := s.SetDefaultAssistant(a.Revision, next, ""); err == nil || !strings.Contains(err.Error(), "API Key") {
					t.Fatal("saved a key from a deleted project", err)
				}
			}
			stale, err := s.DefaultAssistant()
			if err != nil || !stale.Unavailable || stale.ID != a.ID || stale.Revision != a.Revision {
				t.Fatal("invalid replacement modified the old grant", err)
			}
			setDefaultTest(t, s, DefaultAssistantGrant{}, "")
		})
	}
}

func TestDefaultAssistantPersonalDesktopOnly(t *testing.T) {
	for _, provider := range []string{"codex", "claude"} {
		t.Run(provider, func(t *testing.T) {
			o, _, _ := newRoomFixture(t)
			s, account := desktopDeliveryFixture(t, provider)
			s.core = o.core
			web := NewCloudService(o.core, false)
			before, err := web.DefaultAssistant()
			if err != nil {
				t.Fatal(err)
			}
			grant := DefaultAssistantGrant{Provider: provider, Identity: account.Identity}
			if _, err = web.SetDefaultAssistant(before.Revision, grant, ""); err == nil {
				t.Fatal("web authorized local CLI")
			}
			if _, err = s.SetDefaultAssistant(before.Revision, DefaultAssistantGrant{Provider: provider, Identity: "wrong"}, ""); err == nil {
				t.Fatal("wrong CLI identity accepted")
			}
			a := setDefaultTest(t, s, grant, "")
			st := expectDefaultTest(t, s, "all", a.ID)
			b, err := o.readBook("all", true)
			if err != nil {
				t.Fatal(err)
			}
			_, personal, err := s.bossTarget(b, st.SourceID, st.Model)
			if err != nil || personal == nil || personal.Identity != account.Identity || personal.Key != "" {
				t.Fatal("wrong personal identity", err)
			}
			if _, _, err := web.bossTarget(b, st.SourceID, st.Model); err == nil {
				t.Fatal("web resolved local account")
			}
			remote := expectDefaultTest(t, web, "all", "")
			if !remote.Unavailable {
				t.Fatal("CLI restriction should be visible")
			}
			if _, err = web.BossSpeak("all", st.Revision, "", "message"); err == nil {
				t.Fatal("web ran local CLI")
			}
			pub, _ := json.Marshal([]any{a, st, remote, b})
			if strings.Contains(string(pub), account.Identity) {
				t.Fatal("personal identity in response or group snapshot")
			}
		})
	}
}

func TestDefaultAssistantRevocationDuringTurn(t *testing.T) {
	s := newSetupTest(t).s
	a := setDefaultTest(t, s, DefaultAssistantGrant{Provider: "deepseek", Model: "deepseek-v4-flash"}, sharedKey)
	st := expectDefaultTest(t, s, "all", a.ID)
	s.bossTurn = func(ctx context.Context, _ pluginBook, _, _, _, _ string) (string, error) {
		setDefaultTest(t, s, DefaultAssistantGrant{}, "")
		if !errors.Is(context.Cause(ctx), errBossChanged) {
			t.Fatal("revocation did not cancel turn")
		}
		return bossTestTeam, nil
	}
	if _, err := s.BossSpeak("all", st.Revision, "", "test"); !errors.Is(err, errBossChanged) {
		t.Fatal("late answer committed", err)
	}
	if messages, err := s.core.Store.RoomMessages("all", 0); err != nil || len(messages) > 0 {
		t.Fatal("late answer in chat")
	}
}

func TestDefaultAssistantChildIsolation(t *testing.T) {
	s := newSetupTest(t).s
	a := setDefaultTest(t, s, DefaultAssistantGrant{Provider: "anthropic", Model: "claude-sonnet-4-6", RoomID: "all", Auto: true}, sharedKey)
	state := enableTestAccount(t, s)
	s.bossTurn = func(context.Context, pluginBook, string, string, string, string) (string, error) {
		return gitOnlyPlan, nil
	}
	s.provision = func(_ context.Context, f *setupGrant, step string, _ bool) error {
		switch step {
		case "repository":
			f.Repo = bootstrap.GitRepo{ID: "123", Base: "main", Head: setupInitial, RequestID: f.Marker}
			f.State.Base = "main"
		case "staging":
			f.Repo.Staging = f.Repo.Head
		}
		return nil
	}
	got, err := s.BossStartProject("all", state.Revision, state.AutoSetup.ID, setupTestGoal)
	if err != nil || len(got.Messages) != 2 {
		t.Fatal("first turn failed", err)
	}
	s.core.setups.wg.Wait()
	child := got.Messages[1].Assistant.SetupRoom
	expectDefaultTest(t, s, "all", a.ID)
	st := expectDefaultTest(t, s, child, "")
	if st.Setup == nil || st.Setup.Status != "ready" {
		t.Fatal("approved project could not finish")
	}
	if _, err = s.BossSpeak(child, st.Revision, "", "new task"); err == nil {
		t.Fatal("unauthorized child granted chat access")
	}
}

func TestDefaultAssistantRotationDisarmsOneOffSetup(t *testing.T) {
	s := newSetupTest(t).s
	grant := DefaultAssistantGrant{Provider: "openai", Model: "gpt-4.1-mini"}
	a := setDefaultTest(t, s, grant, sharedKey)
	st := expectDefaultTest(t, s, "all", a.ID)
	spec, keys := setupScope()
	before, err := s.SetupAuthorize("all", st.Revision, spec, keys, spec.Repository)
	if err != nil || before.Setup == nil || before.Setup.Status != "armed" {
		t.Fatal("failed to arm", err)
	}
	a = setDefaultTest(t, s, grant, "replacement-key-8991")
	st = expectDefaultTest(t, s, "all", a.ID)
	if st.Setup != nil {
		t.Fatal("one-off approval inherited by another assistant")
	}
	if _, err = s.BossStartProject("all", st.Revision, before.Setup.ID, setupTestGoal); err == nil {
		t.Fatal("replacement assistant started old plan")
	}
}
