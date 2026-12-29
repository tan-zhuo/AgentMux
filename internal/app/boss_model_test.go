package app

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"agentmux/internal/cloudlogin"
	"github.com/google/uuid"
)

func TestBossModelSourceScope(t *testing.T) {
	o, d, member, _, _ := newPluginTest(t)
	s := NewCloudService(o.core, true)
	b := pluginBook{room: d.Groups[0]}
	b.Boss = &bossConfig{Key: "direct-api-secret", Project: b.room.ProjectID, Provider: "deepseek", Model: "text-v1"}
	b.Entries = []pluginEntry{{Config: PluginConnection{ID: uuid.NewString(), Name: "other plugin", Enabled: true, Kind: "openai", Model: "text-v1"}, Key: "plugin-api-secret", Project: b.room.ProjectID}}
	apiID, personalID := uuid.NewString(), uuid.NewString()
	b.Cloud = []cloudBinding{
		{Account: CloudAccount{ID: apiID, Provider: "openai", Name: "Developer", Status: "ready", AgentID: member}, Key: "developer-api-secret", Project: b.room.ProjectID},
		{Account: CloudAccount{ID: personalID, Provider: "claude", Name: "Local", Status: "linked"}, Identity: "private-identity", Project: b.room.ProjectID},
		{Account: CloudAccount{ID: uuid.NewString(), Provider: "claude", Name: "Another", Status: "switched"}, Identity: "private-identity", Project: b.room.ProjectID},
	}
	for i := range b.Cloud {
		b.Cloud[i].ScopeStamp = b.room.ScopeStamp
	}
	sources := s.bossSources(b)
	if len(sources) != 3 || sources[0].ID != "direct" || sources[0].Model != "text-v1" || sources[1].Model != "" || !sources[2].Personal {
		t.Fatal("unexpected source projection")
	}
	data, err := json.Marshal(sources)
	if err != nil || strings.Contains(string(data), "private-identity") || strings.Contains(string(data), "api-secret") {
		t.Fatal("exposed account secrets")
	}
	api, account, err := s.bossTarget(b, "direct", "text-v1")
	if err != nil || account != nil || api.Token != b.Boss.Key || api.Base != "https://api.deepseek.com" || api.Model != "text-v1" {
		t.Fatal("wrong text account mapping")
	}
	api, account, err = s.bossTarget(b, apiID, "chat-model")
	if err != nil || account != nil || api.Token != b.Cloud[0].Key || api.Base != "https://api.openai.com/v1" || api.Model != "chat-model" {
		t.Fatal("wrong hosted credential mapping")
	}
	for _, pair := range [][2]string{
		{"direct", "another-model"}, {apiID, ""}, {apiID, "invalid model"}, {apiID, b.Boss.Key},
		{b.Entries[0].Config.ID, "text-v1"}, {personalID, "model"}, {b.Cloud[2].Account.ID, ""},
	} {
		if _, _, err = s.bossTarget(b, pair[0], pair[1]); err == nil {
			t.Fatal("unapproved source or model accepted")
		}
	}
	if len(NewCloudService(o.core, false).bossSources(b)) != 2 {
		t.Fatal("personal account exposed on web")
	}
	copy := b.Cloud[0]
	copy.Account.Provider, copy.Account.Status = "anthropic", "expired"
	b.Cloud = append([]cloudBinding{copy}, b.Cloud...)
	if _, _, err = s.bossTarget(b, apiID, "chat-model"); err == nil {
		t.Fatal("ambiguous source ID could route the wrong credential")
	}
	b.Cloud = b.Cloud[1:]
	b.Cloud[0].ScopeStamp = uuid.NewString()
	if _, _, err = s.bossTarget(b, apiID, "chat-model"); err == nil {
		t.Fatal("detached cloud credential accepted after project rebind")
	}
	b.Cloud[0].ScopeStamp = b.room.ScopeStamp
	b.Cloud[0].Account.AgentID = uuid.NewString()
	if _, _, err = s.bossTarget(b, apiID, "chat-model"); err == nil {
		t.Fatal("invalid agent binding accepted")
	}
	b.Boss.Provider = "mcp"
	if _, _, err = s.bossTarget(b, "direct", "text-v1"); err == nil {
		t.Fatal("MCP endpoint accepted as a model")
	}
	b.Boss.Provider = "openai"
	b.room.ProjectID = uuid.NewString()
	if len(s.bossSources(b)) != 0 {
		t.Fatal("accounts survived a project change")
	}
}

func bossDesktopFixture(t *testing.T, provider string) (*CloudService, pluginBook, string) {
	t.Helper()
	s, e := desktopDeliveryFixture(t, provider)
	e.Account.ID = uuid.NewString()
	e.Account.Name = "Local"
	e.Account.Status = "linked"
	e.Account.EnvironmentID = ""
	e.Account.Repository = ""
	b := pluginBook{room: RoomGroup{ID: "all"}, Cloud: []cloudBinding{e}}
	return s, b, e.Account.ID
}

func TestBossModelPersonalCodex(t *testing.T) {
	s, b, id := bossDesktopFixture(t, "codex")
	dir := deliveryScript(t, "codex", `
[ "$PWD" != "$HOME" ] || exit 24
case "$*" in
  "exec "*--ephemeral*--ignore-user-config*"--sandbox read-only"*'forced_login_method="chatgpt"'*mcp_servers=*skip_host_skill_discovery*"--disable shell_tool"*"--disable hooks"*"--disable plugins"*" -") ;;
  *) exit 25 ;;
esac
[ "$(/bin/cat)" = "assistant instructions

private-prompt" ] || exit 26
echo "$PWD" > "$HOME/isolated-dir"
echo '{"type":"thread.started","thread_id":"test"}'
echo '{"type":"turn.started"}'
echo '{"type":"item.completed","item":{"type":"reasoning","text":"hidden"}}'
echo '{"type":"item.completed","item":{"type":"agent_message","text":"ready"}}'
echo '{"type":"turn.completed"}'
`)
	reply, err := s.bossModel(t.Context(), b, id, "", "assistant instructions", "private-prompt")
	if err != nil || reply != "ready" {
		t.Fatalf("bad reply: %q %v", reply, err)
	}
	path, err := os.ReadFile(filepath.Join(dir, "isolated-dir"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(strings.TrimSpace(string(path))); !os.IsNotExist(err) {
		t.Fatal("failed to clean up assistant directory")
	}
}

func TestBossModelPersonalClaude(t *testing.T) {
	s, b, id := bossDesktopFixture(t, "claude")
	deliveryScript(t, "claude", `
[ "$PWD" != "$HOME" ] || exit 24
[ "$1" = "-p" ] && [ "$4" = "--session-id" ] && [ "$6" = "--no-session-persistence" ] && [ "$7" = "--tools" ] && [ -z "$8" ] || exit 25
[ "$(/bin/cat)" = "assistant instructions

private-prompt" ] || exit 26
printf '{"type":"result","session_id":"%s","num_turns":1,"is_error":false,"subtype":"success","stop_reason":"end_turn","result":"ready"}' "$5"
`)
	reply, err := s.bossModel(t.Context(), b, id, "", "assistant instructions", "private-prompt")
	if err != nil || reply != "ready" {
		t.Fatalf("bad reply: %q %v", reply, err)
	}
}

func TestBossModelRejectsCredentialsAndAccountDrift(t *testing.T) {
	s, b, id := bossDesktopFixture(t, "codex")
	dir := deliveryScript(t, "codex", `echo unexpected > "$HOME/invoked"`)
	b.Boss = &bossConfig{Key: "direct-secret"}
	b.Entries = []pluginEntry{{Key: "plugin-secret"}}
	b.Repo = &deliveryRepoSecret{Token: "repo-secret"}
	for _, msg := range []string{"", "direct-secret", "plugin-secret", "repo-secret", "DB_PASSWORD=not-for-chat", strings.Repeat("a", 65537)} {
		if got, err := s.bossModel(t.Context(), b, id, "", "instructions", msg); err == nil || got != "" {
			t.Fatal("invalid prompt sent")
		}
	}
	if _, err := NewCloudService(s.core, false).bossModel(t.Context(), b, id, "", "instructions", "text"); err == nil {
		t.Fatal("web caller used desktop login")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := s.bossModel(ctx, b, id, "", "instructions", "text"); !errors.Is(err, context.Canceled) {
		t.Fatal("ignored cancellation")
	}
	s.inspect = func(context.Context, string) (cloudlogin.Status, error) {
		return cloudlogin.Status{Installed: true, SignedIn: true, Identity: "other-user"}, nil
	}
	if _, err := s.bossModel(t.Context(), b, id, "", "instructions", "text"); err == nil {
		t.Fatal("accepted a switched account")
	}
	if _, err := os.Stat(filepath.Join(dir, "invoked")); !os.IsNotExist(err) {
		t.Fatal("invalid call reached CLI")
	}
}

func TestBossModelCodexTurnValidation(t *testing.T) {
	const init = `{"type":"thread.started"}
{"type":"turn.started"}
`
	const final = `{"type":"item.completed","item":{"type":"agent_message","text":"ready"}}
{"type":"turn.completed"}`
	for _, raw := range []string{
		"", init, final, init + final + "\n" + final, init + final + "\nnot-json",
		init + `{"type":"item.completed","item":{"type":"command_execution"}}` + "\n" + final,
		init + `{"type":"item.started","item":{"type":"mcp_tool_call"}}` + "\n" + final,
		init + `{"type":"turn.failed"}` + "\n" + final,
		init + strings.Replace(final, "ready", "", 1),
	} {
		if out, err := bossCodexResult(raw); err == nil || out != "" {
			t.Fatal("accepted tool use, extra turns or incomplete text")
		}
	}
}

// Run the group RPC through the production model adapter and persistence.
// Only identity probing and the provider executable are replaced.
func TestBossModelFromDesktopGrant(t *testing.T) {
	o, _, _ := newRoomFixture(t)
	s, e := desktopDeliveryFixture(t, "codex")
	s.core = o.core
	deliveryScript(t, "codex", `
[ "$1" = "exec" ] || exit 30
input=$(/bin/cat)
case "$input" in
  *"allowHiring"*'"message":"start a team"'*) ;;
  *) exit 31 ;;
esac
echo '{"type":"thread.started"}'
echo '{"type":"turn.started"}'
/bin/cat <<'REPLY'
{"type":"item.completed","item":{"type":"agent_message","text":"{\"reply\":\"Let's start.\",\"hires\":[{\"name\":\"Robin\",\"role\":\"qa\",\"duty\":\"Test the checkout flow\"}]}"}}
REPLY
echo '{"type":"turn.completed"}'
`)
	list, err := s.List("all")
	if err != nil {
		t.Fatal(err)
	}
	in := BossGrant{SourceID: "codex", Identity: e.Identity, Auto: true}
	if _, err := NewCloudService(o.core, false).BossSet("all", list.Revision, in, ""); err == nil {
		t.Fatal("remote client permitted local sign-in")
	}
	if _, err := s.BossSet("all", list.Revision, BossGrant{SourceID: "codex", Identity: "different"}, ""); err == nil {
		t.Fatal("account drift")
	}
	direct, err := s.BossSet("all", list.Revision, in, "")
	if err != nil || !direct.Enabled || direct.SourceID != "codex" {
		t.Fatal("personal login failed", err)
	}
	first, err := s.BossSpeak("all", direct.Revision, "", "start a team")
	if err != nil || len(first.State.Employees) != 1 {
		t.Fatal("personal text turn failed", err)
	}
	list, err = s.List("all")
	if err != nil || len(list.Accounts) != 0 {
		t.Fatal("chat grant created cloud employee", err)
	}
	list, err = s.Connect("all", list.Revision, CloudInput{Name: "My account", Provider: "codex", Identity: e.Identity}, "")
	if err != nil {
		t.Fatal(err)
	}
	st, err := s.BossSet("all", list.Revision, BossGrant{SourceID: list.Accounts[0].ID, Auto: true}, "")
	if err != nil || !st.Enabled {
		t.Fatal("desktop grant failed", err)
	}
	if _, err := NewCloudService(s.core, false).BossSpeak("all", st.Revision, "", "start a team"); err == nil {
		t.Fatal("desktop grant enabled personal CLI from web")
	}
	result, err := s.BossSpeak("all", st.Revision, "", "start a team")
	if err != nil || len(result.State.Employees) != 1 || result.State.Employees[0].Name != "Robin" || len(result.Messages) != 2 {
		t.Fatal("team reply or membership missing", err)
	}
	if _, err := s.BossSpeak("all", st.Revision, "", "start a team"); err == nil {
		t.Fatal("replayed used revision")
	}
}
