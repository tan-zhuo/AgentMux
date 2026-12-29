package app

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"agentmux/internal/cloudlogin"
	"agentmux/internal/plugin"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

type cloudTestHost struct {
	plugin.Hosted
	create func(string) (plugin.HostedEnvironment, error)
}

func (h cloudTestHost) Get(_ context.Context, id string) (plugin.HostedEnvironment, error) {
	return plugin.HostedEnvironment{ID: id, Status: "ready"}, nil
}
func (h cloudTestHost) Create(_ context.Context, _ plugin.HostedSpec, id string) (plugin.HostedEnvironment, error) {
	return h.create(id)
}
func TestCloudPersonalBinding(t *testing.T) {
	o, _, _ := newRoomFixture(t)
	web := NewCloudService(o.core, false)
	desktop := NewCloudService(o.core, true)
	ctxIdentity := "original-account-id"
	input := CloudInput{Name: "X", Provider: "codex", Identity: ctxIdentity, EnvironmentID: "env_1", Branch: "feature/v1", Repository: "project/service"}
	desktop.inspect = func(context.Context, string) (cloudlogin.Status, error) {
		return cloudlogin.Status{Installed: true, SignedIn: true, Identity: ctxIdentity, CloudMode: "codex-env", Label: "a***@example.com"}, nil
	}
	if _, err := web.Login("codex"); err == nil {
		t.Fatal("web launched CLI")
	}
	if _, err := web.Inspect("claude"); err == nil {
		t.Fatal("web inspected user")
	}
	s, err := web.List("all")
	if err != nil || s.Desktop || len(s.Accounts) != 0 {
		t.Fatal(s, err)
	}
	if _, err = web.Connect("all", s.Revision, input, ""); err == nil {
		t.Fatal("web connected CLI")
	}
	if _, err = desktop.Connect("all", s.Revision, input, "never-accept-api-key"); err == nil {
		t.Fatal("mixed credentials")
	}
	var calls int
	desktop.run = func(_ context.Context, args ...string) (string, error) {
		switch args[1] {
		case "list":
			if !slices.Equal(args, []string{"cloud", "list", "--env", "env_1", "--limit", "1", "--json"}) {
				t.Fatal("wrong env")
			}
			return "", nil
		case "exec":
			if !slices.Equal(args, []string{"cloud", "exec", "--env", "env_1", "--branch", "feature/v1", codexBootstrap}) {
				t.Fatal("unexpected bootstrap args")
			}
			calls++
			return "task_123", nil
		case "status":
			if args[2] != "task_123" {
				t.Fatal("wrong task")
			}
			return "task-ready", nil
		}
		t.Fatal("unexpected command")
		return "", nil
	}
	invalid := input
	invalid.Branch = "-h"
	if _, err = desktop.Connect("all", s.Revision, invalid, ""); err == nil {
		t.Fatal("accepted option as branch")
	}
	s, err = desktop.Connect("all", s.Revision, input, "")
	if err != nil || !s.Desktop || len(s.Accounts) != 1 {
		t.Fatal(err)
	}
	body, _ := json.Marshal(s)
	if strings.Contains(string(body), ctxIdentity) {
		t.Fatal("account proof leaked")
	}
	id := s.Accounts[0].ID
	for _, op := range []func(string, int64, string) (CloudState, error){web.Refresh, web.Disconnect, web.Boot} {
		if _, err = op("all", s.Revision, id); !errors.Is(err, errDesktopLogin) {
			t.Fatal("web used desktop", err)
		}
	}
	ctxIdentity = "another"
	if _, err = desktop.Boot("all", s.Revision, id); err == nil || calls != 0 {
		t.Fatal("sent task to new user")
	}
	s, err = desktop.Refresh("all", s.Revision, id)
	if err != nil || s.Accounts[0].Status != "switched" {
		t.Fatal(s, err)
	}
	ctxIdentity = input.Identity
	s, err = desktop.Refresh("all", s.Revision, id)
	if err != nil || s.Accounts[0].Status != "linked" {
		t.Fatal("recovery failed")
	}
	rev := s.Revision
	s, err = desktop.Boot("all", s.Revision, id)
	if err != nil || calls != 1 || s.Accounts[0].Status != "submitted" || s.Accounts[0].TaskID != "task_123" {
		t.Fatal(s, err)
	}
	if _, err = desktop.Boot("all", rev, id); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("accepted stale boot")
	}
	s, err = desktop.Refresh("all", s.Revision, id)
	if err != nil || s.Accounts[0].Status != "task-ready" {
		t.Fatal(s, err)
	}
	if _, err = desktop.Boot("all", s.Revision, id); err == nil || calls != 1 {
		t.Fatal("duplicate boot")
	}
	s, err = desktop.Disconnect("all", s.Revision, id)
	if err != nil || len(s.Accounts) > 0 {
		t.Fatal("disconnect", err)
	}
}

func TestCloudProvisionConsentAndScope(t *testing.T) {
	o, d, a, _, plugins := newPluginTest(t)
	g := d.Groups[0].ID
	service := NewCloudService(o.core, false)
	in := CloudInput{Name: "QA", Provider: "anthropic", AgentID: a}
	const key = "secret-not-in-account-projections"
	n := 0
	service.hosted = func(p, k string) hostedClient {
		if p != "anthropic" || k != key {
			t.Fatal("key sent to wrong destination")
		}
		return cloudTestHost{Hosted: plugin.Hosted{Provider: p, Key: k}, create: func(id string) (plugin.HostedEnvironment, error) {
			n++
			if !roomUUID(id) {
				t.Fatal("bad request id")
			}
			s, err := service.List(g)
			if err != nil || s.Accounts[len(s.Accounts)-1].Status != "unknown" {
				t.Fatal("approval not consumed before POST")
			}
			if n > 1 {
				return plugin.HostedEnvironment{}, context.DeadlineExceeded
			}
			return plugin.HostedEnvironment{ID: "env_cloud", Status: "configured", Name: "Dev"}, nil
		}}
	}
	s, err := service.List(g)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = service.Provision(g, s.Revision, in, key, plugin.HostedSpec{Name: "Dev", NPM: []string{"--bad"}}); err == nil || n != 0 {
		t.Fatal("accepted unsafe initialization")
	}
	other := in
	other.AgentID = uuid.NewString()
	if _, err = service.Provision(g, s.Revision, other, key, plugin.HostedSpec{Name: "Dev"}); err == nil || n != 0 {
		t.Fatal("out of group")
	}
	old := s.Revision
	s, err = service.Provision(g, s.Revision, in, key, plugin.HostedSpec{Name: "Dev"})
	if err != nil || n != 1 || s.Accounts[0].Status != "configured" {
		t.Fatal(s, err)
	}
	if _, err = service.Provision(g, old, in, key, plugin.HostedSpec{Name: "Dev"}); err == nil || n != 1 {
		t.Fatal("replayed POST")
	}
	raw, _ := json.Marshal(s)
	if strings.Contains(string(raw), key) {
		t.Fatal("key leaked")
	}
	if _, err = o.PluginSave(g, plugins.Revision, PluginConnection{}, ""); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("plugin edits may clobber credentials")
	}
	plugins, err = o.RoomPlugins(g)
	if err != nil || len(plugins.Connections) != 0 {
		t.Fatal("account exposed as plugin")
	}
	_, err = o.PluginSave(g, plugins.Revision, PluginConnection{Kind: "mcp", Endpoint: "https://mcp.example.com/tools", Name: "Docs"}, "")
	if err != nil {
		t.Fatal(err)
	}
	s, err = service.List(g)
	if err != nil || len(s.Accounts) != 1 {
		t.Fatal("account lost after plugin edit")
	}
	s, err = service.Refresh(g, s.Revision, s.Accounts[0].ID)
	if err != nil || s.Accounts[0].Status != "ready" {
		t.Fatal(err)
	}
	in.Name = "QA 2"
	if _, err = service.Provision(g, s.Revision, in, key, plugin.HostedSpec{Name: "Dev"}); !errors.Is(err, errCloudUnknown) || n != 2 {
		t.Fatal("lost timeout", err)
	}
	if _, err = service.Provision(g, s.Revision, in, key, plugin.HostedSpec{Name: "Dev"}); err == nil || n != 2 {
		t.Fatal("duplicated timed out create")
	}
	s, _ = service.List(g)
	if s.Accounts[1].Status != "unknown" {
		t.Fatal("unverified status")
	}
	elsewhere, err := service.List(d.Groups[1].ID)
	if err != nil || len(elsewhere.Accounts) != 0 {
		t.Fatal("wrong room")
	}
	d.Groups[0].clearProject = true
	d.Groups[0].ProjectID = ""
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	s, _ = service.List(g)
	if _, err = service.Refresh(g, s.Revision, s.Accounts[0].ID); err == nil || !s.Accounts[0].ProjectMismatch {
		t.Fatal("wrong project")
	}
	s, err = service.Disconnect(g, s.Revision, s.Accounts[0].ID)
	_, body, _ := o.core.Store.RoomPlugins(g)
	if err != nil || strings.Contains(body, key) {
		t.Fatal("key retained after disconnect")
	}
}
