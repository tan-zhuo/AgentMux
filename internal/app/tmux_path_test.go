//go:build !windows

package app

import (
	"bytes"
	"encoding/base64"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agentmux/internal/agentkit"
	"agentmux/internal/posixenv"
	"agentmux/internal/sshx"
	"agentmux/internal/store"
	"agentmux/internal/tmuxx"
)

// Run exactly the generated shell scripts, with a private stand-in for
// Homebrew and no access to the developer's installed CLIs.
type restrictedShell struct{ shell, home string }

func (r restrictedShell) Exec(_, script string) (sshx.ExecResult, error) {
	script = strings.NewReplacer(
		"/opt/homebrew/bin", "$HOME/fake brew/bin",
		"/usr/local/bin", "$HOME/unused",
		"/home/linuxbrew/.linuxbrew/bin", "$HOME/unused",
		"/snap/bin", "$HOME/unused",
	).Replace(script)
	cmd := exec.Command(r.shell, "-c", script)
	cmd.Env = []string{"HOME=" + r.home, "PATH=/no-system-binaries"}
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	err := cmd.Run()
	res := sshx.ExecResult{Stdout: stdout.String(), Stderr: stderr.String()}
	var status *exec.ExitError
	if errors.As(err, &status) {
		res.Code = status.ExitCode()
		err = nil
	}
	return res, err
}

func TestTmuxInstalledAfterStartup(t *testing.T) {
	for _, shell := range []string{"sh", "bash", "zsh"} {
		t.Run(shell, func(t *testing.T) {
			sh, err := exec.LookPath(shell)
			if err != nil {
				t.Skip(err)
			}
			svc, _, id := newLaunchTest(t)
			run := restrictedShell{sh, filepath.Join(t.TempDir(), "user's files")}
			svc.core.Run = run
			svc.core.Tmux = tmuxx.New(run)
			tools := NewToolkitService(svc.core)
			target := filepath.Join(run.home, "fake brew/bin/tmux")
			// A successful installer exit alone does not prove tmux works.
			banner := func(want string) {
				t.Helper()
				tool, _ := agentkit.ByID("tmux")
				script := agentkit.MethodScript(tool, agentkit.Method{Label: "simulated", Script: "true"})
				// Stop before the interactive hand-off.
				script, _, _ = strings.Cut(script, `exec "${SHELL:-/bin/sh}"`)
				out, err := run.Exec(id, script)
				if err != nil || !strings.Contains(out.Stdout, want) || strings.Contains(out.Stdout, "install finished OK") {
					t.Fatalf("unexpected installer banner: %+v, %v", out, err)
				}
			}
			check := func(reason, path, version string) {
				t.Helper()
				want := svc.core.Tmux.Available(id)
				if want.Reason != reason || want.Path != path || want.Version != version || want.Available != (reason == "") {
					t.Fatalf("tmux availability: %+v", want)
				}
				var host sshx.Probe
				host.SetTmux(run.Exec(id, posixenv.TmuxProbe))
				report := tools.Detect(id)
				tool, err := tools.Verify(id, "tmux")
				if err != nil || host.Tmux == nil || *host.Tmux != want || report.Tmux == nil || *report.Tmux != want ||
					tool.Tmux == nil || *tool.Tmux != want || tool.Installed != (path != "") || host.HasTmux != want.Available ||
					report.Presence["tmux"].Version != version || report.Presence["tmux"].Installed != (path != "") {
					t.Fatalf("host=%+v report=%+v verify=%+v err=%v", host.Tmux, report.Tmux, tool.Tmux, err)
				}
			}
			check("missing", "", "")
			banner("tmux -V failed")
			if _, err := svc.core.Tmux.HasSession(id, "test"); err == nil {
				t.Fatal("missing binary was reported as a missing session")
			}
			if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
				t.Fatal(err)
			}
			writeFixture(t, target, "#!/bin/sh\necho 'tmux 3.8a'\necho 'bad runtime' >&2\nexit 1\n")
			check("not_executable", target, "")
			if err := os.Chmod(target, 0600); err != nil {
				t.Fatal(err)
			}
			check("not_executable", target, "")
			writeFixture(t, target, `#!/bin/sh
if [ "$1" = -V ]; then echo 'tmux 3.8a'; else printf '%s\n' "$@"; fi
`)
			check("", target, "tmux 3.8a")
			banner("tmux 3.8a ready at " + target)
			// A fresh session attach uses a separate shell and exact target.
			res, err := run.Exec(id, tmuxx.AttachCommand("dev's session"))
			if err != nil || res.Code != 0 || res.Stdout != "attach-session\n-t\n=dev's session\n" {
				t.Fatalf("attach: %+v %v", res, err)
			}
		})
	}
}

func writeFixture(t *testing.T, name, body string) {
	t.Helper()
	if err := os.WriteFile(name, []byte(body), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(name, 0700); err != nil {
		t.Fatal(err)
	}
}

// A private real tmux daemon predating the CLI installation, a login shell
// that resets PATH, and two fixture programs in different locations. No
// vendor CLI, credentials or existing session is involved.
func TestLocalAgentOnRestrictedTmuxPath(t *testing.T) {
	binary, err := exec.LookPath("tmux")
	if err != nil {
		t.Skip("install tmux to run the local PTY integration test")
	}
	home := filepath.Join(t.TempDir(), "user's files")
	bin := filepath.Join(home, ".local/bin")
	other := filepath.Join(home, "another CLI")
	for _, dir := range []string{bin, other} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	// Keep the socket short enough for sockaddr_un even on macOS.
	socketRoot, err := os.MkdirTemp("/tmp", "am-pty-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(socketRoot) })
	socket := filepath.Join(socketRoot, "mux")
	t.Setenv("TMUX", "")
	t.Setenv("TMUX_TMPDIR", socketRoot)
	t.Setenv("HOME", home)
	t.Setenv("SHELL", "/bin/sh")
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	writeFixture(t, filepath.Join(home, ".profile"), "export PATH=/no-user-binaries\n")
	wrapper := filepath.Join(bin, "tmux")
	writeFixture(t, wrapper, "#!/bin/sh\nexec "+sshx.ShellQuote(binary)+" -f /dev/null -S "+sshx.ShellQuote(socket)+" \"$@\"\n")
	if output, err := exec.Command(wrapper, "new-session", "-d", "-s", "older").CombinedOutput(); err != nil {
		t.Fatalf("start isolated tmux: %s, %v", output, err)
	}
	t.Cleanup(func() { _ = exec.Command(wrapper, "kill-server").Run() })
	core, err := NewCore()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(core.Shutdown)
	server, err := core.Store.SaveServer(store.ServerInput{Kind: store.KindLocal, Name: "fixture"})
	if err != nil {
		t.Fatal(err)
	}
	if res, err := core.Local.Exec(server.ID, "command -v tmux"); err != nil || res.Code == 0 {
		t.Fatalf("fixture should have no tmux on the login PATH: %+v, %v", res, err)
	}
	probe := NewServerService(core).Test(server.ID)
	if !probe.OK || !probe.HasTmux || probe.Tmux == nil || probe.Tmux.Path != wrapper {
		t.Fatalf("unexpected local host probe: %+v (%+v)", probe, probe.Tmux)
	}
	// tmux itself interprets new-session -c and -s as formats. Verify the
	// first pane's actual directory before any agent can cd into it.
	const name = "dev's #{user}"
	work := filepath.Join(home, "work #{user}")
	if err := os.Mkdir(work, 0700); err != nil {
		t.Fatal(err)
	}
	if err := core.Tmux.NewSession(server.ID, name, work); err != nil {
		t.Fatal(err)
	}
	if err := core.Tmux.RenameSession(server.ID, name, name+" renamed"); err != nil {
		t.Fatal(err)
	}
	panes, err := core.Tmux.ListPanes(server.ID)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, pane := range panes {
		if pane.SessionName == name+" renamed" && filepath.Base(pane.Path) == filepath.Base(work) {
			found = true
		}
	}
	if !found {
		t.Fatalf("wrong working directory or session after rename: %+v", panes)
	}
	project, err := core.Store.SaveProject(store.Project{Name: "fixture"})
	if err != nil {
		t.Fatal(err)
	}
	agents := NewAgentService(core)
	terminal := NewTerminalService(core)
	var ids []string
	for label, dir := range map[string]string{"auto": bin, "override": other} {
		writeFixture(t, filepath.Join(dir, "fixture-agent"), `#!/bin/sh
echo READY-`+label+`
read -r value
echo RECEIVED-"$value"
exec /bin/sleep 30
`)
		ws := store.Workspace{ServerID: server.ID, ProjectID: project.ID, RemotePath: home, Name: label}
		if dir == other {
			ws.Env = map[string]string{"PATH": other}
		}
		ws, err = core.Store.SaveWorkspace(ws)
		if err != nil {
			t.Fatal(err)
		}
		ag, err := agents.Save(store.Agent{WorkspaceID: ws.ID, Name: label, Command: "fixture-agent"})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, ag.ID)
		if r, err := agents.Start(ag.ID); err != nil || !r.Created || r.Skipped {
			t.Fatalf("start: %+v, %v", r, err)
		}
		waitForPane(t, agents, ag.ID, "READY-"+label)
	}
	for _, r := range agents.Broadcast(ids, "test-message", true) {
		if !r.OK {
			t.Fatalf("send failed: %+v", r)
		}
	}
	for _, id := range ids {
		waitForPane(t, agents, id, "RECEIVED-test-message")
	}
	for i := 0; i < 2; i++ {
		sh, err := terminal.AttachAgent(ids[0], 100, 32)
		if err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(4 * time.Second)
		for {
			b64, err := terminal.Scrollback(sh.ID)
			data, _ := base64.StdEncoding.DecodeString(b64)
			if strings.Contains(string(data), "RECEIVED-test-message") {
				break
			}
			if err != nil || time.Now().After(deadline) {
				t.Fatalf("attach %d: %q, %v", i, data, err)
			}
			time.Sleep(20 * time.Millisecond)
		}
		if err := terminal.Close(sh.ID); err != nil {
			t.Fatal(err)
		}
	}
}

func waitForPane(t *testing.T, agents *AgentService, id, marker string) {
	t.Helper()
	deadline := time.Now().Add(4 * time.Second)
	for {
		s, err := agents.Logs(id, 40)
		if strings.Contains(s, marker) {
			return
		}
		if err != nil || time.Now().After(deadline) {
			t.Fatalf("missing %q in %q: %v", marker, s, err)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestWorkspaceShellValidation(t *testing.T) {
	for _, ws := range []store.Workspace{
		{RemotePath: "/tmp/a\rname"},
		{Env: map[string]string{"KEY; foo": "x"}},
		{Env: map[string]string{"INVALID[0]": "x"}},
		{Env: map[string]string{"PATH": "/tmp/a\x1b/bin"}},
	} {
		if err := validateWorkspaceShell(ws); err == nil {
			t.Errorf("unsafe terminal argument accepted: %+v", ws)
		}
	}
	ws := store.Workspace{RemotePath: "/tmp/a user's directory", Env: map[string]string{"CUSTOM_1": "a 'literal' $HOME"}}
	if err := validateWorkspaceShell(ws); err != nil {
		t.Fatal(err)
	}
}
