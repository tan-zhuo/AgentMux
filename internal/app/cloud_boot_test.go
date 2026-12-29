//go:build !windows

package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCodexCloudCLI(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	t.Setenv("PATH", dir)
	t.Setenv("OPENAI_API_KEY", "must-not-leave-parent")
	const program = `#!/bin/sh
[ -z "$OPENAI_API_KEY" ] || exit 10
case "$2" in
 list) echo '{"tasks":[{"environment_id":"env_one","title":"private"}]}' ;;
 exec) echo 'https://chatgpt.com/codex/tasks/task_55' ;;
 status)
  case "$3" in
   pending) echo '[PENDING] private';exit 1;;
   ready) echo '[READY] private';;
   *) echo 'untrusted secret from provider' >&2;exit 1;;
  esac;;
esac
`
	if err := os.WriteFile(filepath.Join(dir, "codex"), []byte(program), 0700); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		args []string
		want string
		fail bool
	}{
		{[]string{"cloud", "list", "--env", "env_one", "--limit", "1", "--json"}, "", false},
		{[]string{"cloud", "list", "--env", "env_two", "--limit", "1", "--json"}, "", true},
		{[]string{"cloud", "exec", "--env", "env_one", "--branch", "main", codexBootstrap}, "task_55", false},
		{[]string{"cloud", "status", "pending"}, "task-pending", false},
		{[]string{"cloud", "status", "ready"}, "task-ready", false},
		{[]string{"cloud", "status", "missing"}, "", true},
	} {
		got, err := codexCloud(t.Context(), tc.args...)
		if got != tc.want || (err != nil) != tc.fail || err != nil && strings.Contains(err.Error(), "secret") {
			t.Fatalf("invalid result: %q %v", got, err)
		}
	}
}
