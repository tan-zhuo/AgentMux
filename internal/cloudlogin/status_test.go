//go:build !windows

package cloudlogin

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Every process in this suite is one of two private fake CLIs. The real
// binaries, real user home and saved credentials are never touched.
func fakeCLIs(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("PATH", home)
	for _, key := range []string{"CODEX_API_KEY", "OPENAI_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CODEX_ACCESS_TOKEN", "ANTHROPIC_BASE_URL", "OPENAI_BASE_URL", "BROWSER", "NODE_OPTIONS", "AGENTMUX_TOKEN"} {
		t.Setenv(key, "should-not-be-inherited")
	}
	const script = `#!/bin/sh
set -eu
[ "$PWD" -ef "$HOME" ] || exit 8
[ -z "${CODEX_API_KEY-}${OPENAI_API_KEY-}${CODEX_ACCESS_TOKEN-}${ANTHROPIC_API_KEY-}${ANTHROPIC_AUTH_TOKEN-}${CLAUDE_CODE_OAUTH_TOKEN-}${AGENTMUX_TOKEN-}${OPENAI_BASE_URL-}${ANTHROPIC_BASE_URL-}${BROWSER-}${NODE_OPTIONS-}" ] || exit 9
case "${0##*/} $*" in
'codex cloud exec --help') [ ! -f modern ] || exit 3; echo 'Usage: codex cloud exec --env <ENV_ID> [QUERY]';;
'codex exec --help') echo '    --cloud    Open the session on Codex Cloud.';;
'claude --help') if [ -f local ]; then echo '--remote-control'; else echo '  --remote [task]'; fi;;
'claude auth status --json') /bin/cat response; if [ -f out ]; then exit 1; fi;;
'codex app-server')
  if [ -f hang ]; then /bin/sleep 30; exit 0; fi
  read -r init
  case "$init" in *'"method":"initialize"'*) ;; *) exit 2 ;; esac
  printf '%s\n' '{"id":1,"result":{"userAgent":"fixture"}}'
  read -r initialized
  case "$initialized" in *'"method":"initialized"'*) ;; *) exit 2 ;; esac
  read -r account
  case "$account" in *'"method":"account/read"'*'"refreshToken":false'*) ;; *) exit 2 ;; esac
  printf '%s\n' '{"method":"account/updated","params":{}}'
  /bin/cat response
  read -r next || exit 0
  ;;
'codex login'|'claude auth login')
  echo "do-not-echo-login-url"
  echo "do-not-echo-login-url" >&2
  if [ -f hang ]; then /bin/sleep 30; exit 0; fi
  if [ -f fail ]; then exit 1; fi
  echo "$*" > login-log;;
*) echo unexpected >&2; exit 66;;
esac
`
	for _, provider := range []string{"codex", "claude"} {
		put(t, home, provider, script)
	}
	return home
}

func put(t *testing.T, home, name, text string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(home, name), []byte(text), 0700); err != nil {
		t.Fatal(err)
	}
}
func TestCodexCurrentIdentityAndMode(t *testing.T) {
	home := fakeCLIs(t)
	const session = `{"id":2,"result":{"account":{"type":"chatgpt","email":"Terry@Example.com","planType":"pro"},"workspaceRouting":{"chatgptAccountId":"org-a"},"userId":"original-user-id"}}`
	read := func(text string) Status {
		put(t, home, "response", text)
		s, err := Inspect(t.Context(), "codex")
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	s := read(session)
	if !s.Installed || !s.SignedIn || s.CloudMode != "codex-env" || len(s.Identity) != 64 || s.Label != "t***@example.com" {
		t.Fatalf("unexpected status: %+v", s)
	}
	data, _ := json.Marshal(s)
	for _, v := range []string{"terry", "original-user-id", "org-a"} {
		if strings.Contains(strings.ToLower(string(data)), v) {
			t.Fatal("raw identity returned")
		}
	}
	put(t, home, "modern", "")
	other := read(strings.ReplaceAll(session, "pro", "plus"))
	if s.Identity != other.Identity || other.CloudMode != "codex-default" {
		t.Fatal("upgrade changed identity or mode detection failed")
	}
	for _, piece := range []string{"org-a", "original-user-id"} {
		if read(strings.ReplaceAll(session, piece, "different")).Identity == s.Identity {
			t.Fatal("account switch missed")
		}
	}
	if read(`{"id":2,"result":{"account":null}}`).SignedIn {
		t.Fatal("signed out user marked connected")
	}
	for _, bad := range []string{
		`{"id":2,"result":{"account":{"type":"apiKey","email":"real@example.com"}}}`,
		`{"id":2,"result":{"account":{"type":"chatgpt","email":null}}}`,
		`{"id":2,"error":{"message":"private-diagnostic"}}`,
		`{"id":3,"result":{"account":{"type":"chatgpt","email":"test@example.com"}}}`,
		`not-json`,
	} {
		put(t, home, "response", bad)
		res, err := Inspect(t.Context(), "codex")
		if err == nil || res.SignedIn || res.Identity != "" || strings.Contains(err.Error(), "private-diagnostic") {
			t.Fatalf("unexpected binding or leak: %+v %v", res, err)
		}
	}
}

func TestClaudeFirstPartyAndRemote(t *testing.T) {
	home := fakeCLIs(t)
	const session = `{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"alice@example.com","orgId":"org-123"}`
	put(t, home, "response", session)
	s, err := Inspect(t.Context(), "claude")
	if err != nil || !s.SignedIn || s.CloudMode != "claude-remote" || s.Label != "a***@example.com" {
		t.Fatal(s, err)
	}
	put(t, home, "local", "")
	put(t, home, "response", strings.ReplaceAll(session, "org-123", "different"))
	local, err := Inspect(t.Context(), "claude")
	if err != nil || !local.SignedIn || local.CloudMode != "" || local.Identity == s.Identity {
		t.Fatal("remote-control is not a cloud dispatch flag, or org switch missed")
	}
	for _, bad := range []string{
		strings.ReplaceAll(session, "claude.ai", "api_key"),
		strings.ReplaceAll(session, "firstParty", "bedrock"),
		strings.ReplaceAll(session, "alice@example.com", "invalid"),
		`{"loggedIn":true,"apiKey":"private-diagnostic"}`,
	} {
		put(t, home, "response", bad)
		result, err := Inspect(t.Context(), "claude")
		if err == nil || result.SignedIn || result.Identity != "" || strings.Contains(err.Error(), "private-diagnostic") {
			t.Fatal("invalid account bound or private output exposed")
		}
	}
	put(t, home, "out", "")
	put(t, home, "response", `{"loggedIn":false,"authMethod":"none"}`)
	if s, err = Inspect(t.Context(), "claude"); err != nil || s.SignedIn || !s.Installed {
		t.Fatal(s, err)
	}
}

func TestLoginAndTimeout(t *testing.T) {
	home := fakeCLIs(t)
	for provider, args := range map[string]string{"codex": "login", "claude": "auth login"} {
		if err := Login(t.Context(), provider); err != nil {
			t.Fatal(err)
		}
		b, err := os.ReadFile(filepath.Join(home, "login-log"))
		if err != nil || strings.TrimSpace(string(b)) != args {
			t.Fatal("wrong login flow", err)
		}
	}
	if err := Login(t.Context(), "../codex"); !errors.Is(err, errProvider) {
		t.Fatal("arbitrary executable")
	}
	put(t, home, "fail", "")
	if err := Login(t.Context(), "claude"); !errors.Is(err, errLogin) || strings.Contains(err.Error(), "do-not-echo") {
		t.Fatal("private login output leaked")
	}
	put(t, home, "hang", "")
	for _, test := range []func(context.Context) error{
		func(ctx context.Context) error { return Login(ctx, "claude") },
		func(ctx context.Context) error { _, err := Inspect(ctx, "codex"); return err },
	} {
		start := time.Now()
		ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
		err := test(ctx)
		cancel()
		if !errors.Is(err, context.DeadlineExceeded) || time.Since(start) > 3*time.Second {
			t.Fatal("cancellation not honored", err)
		}
	}
}
