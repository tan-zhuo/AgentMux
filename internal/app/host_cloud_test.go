package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"agentmux/internal/cloudlogin"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

func hostCloudFixture(t *testing.T, o *OrchService) *CloudService {
	t.Helper()
	s := NewCloudService(o.core, true)
	s.hosted = func(string, string) hostedClient { return cloudTestHost{} }
	s.inspect = func(_ context.Context, provider string) (cloudlogin.Status, error) {
		return cloudlogin.Status{Installed: true, SignedIn: true, Identity: "private-proof", Label: "private-label", CloudMode: provider + "-env"}, nil
	}
	s.run = func(_ context.Context, args ...string) (string, error) {
		switch args[1] {
		case "list":
			return "", nil
		case "exec":
			return "private_task_1", nil
		case "status":
			return "task-ready", nil
		default:
			t.Fatal("unexpected command", args[1])
			return "", nil
		}
	}
	return s
}

func linkTestCloud(t *testing.T, s *CloudService, group string, in CloudInput) CloudState {
	t.Helper()
	state, err := s.List(group)
	if err != nil {
		t.Fatal(err)
	}
	key := "private-api-key"
	if personal(in.Provider) {
		in.Identity, key = "private-proof", ""
	}
	state, err = s.Connect(group, state.Revision, in, key)
	if err != nil {
		t.Fatal(err)
	}
	return state
}

func TestHostCloudReadOnlyProjection(t *testing.T) {
	o, d, member, _, _ := newPluginTest(t)
	s := hostCloudFixture(t, o)
	g := d.Groups[0]
	// Personal login alone, a Claude note, and a CLI without Codex Cloud
	// support must not appear as hosted environments.
	linkTestCloud(t, s, "all", CloudInput{Name: "login-only", Provider: "codex"})
	linkTestCloud(t, s, "all", CloudInput{Name: "local-claude", Provider: "claude", EnvironmentID: "a_note"})
	fallback := hostCloudFixture(t, o)
	fallback.inspect = func(context.Context, string) (cloudlogin.Status, error) {
		return cloudlogin.Status{SignedIn: true, Identity: "private-proof", CloudMode: "codex-default"}, nil
	}
	linkTestCloud(t, fallback, "all", CloudInput{Name: "local-codex", Provider: "codex", EnvironmentID: "other_note"})
	state := linkTestCloud(t, s, "all", CloudInput{Name: "Ops", Provider: "codex", EnvironmentID: "env_test", Repository: "acme/core", Branch: "feature"})
	id := state.Accounts[len(state.Accounts)-1].ID
	state, err := s.Boot("all", state.Revision, id)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Refresh("all", state.Revision, id); err != nil {
		t.Fatal(err)
	}
	bound := linkTestCloud(t, s, g.ID, CloudInput{Name: "Dev", Provider: "openai", AgentID: member, EnvironmentID: "env_test"})
	repo := DeliveryRepo{Provider: "github", Repository: "acme/docs", Base: "main"}
	if _, err := s.DeliveryRepo(g.ID, bound.Revision, repo, "private-git-token"); err != nil {
		t.Fatal(err)
	}
	linkTestCloud(t, s, d.Groups[1].ID, CloudInput{Name: "Dev", Provider: "openai", EnvironmentID: "env_test"})
	before, err := s.List(g.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, desktop := range []bool{false, true} {
		reader := &CloudService{core: o.core, desktop: desktop} // no provider clients, CLI or platform login
		view, err := reader.HostCloud()
		if err != nil || view.Desktop != desktop || view.Count != 3 || len(view.Environments) != 3 || len(view.Groups) != 3 {
			t.Fatal(view, err)
		}
		raw, _ := json.Marshal(view)
		for _, forbidden := range []string{"private", "login-only", "local-claude", "local-codex", "a_note", "other_note", "identity", "taskId", "label"} {
			if strings.Contains(string(raw), forbidden) {
				t.Fatal("unexpected data in cloud summary", forbidden)
			}
		}
		for _, row := range view.Environments {
			switch row.RoomID {
			case "all":
				if row.Provider != "codex" || row.SetupStatus != "task-ready" || row.RepositoryNote != "acme/core" || row.BranchNote != "feature" || row.Repo != nil {
					t.Fatal(row)
				}
			case g.ID:
				if row.Member == "" || row.Repo == nil || *row.Repo != repo || row.Status != "ready" || row.CheckedAt <= 0 {
					t.Fatal(row)
				}
			case d.Groups[1].ID:
				if row.Repo != nil || row.Member != "" || row.SetupStatus != "" {
					t.Fatal("cross-group metadata leak")
				}
			default:
				t.Fatal(row)
			}
		}
	}
	after, err := s.List(g.ID)
	if err != nil || before.Revision != after.Revision {
		t.Fatal("read modified a cloud record", err)
	}
	if err := o.core.Store.DeleteAgent(member); err != nil {
		t.Fatal(err)
	}
	if view, err := s.HostCloud(); err != nil || view.Count != 2 {
		t.Fatal("missing employee was counted", view, err)
	}
}

func TestHostCloudPreservesLegacyScopeAndRejectsRebinding(t *testing.T) {
	for _, legacy := range []bool{false, true} {
		o, d, _, _, _ := newPluginTest(t)
		if legacy {
			d.Groups[0].ScopeStamp = ""
			raw, _ := json.Marshal(d)
			if err := o.core.Store.SaveRoomDirectory(d.Revision, string(raw), nil); err != nil {
				t.Fatal(err)
			}
			d.Revision++
		}
		s := hostCloudFixture(t, o)
		g := d.Groups[0]
		state := linkTestCloud(t, s, g.ID, CloudInput{Name: "Ops", Provider: "openai", EnvironmentID: "env_main"})
		save := func() {
			t.Helper()
			var err error
			d, err = o.SaveRoomDirectory(d)
			if err != nil {
				t.Fatal(err)
			}
		}
		d.Groups[0].Name = "renamed"
		save()
		if view, err := s.HostCloud(); err != nil || view.Count != 1 {
			t.Fatal("valid existing scope disappeared", legacy, view, err)
		}
		err := o.core.Store.VisitHostCloud(d.Revision-1, nil, nil)
		if !errors.Is(err, store.ErrRoomDirectoryChanged) {
			t.Fatal("stale directory accepted", err)
		}
		d.Groups[0].ProjectID, d.Groups[0].clearProject = "", true
		save()
		d.Groups[0] = g
		save()
		if view, err := s.HostCloud(); err != nil || view.Count != 0 {
			t.Fatal("old grant returned after rebind", view, err)
		}
		detached, err := s.List(g.ID)
		if err != nil || !detached.Accounts[0].ProjectMismatch {
			t.Fatal(detached, err)
		}
		if _, err := s.Refresh(g.ID, detached.Revision, state.Accounts[0].ID); !errors.Is(err, errCloudScope) {
			t.Fatal("old grant reactivated", err)
		}
		if _, err := s.Disconnect(g.ID, detached.Revision, state.Accounts[0].ID); err != nil {
			t.Fatal("cannot unlink detached account", err)
		}
		linkTestCloud(t, s, g.ID, CloudInput{Name: "New", Provider: "openai", EnvironmentID: "env_new"})
		if err := o.core.Store.DeleteProject(g.ProjectID); err != nil {
			t.Fatal(err)
		}
		if view, err := s.HostCloud(); err != nil || view.Count != 0 {
			t.Fatal("deleted project remained", view, err)
		}
	}
}

func TestHostCloudDefensiveProjection(t *testing.T) {
	o, _, _ := newRoomFixture(t)
	s := hostCloudFixture(t, o)
	if empty, err := s.HostCloud(); err != nil || empty.Count != 0 || empty.Environments == nil || len(empty.Groups) != 1 {
		t.Fatal(empty, err)
	}
	book := pluginBook{}
	for i, status := range []string{"configured", "archived", "unknown", "private-status", "configured"} {
		a := CloudAccount{ID: uuid.NewString(), Name: "Dev", Provider: "anthropic", EnvironmentID: "env_cloud", Status: status}
		if i == 4 {
			a.Name = "private-token"
		}
		book.Cloud = append(book.Cloud, cloudBinding{Account: a, Key: "private-token"})
	}
	raw, _ := json.Marshal(book)
	if err := o.core.Store.SaveRoomPlugins("all", 0, 0, string(raw)); err != nil {
		t.Fatal(err)
	}
	view, err := s.HostCloud()
	if err != nil || view.Count != 2 || view.Environments[0].Status != "configured" || view.Environments[1].Status != "archived" {
		t.Fatal("invalid or secret metadata in result", view, err)
	}
	if err := o.core.Store.SaveRoomPlugins("all", 1, 0, "private-corrupt-payload"); err != nil {
		t.Fatal(err)
	}
	if got, err := s.HostCloud(); !errors.Is(err, errHostCloud) || got.Count != 0 {
		t.Fatal("corrupt plugin book returned partial data", got, err)
	}
}
