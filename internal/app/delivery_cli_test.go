package app

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"agentmux/internal/cloudlogin"
)

func desktopDeliveryFixture(t *testing.T, provider string) (*CloudService, cloudBinding) {
	t.Helper()
	mode := "codex-env"
	if provider == "claude" {
		mode = "claude-remote"
	}
	s := NewCloudService(&Core{}, true)
	e := cloudBinding{Identity: "signed-in-user", Account: CloudAccount{
		Provider: provider, Mode: mode, EnvironmentID: "env_1", Repository: "example/repo",
	}}
	s.inspect = func(ctx context.Context, name string) (cloudlogin.Status, error) {
		deadline, ok := ctx.Deadline()
		if !ok || time.Until(deadline) > 12*time.Minute || name != provider || s.core.cloudAuth.TryLock() {
			t.Fatal("missing timeout, wrong provider or missing login lock")
		}
		return cloudlogin.Status{Installed: true, SignedIn: true, Identity: e.Identity, CloudMode: mode}, nil
	}
	// Never fall through to the real installed CLI.
	s.run = func(context.Context, ...string) (string, error) {
		t.Fatal("unexpected Codex Cloud operation")
		return "", nil
	}
	return s, e
}

func deliveryScript(t *testing.T, name, script string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("POSIX shell fixture")
	}
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	t.Setenv("PATH", dir)
	for _, key := range []string{"OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GITHUB_TOKEN", "GITLAB_TOKEN"} {
		t.Setenv(key, "outside-only")
	}
	header := `#!/bin/sh
[ -z "$OPENAI_API_KEY$ANTHROPIC_API_KEY$ANTHROPIC_AUTH_TOKEN$GITHUB_TOKEN$GITLAB_TOKEN" ] || exit 20
case "$*" in *private-prompt*) exit 21 ;; esac
`
	if err := os.WriteFile(filepath.Join(dir, name), []byte(header+script), 0700); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestPersonalDeliveryCodex(t *testing.T) {
	s, e := desktopDeliveryFixture(t, "codex")
	deliveryScript(t, "codex", `
case "$*" in
 "cloud list --env env_1 --limit 1 --json") echo '{"tasks":[]}' ;;
 "cloud exec --env env_1 --branch agentmux/feature -")
    input=$(/bin/cat)
    case "$input" in private-prompt*agentmux-response-*.json*) ;; *) exit 22 ;; esac
    file=${input#*NEW file }
    echo "${file%% *}" > "$HOME/response"
    echo "https://chatgpt.com/codex/tasks/task_42" ;;
 "cloud status task_42") echo "[READY] private summary" ;;
 "cloud diff task_42")
    read -r file < "$HOME/response"
    echo "diff --git a/$file b/$file"
    echo 'new file mode 100644'
    echo 'index 0000000..abc4321'
    echo '--- /dev/null'
    echo "+++ b/$file"
    echo '@@ -0,0 +1 @@'
    echo '+{"report":"sample"}' ;;
 *) exit 23 ;;
esac
`)
	s.run = codexCloud
	var task string
	got, err := s.personalDelivery(t.Context(), e, "agentmux/feature", "private-prompt", func(id string) error { task = id; return nil })
	if err != nil || task != "task_42" || got != `{"report":"sample"}` {
		t.Fatalf("unexpected Codex task %q/%q: %v", task, got, err)
	}
}

func TestPersonalDeliveryClaude(t *testing.T) {
	s, e := desktopDeliveryFixture(t, "claude")
	dir := deliveryScript(t, "claude", `
[ "$PWD" != "$HOME" ] && [ ! -e "$PWD/claude" ] || exit 24
[ "$1" = "-p" ] && [ "$2" = "--output-format" ] && [ "$3" = "json" ] && [ "$4" = "--session-id" ] || exit 25
session=$5
shift 5
[ "$1" = "--no-session-persistence" ] && [ "$2" = "--tools" ] && [ -z "$3" ] || exit 26
[ "$4 $5 $6 $7 $8" = "--permission-mode dontAsk --disable-slash-commands --strict-mcp-config --mcp-config" ] || exit 27
[ "$9" = '{"mcpServers":{}}' ] && [ "${10}" = "--setting-sources" ] && [ -z "${11}" ] || exit 28
[ "${12}" = "--settings" ] && [ "${13}" = '{"disableAllHooks":true}' ] || exit 29
[ "$(/bin/cat)" = "private-prompt" ] || exit 30
echo "$PWD" > "$HOME/delivery-dir"
[ ! -f "$HOME/switch" ] || session="wrong"
printf '{"type":"result","session_id":"%s","num_turns":1,"is_error":false,"subtype":"success","stop_reason":"end_turn","result":"ok"}' "$session"
`)
	var session string
	record := func(id string) error { session = id; return nil }
	got, err := s.personalDelivery(t.Context(), e, "main", "private-prompt", record)
	if err != nil || !roomUUID(session) || got != "ok" {
		t.Fatalf("unexpected Claude session %q/%q: %v", session, got, err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "delivery-dir"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(strings.TrimSpace(string(raw))); !os.IsNotExist(err) {
		t.Fatal("temporary directory was not removed")
	}
	if err = os.WriteFile(filepath.Join(dir, "switch"), []byte("1"), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err = s.personalDelivery(t.Context(), e, "main", "private-prompt", record); err == nil || got != "" {
		t.Fatal("accepted a different session's response")
	}
}

func TestPersonalDeliveryGuardrails(t *testing.T) {
	s, e := desktopDeliveryFixture(t, "codex")
	record := func(string) error { t.Fatal("unexpected record"); return nil }
	for _, tc := range []struct {
		mutate         func(*cloudBinding)
		branch, prompt string
	}{
		{func(e *cloudBinding) { e.Identity = "other" }, "main", "task"},
		{func(e *cloudBinding) { e.Account.Mode = "codex-default" }, "main", "task"},
		{func(e *cloudBinding) { e.Key = "never-print" }, "main", "task"},
		{func(e *cloudBinding) { e.Account.EnvironmentID = "--exec" }, "main", "task"},
		{nil, "--help", "task"}, {nil, "foo/.hidden", "task"}, {nil, "foo/../main", "task"}, {nil, "main", "GITHUB_TOKEN=never-print"},
	} {
		copy := e
		if tc.mutate != nil {
			tc.mutate(&copy)
		}
		if _, err := s.personalDelivery(t.Context(), copy, tc.branch, tc.prompt, record); err == nil || strings.Contains(err.Error(), "never-print") {
			t.Fatal("unsafe request allowed or leaked")
		}
	}
	s.core.cloudAuth.Lock()
	if _, err := s.personalDelivery(t.Context(), e, "main", "task", record); err == nil {
		t.Fatal("concurrent login allowed")
	}
	s.core.cloudAuth.Unlock()
	s.desktop = false
	if _, err := s.personalDelivery(t.Context(), e, "main", "task", record); !errors.Is(err, errDesktopLogin) {
		t.Fatal("web used desktop login")
	}
}

func TestPersonalDeliveryCodexStop(t *testing.T) {
	for _, status := range []string{"registration-error", "task-error", "task-applied", "task-pending"} {
		t.Run(status, func(t *testing.T) {
			s, e := desktopDeliveryFixture(t, "codex")
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			recorded := false
			s.run = func(ctx context.Context, args ...string) (string, error) {
				switch args[1] {
				case "list":
					return "", nil
				case "exec":
					return "task_1", nil
				case "status":
					if !recorded || status == "registration-error" {
						t.Fatal("polled before registration succeeded")
					}
					if status == "task-pending" {
						cancel()
					}
					return status, nil
				}
				t.Fatal("attempted to read or apply a failed task")
				return "", nil
			}
			got, err := s.personalDelivery(ctx, e, "main", "task", func(id string) error {
				recorded = true
				if status == "registration-error" {
					return errors.New("provider-secret")
				}
				return nil
			})
			if !recorded || got != "" || err == nil || strings.Contains(err.Error(), "provider-secret") || status == "task-pending" && !errors.Is(err, context.Canceled) {
				t.Fatalf("unexpected stop: %v", err)
			}
		})
	}
}

func TestCodexResponse(t *testing.T) {
	const name = "agentmux-response-01.json"
	diff := fmt.Sprintf("diff --git a/%s b/%s\nnew file mode 100644\nindex 0000000..123abcd\n--- /dev/null\n+++ b/%s\n@@ -0,0 +1,3 @@\n+{\n+\"value\":42\n+}\n", name, name, name)
	for _, good := range []string{diff, strings.ReplaceAll(diff, "\n", "\r\n"), diff + "\\ No newline at end of file\n"} {
		if result, err := codexResponse(good, name); err != nil || result != "{\n\"value\":42\n}" {
			t.Fatal("ordinary single-file diff rejected")
		}
	}
	for _, bad := range []string{
		diff + diff, diff + "+other\n", diff + "@@ -0,0 +4 @@\n+{}\n",
		strings.Replace(diff, name, "other", 1), strings.Replace(diff, name, "../"+name, 1),
		strings.Replace(diff, "100644", "100755", 1), strings.Replace(diff, "100644", "120000", 1),
		strings.Replace(diff, "/dev/null", "a/old", 1), strings.Replace(diff, "+1,3", "+1,4", 1),
		strings.Replace(diff, "+{", "-{", 1), strings.Replace(diff, "+}", "+{}", 1),
		strings.Replace(diff, "42", strings.Repeat("0", 1<<20), 1),
	} {
		if result, err := codexResponse(bad, name); result != "" || err == nil {
			t.Fatal("accepted an invalid result diff")
		}
	}
	buf := &cloudOutput{limit: 8}
	if _, err := io.Copy(buf, strings.NewReader("oversized")); err == nil || buf.data.Len() > 8 {
		t.Fatal("bypassed CLI output limit")
	}
}

func TestCodexCloudRejectsUnsupportedCommands(t *testing.T) {
	dir := deliveryScript(t, "codex", `echo unexpected > "$HOME/invoked"`)
	for _, args := range [][]string{
		{"cloud", "apply", "task_01"},
		{"cloud", "diff", "--help"},
		{"cloud", "list", "--env", "../env", "--limit", "1", "--json"},
		{"cloud", "status", "task_01", "--unsupported"},
		{"cloud", "exec", "--env", "env_01", "--branch", "--unsafe", "prompt"},
	} {
		if _, err := codexCloud(t.Context(), args...); err == nil {
			t.Fatal("unsupported cloud command accepted")
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "invoked")); !os.IsNotExist(err) {
		t.Fatal("unexpected CLI invocation")
	}
}
