package app

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"

	"agentmux/internal/store"
	"agentmux/internal/tmuxx"
	"github.com/google/uuid"
)

type launchMux struct {
	Mux
	panes     []tmuxx.Pane
	dirs      map[string]string
	sent      map[string]string
	createErr error
	listErr   error
	sendErr   error
}

func (m *launchMux) Available(string) tmuxx.Info             { return tmuxx.Info{Available: true} }
func (m *launchMux) HasSession(_, name string) (bool, error) { _, ok := m.dirs[name]; return ok, nil }
func (m *launchMux) NewSession(_, name, dir string) error {
	if m.createErr != nil {
		return m.createErr
	}
	if _, exists := m.dirs[name]; exists {
		return errors.New("duplicate session")
	}
	m.dirs[name] = dir
	m.panes = append(m.panes, tmuxx.Pane{SessionName: name, PaneID: fmt.Sprintf("%%%d", len(m.panes)), WindowIndex: "0", Command: "bash"})
	return nil
}
func (m *launchMux) ListPanes(string) ([]tmuxx.Pane, error) { return m.panes, m.listErr }
func (m *launchMux) SendText(_, pane, text string, enter bool) error {
	if !enter {
		return errors.New("command was not submitted")
	}
	if _, exists := m.sent[pane]; exists {
		return errors.New("sent to an existing agent")
	}
	// A send failure may happen after the remote process received the command.
	m.sent[pane] = text
	return m.sendErr
}

func newLaunchTest(t *testing.T) (*AgentService, *launchMux, string) {
	t.Helper()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	st, err := store.Open()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	server, err := st.SaveServer(store.ServerInput{Name: "test", Kind: store.KindLocal})
	if err != nil {
		t.Fatal(err)
	}
	mux := &launchMux{panes: []tmuxx.Pane{{SessionName: "agentmux/project", PaneID: "%old", Command: "claude"}}, dirs: map[string]string{}, sent: map[string]string{}}
	return NewAgentService(&Core{Store: st, Tmux: mux}), mux, server.ID
}

func TestLaunchInDirCreatesIndependentAgents(t *testing.T) {
	svc, mux, server := newLaunchTest(t)
	commands := []string{"claude", "codex", "gemini"}
	for i := 0; i < 60; i++ {
		command := commands[i%len(commands)]
		res, err := svc.LaunchInDirRequest(server, "/work/project", command, uuid.NewString())
		if err != nil {
			t.Fatalf("launch %d: %v", i, err)
		}
		if !res.Created || res.State != "started" || res.Error != "" || res.Command != command || res.AgentID == "" || mux.dirs[res.Session] != "/work/project" {
			t.Fatalf("launch %d: %+v", i, res)
		}
		pane := mux.panes[len(mux.panes)-1]
		if got := mux.sent[pane.PaneID]; !strings.HasSuffix(got, " && "+command) {
			t.Fatalf("launch %d received %q", i, got)
		}
	}
	if len(mux.dirs) != 60 || len(mux.sent) != 60 {
		t.Fatal("launches did not get distinct sessions and panes")
	}
	agents, err := svc.core.Store.ListAgents()
	if err != nil || len(agents) != 60 {
		t.Fatalf("agents: %d, %v", len(agents), err)
	}
	workspaces, err := svc.core.Store.ListWorkspaces()
	if err != nil || len(workspaces) != 1 {
		t.Fatalf("workspaces: %d, %v", len(workspaces), err)
	}
	if _, touched := mux.sent["%old"]; touched {
		t.Fatal("existing agent received a command")
	}
}

func TestLaunchInDirRetriesPendingSessionAfterRestart(t *testing.T) {
	svc, mux, server := newLaunchTest(t)
	id := uuid.NewString()
	mux.listErr = errors.New("connection dropped after creating session")
	first, err := svc.LaunchInDirRequest(server, "/work/project", "codex", id)
	if err != nil || first.State != "pending" || !first.Created || first.Error == "" {
		t.Fatalf("first result: %+v %v", first, err)
	}
	if len(mux.sent) != 0 {
		t.Fatal("sent before resolving pane")
	}
	if err := svc.core.Store.Close(); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	restarted := NewAgentService(&Core{Store: st, Tmux: mux})
	mux.listErr = nil
	second, err := restarted.LaunchInDirRequest(server, "/work/project/", "codex", id)
	if err != nil || second.State != "started" || second.Session != first.Session || second.AgentID != first.AgentID {
		t.Fatalf("recovery: %+v %v", second, err)
	}
	if len(mux.dirs) != 1 || len(mux.sent) != 1 {
		t.Fatal("retry created extra work")
	}
}

func TestLaunchInDirUncertainSendNeverRetries(t *testing.T) {
	svc, mux, server := newLaunchTest(t)
	id := uuid.NewString()
	mux.sendErr = errors.New("acknowledgement lost")
	first, err := svc.LaunchInDirRequest(server, "/work/project", "claude", id)
	if err != nil || first.State != "uncertain" || first.Error == "" {
		t.Fatalf("first: %+v %v", first, err)
	}
	if err := svc.core.Store.Close(); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	restarted := NewAgentService(&Core{Store: st, Tmux: mux})
	mux.sendErr = nil
	second, err := restarted.LaunchInDirRequest(server, "/work/project", "claude", id)
	if err != nil || second.State != "uncertain" || second.Session != first.Session || len(mux.sent) != 1 {
		t.Fatalf("uncertain retried: %+v %v", second, err)
	}
}

func TestLaunchInDirDuplicateConcurrentRequests(t *testing.T) {
	svc, mux, server := newLaunchTest(t)
	id := uuid.NewString()
	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			r, e := svc.LaunchInDirRequest(server, "/work/project", "gemini", id)
			if e != nil || r.State != "started" {
				t.Errorf("%+v %v", r, e)
			}
		}()
	}
	wg.Wait()
	if len(mux.dirs) != 1 || len(mux.sent) != 1 {
		t.Fatal("concurrent retries duplicated launch")
	}
	if _, err := svc.LaunchInDirRequest(server, "/different", "gemini", id); err == nil {
		t.Fatal("accepted conflicting request parameters")
	}
}

func TestLaunchInDirCreationFailureDoesNotSend(t *testing.T) {
	svc, mux, server := newLaunchTest(t)
	id := uuid.NewString()
	mux.createErr = errors.New("session creation failed")
	first, err := svc.LaunchInDirRequest(server, "/work/project", "codex", id)
	if err != nil || first.State != "pending" || first.Created || first.Error == "" || len(mux.sent) != 0 {
		t.Fatalf("unexpected: %+v %v", first, err)
	}
	mux.createErr = nil
	second, err := svc.LaunchInDirRequest(server, "/work/project", "codex", id)
	if err != nil || second.State != "started" || second.AgentID != first.AgentID {
		t.Fatalf("retry: %+v %v", second, err)
	}
}
