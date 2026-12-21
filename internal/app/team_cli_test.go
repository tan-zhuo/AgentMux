package app

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"agentmux/internal/localx"
	"agentmux/internal/sshx"
	"agentmux/internal/store"
)

func TestTeamCLIAllowlist(t *testing.T) {
	for _, cli := range []string{"codex", "claude", "gemini"} {
		if teamCLI(" \t"+cli+" ") != cli {
			t.Errorf("did not recognise %q", cli)
		}
	}
	for _, command := range []string{"", "Codex", "/bin/claude", "sudo gemini", "codex -s danger-full-access", "codex; id", "claude\nwhoami"} {
		if teamCLI(command) != "" {
			t.Errorf("accepted custom command %q", command)
		}
		if _, err := teamCommand(store.Workspace{RemotePath: "/work"}, command, false); err == nil {
			t.Errorf("constructed unsafe invocation for %q", command)
		}
	}
	for _, ws := range []store.Workspace{
		{RemotePath: ""},
		{RemotePath: "-"},
		{RemotePath: "./work"},
		{RemotePath: "/work/../other"},
		{RemotePath: "/dir\x00"},
		{RemotePath: "/work", Env: map[string]string{"x; id": "1"}},
		{RemotePath: "/work", Env: map[string]string{"-i": "1"}},
		{RemotePath: "/work", Env: map[string]string{"KEY": "a\x00b"}},
	} {
		if _, err := teamCommand(ws, "codex", false); err == nil {
			t.Errorf("accepted invalid workspace %+v", ws)
		}
	}
}

func TestRunTeamCLI(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the local POSIX runner on Windows needs WSL paths")
	}
	svc, _, server := newLaunchTest(t)
	c := svc.core
	c.Local = localx.NewRunner()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(base, "quote's $(echo expanded)")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	// An isolated PATH ensures the test cannot reach a real CLI.
	const fake = `#!/bin/sh
[ -z "$GIT_DIR$GIT_WORK_TREE" ] || exit 1
printf '%s\n' "$PWD" "$TEST_ENV" "$*"
printf 'ignored diagnostic\n' >&2
/bin/cat
`
	for _, cli := range []string{"codex", "claude", "gemini"} {
		if err := os.WriteFile(filepath.Join(dir, cli), []byte(fake), 0700); err != nil {
			t.Fatal(err)
		}
	}
	const prompt = "don't expand $(echo oops)\n--approve all"
	const value = "literal ' $(echo env) $HOME"
	t.Setenv("GIT_DIR", "/another/repo")
	ws := store.Workspace{ServerID: server, RemotePath: dir, Env: map[string]string{
		"PATH": dir, "TEST_ENV": value, "GIT_WORK_TREE": "/another/worktree",
	}}
	for _, tc := range []struct {
		cli      string
		readOnly bool
		args     string
	}{
		{"codex", true, "exec -s read-only -"},
		{"codex", false, "exec -s workspace-write -"},
		{"claude", true, "-p --permission-mode plan"},
		{"claude", false, "-p --permission-mode acceptEdits"},
		{"gemini", true, "--approval-mode plan -p Respond to the supplied task."},
		{"gemini", false, "--approval-mode auto_edit -p Respond to the supplied task."},
	} {
		answer, err := c.runTeamCLI(t.Context(), ws, tc.cli, prompt, tc.readOnly)
		want := strings.Join([]string{dir, value, tc.args, prompt}, "\n")
		if err != nil || answer != want {
			t.Fatalf("%s readOnly=%t: got %q, %v, want %q", tc.cli, tc.readOnly, answer, err, want)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := c.runTeamCLI(ctx, ws, "claude", prompt, true); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled turn: %v", err)
	}
	ws.RemotePath = filepath.Join(dir, "missing")
	if _, err := c.runTeamCLI(t.Context(), ws, "codex", prompt, false); err == nil {
		t.Fatal("CLI must not run after a failed cd")
	}
}

func TestTeamCLIErrorDoesNotEchoDiagnostics(t *testing.T) {
	for _, tc := range []struct {
		code          int
		message, hint string
	}{
		{126, "", "permission"},
		{127, "", "PATH"},
		{1, "not logged in", "login"},
		{2, "unknown option", "version"},
		{17, "failure", "code 17"},
	} {
		err := teamCLIError("claude", sshx.ExecResult{Code: tc.code, Stdout: "private prompt", Stderr: tc.message + " private credentials"})
		if strings.Contains(err.Error(), "private") || !strings.Contains(err.Error(), tc.hint) {
			t.Errorf("unexpected diagnostic: %v", err)
		}
	}
}
