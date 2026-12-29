package cloudlogin

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/mail"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

// Status is safe to display. CloudMode measures installed CLI syntax only,
// not a successful cloud connection, repository grant or available quota.
type Status struct {
	Installed bool   `json:"installed"`
	SignedIn  bool   `json:"signedIn"`
	Identity  string `json:"identity"`
	Label     string `json:"label"`
	CloudMode string `json:"cloudMode"`
}

var (
	errInspect  = errors.New("cannot verify the account with the installed CLI, update it or sign in again")
	errAccount  = errors.New("sign in with a personal ChatGPT or Claude account in the official CLI, API credentials cannot identify the cloud user")
	errIdentity = errors.New("the CLI did not report a verifiable cloud account identity")
	envFlag     = regexp.MustCompile(`(?m)(^|[\s,\[])--env([\s=\]]|$)`)
	cloudFlag   = regexp.MustCompile(`(?m)(^|[\s,\[])--cloud([\s=\]]|$)`)
	remoteFlag  = regexp.MustCompile(`(?m)(^|[\s,\[])--remote([\s=\]]|$)`)
)

// Identity tracks the current user and workspace, not the rotating token or
// plan tier. Older CLI versions expose only an email address.
func (s *Status) bind(provider, email, id, workspace string) error {
	email = strings.ToLower(strings.TrimSpace(email))
	address, err := mail.ParseAddress(email)
	if err != nil || address.Address != email || len(email) > 254 {
		return errIdentity
	}
	user, domain, ok := strings.Cut(email, "@")
	if !ok || user == "" || domain == "" || strings.ContainsAny(domain, "@<>[]\r\n\t ") {
		return errIdentity
	}
	principal := "email:" + email
	if strings.TrimSpace(id) != "" {
		principal = "id:" + id
	}
	raw, _ := json.Marshal([]string{provider, principal, workspace})
	sum := sha256.Sum256(raw)
	s.Identity = hex.EncodeToString(sum[:])
	s.Label = string([]rune(user)[0]) + "***@" + domain
	s.SignedIn = true
	return nil
}

// Inspect checks only login metadata and --help. It never launches a task,
// probes a repository or asks the CLI to print the user's credential.
func Inspect(ctx context.Context, provider string) (Status, error) {
	var s Status
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	_, err := Command(ctx, provider)
	if errors.Is(err, errMissing) {
		return s, nil
	}
	if err != nil {
		return s, err
	}
	s.Installed = true
	if provider == "codex" {
		if hasFlag(ctx, "codex", envFlag, "cloud", "exec", "--help") {
			s.CloudMode = "codex-env"
		} else if hasFlag(ctx, "codex", cloudFlag, "exec", "--help") {
			s.CloudMode = "codex-default"
		}
		err = codexAccount(ctx, &s)
	} else {
		if hasFlag(ctx, "claude", remoteFlag, "--help") {
			s.CloudMode = "claude-remote"
		}
		err = claudeAccount(ctx, &s)
	}
	if ctx.Err() != nil {
		return Status{Installed: true}, ctx.Err()
	}
	return s, err
}

const readLimit = 256 << 10

// Limit diagnostics without retaining unbounded provider output or putting it
// in errors. Exit 1 can carry a valid signed-out Claude account response.
type boundedOutput struct{ data bytes.Buffer }

func (b *boundedOutput) Write(p []byte) (int, error) {
	if len(p) > readLimit-b.data.Len() {
		return 0, errInspect
	}
	return b.data.Write(p)
}

func capture(ctx context.Context, provider string, args ...string) ([]byte, error) {
	cmd, err := Command(ctx, provider, args...)
	if err != nil {
		return nil, err
	}
	var b boundedOutput
	cmd.Stdout = &b
	err = cmd.Run()
	return b.data.Bytes(), err
}

func hasFlag(ctx context.Context, provider string, flag *regexp.Regexp, args ...string) bool {
	out, err := capture(ctx, provider, args...)
	return err == nil && flag.Match(out)
}

func claudeAccount(ctx context.Context, s *Status) error {
	raw, err := capture(ctx, "claude", "auth", "status", "--json")
	var a struct {
		LoggedIn                                           *bool
		AuthMethod, APIProvider, Email, OrgID, AccountUUID string
	}
	if json.Unmarshal(raw, &a) != nil || a.LoggedIn == nil {
		return errInspect
	}
	if err != nil {
		var exit *exec.ExitError
		if *a.LoggedIn || !errors.As(err, &exit) || exit.ExitCode() != 1 {
			return errInspect
		}
	}
	if !*a.LoggedIn {
		return nil
	}
	if a.AuthMethod != "claude.ai" || a.APIProvider != "" && a.APIProvider != "firstParty" {
		return errAccount
	}
	return s.bind("claude", a.Email, a.AccountUUID, a.OrgID)
}

func codexAccount(ctx context.Context, s *Status) error {
	// A short-lived stdio app-server avoids relying on "codex login status",
	// which only identifies the sign-in method on older versions.
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd, err := Command(ctx, "codex", "app-server")
	if err != nil {
		return err
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return errInspect
	}
	defer stdin.Close()
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return errInspect
	}
	defer stdout.Close()
	if err = cmd.Start(); err != nil {
		return errInspect
	}
	// A hung launcher or an inherited descriptor must not prevent cancellation.
	stop := context.AfterFunc(ctx, func() { _ = stdout.Close() })
	defer func() {
		stop()
		cancel()
		_ = cmd.Wait()
	}()
	decoder := json.NewDecoder(io.LimitReader(stdout, readLimit))
	if _, err = io.WriteString(stdin, `{"method":"initialize","id":1,"params":{"clientInfo":{"name":"agentmux","title":"AgentMux","version":"1"},"capabilities":{"experimentalApi":true}}}`+"\n"); err != nil {
		return errInspect
	}
	if _, err = reply(decoder, 1); err != nil {
		return err
	}
	if _, err = io.WriteString(stdin, `{"method":"initialized","params":{}}
{"method":"account/read","id":2,"params":{"refreshToken":false}}
`); err != nil {
		return errInspect
	}
	raw, err := reply(decoder, 2)
	if err != nil {
		return err
	}
	var result struct {
		Account          json.RawMessage
		UserID           string
		WorkspaceRouting struct{ ChatGPTAccountID string }
	}
	if json.Unmarshal(raw, &result) != nil || len(result.Account) == 0 {
		return errInspect
	}
	if string(result.Account) == "null" {
		return nil
	}
	var account struct{ Type, Email, WorkspaceName string }
	if json.Unmarshal(result.Account, &account) != nil {
		return errInspect
	}
	if account.Type != "chatgpt" {
		return errAccount
	}
	workspace := result.WorkspaceRouting.ChatGPTAccountID
	if workspace == "" {
		workspace = account.WorkspaceName
	}
	return s.bind("codex", account.Email, result.UserID, workspace)
}

func reply(decoder *json.Decoder, id int) (json.RawMessage, error) {
	for {
		var envelope struct {
			ID     *int
			Method string
			Result json.RawMessage
			Error  json.RawMessage
		}
		if decoder.Decode(&envelope) != nil {
			return nil, errInspect
		}
		if envelope.ID == nil && envelope.Method != "" {
			continue
		} // asynchronous notification
		if envelope.ID == nil || *envelope.ID != id || len(envelope.Error) != 0 || len(envelope.Result) == 0 {
			return nil, errInspect
		}
		return envelope.Result, nil
	}
}
