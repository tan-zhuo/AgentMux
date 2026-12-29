package app

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"agentmux/internal/cloudlogin"
	"agentmux/internal/plugin"
)

// BossSource is safe for the room settings UI. Never return a cloudBinding,
// a pluginEntry or the opaque account identity to callers.
type BossSource struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Provider string `json:"provider"`
	Model    string `json:"model"`
	Personal bool   `json:"personal"`
}

var errBossSource = errors.New("群助理的账号、项目或模型已变化，请重新选择并授权")

func bossAPIKeyOK(key string) bool {
	return key != "" && len(key) <= 4096 && validToken.MatchString(key)
}

// The generic redactor covers shell assignments. Also catch common
// localized labels, JSON fields, OAuth headers and Google developer keys.
var bossSecretPattern = regexp.MustCompile(`(?i)(?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|密码|密碼|口令|密钥|密鑰|令牌)["']?\s*[:=：]\s*[^\s,，}]|authorization["']?\s*:\s*["']?basic\s+\S+|AIza[A-Za-z0-9_-]{35}`)

// A group may have unrelated credentials, e.g. its repository token or an
// MCP key. Prevent accidental transfer even when their formats are unknown.
func (b pluginBook) bossSensitive(text string) bool {
	if b.parent != nil && b.parent.bossSensitive(text) {
		return true
	}
	if b.hasDeliveryCredential(text) || bossSecretPattern.MatchString(text) || b.Boss != nil && b.Boss.Identity != "" && strings.Contains(text, b.Boss.Identity) {
		return true
	}
	for _, e := range b.Cloud {
		if e.Identity != "" && strings.Contains(text, e.Identity) {
			return true
		}
	}
	for _, e := range b.Entries {
		if e.Key != "" && strings.Contains(text, e.Key) {
			return true
		}
	}
	return false
}

func (s *CloudService) bossSources(b pluginBook) []BossSource {
	sources := []BossSource{}
	if a := b.defaultAI; a.covers(b.room) && (!personal(a.Provider) || s.desktop) {
		name := map[string]string{"codex": "Codex", "claude": "Claude Code"}[a.Provider]
		if name == "" {
			for _, m := range assistantModels() {
				if m.Provider == a.Provider {
					name = m.Name
					break
				}
			}
		}
		sources = append(sources, BossSource{ID: defaultSource, Provider: a.Provider, Model: a.Model, Personal: personal(a.Provider), Name: name})
	}
	if b.parent != nil && b.Boss != nil && b.Boss.SourceID == parentSource {
		for _, source := range s.bossSources(*b.parent) {
			if source.ID == b.parent.Boss.SourceID && source.Provider == b.Boss.Provider {
				source.ID = parentSource
				source.Model = b.Boss.Model
				sources = append(sources, source)
				break
			}
		}
	}
	if c := b.Boss; c != nil && s.desktop && c.Project == b.room.ProjectID && personal(c.SourceID) && c.SourceID == c.Provider && c.Identity != "" && c.Key == "" && c.Model == "" {
		name := "Codex"
		if c.SourceID == "claude" {
			name = "Claude Code"
		}
		sources = append(sources, BossSource{ID: c.SourceID, Provider: c.SourceID, Personal: true, Name: name})
	}
	if cfg := b.Boss; cfg != nil && cfg.Project == b.room.ProjectID && bossAPIKeyOK(cfg.Key) && validModel.MatchString(cfg.Model) &&
		deliveryText(cfg.Model, 120) && !b.bossSensitive(cfg.Model) {
		for _, p := range pluginPresets() {
			if p.Protocol == "ai" && p.Kind == cfg.Provider {
				sources = append(sources, BossSource{ID: "direct", Name: p.Name, Provider: p.Kind, Model: cfg.Model})
			}
		}
	}
	// Existing model plugins grant their employees specific tools. That
	// permission does not authorize free-form assistant messages.
	// A damaged or imported book must never route a key from a different
	// record to the selected provider, even when one duplicate is inactive.
	counts := make(map[string]int, len(b.Cloud))
	for _, e := range b.Cloud {
		counts[e.Account.ID]++
	}
	for _, e := range b.Cloud {
		a := e.Account
		if counts[a.ID] != 1 || !roomUUID(a.ID) || !e.matches(b.room) || !deliveryAvailable(a) || a.ProjectMismatch ||
			!deliveryText(a.Name, 64) || b.bossSensitive(a.Name) || s.checkAgent(b.room, a.AgentID) != nil {
			continue
		}
		if personal(a.Provider) {
			if !s.desktop || e.Key != "" || e.Identity == "" {
				continue
			}
		} else if !hostedProvider(a.Provider) || !bossAPIKeyOK(e.Key) || e.Identity != "" {
			continue
		}
		sources = append(sources, BossSource{ID: a.ID, Name: a.Name, Provider: a.Provider, Personal: personal(a.Provider)})
	}
	return sources
}

// Resolve from the current encrypted book on every turn. An environment
// credential needs an explicitly selected text model; an account identified
// by the desktop CLI never receives, or falls back to, an API credential.
func (s *CloudService) bossTarget(b pluginBook, sourceID, model string) (plugin.AI, *cloudBinding, error) {
	var found *BossSource
	for _, source := range s.bossSources(b) {
		if source.ID == sourceID {
			found = &source
			break
		}
	}
	if found == nil {
		return plugin.AI{}, nil, errBossSource
	}
	if sourceID == parentSource {
		if b.parent == nil || model != b.parent.Boss.Model {
			return plugin.AI{}, nil, errBossSource
		}
		return s.bossTarget(*b.parent, b.parent.Boss.SourceID, model)
	}
	var key string
	if personal(sourceID) {
		if model != "" {
			return plugin.AI{}, nil, errBossSource
		}
		return plugin.AI{}, &cloudBinding{Account: CloudAccount{Provider: sourceID}, Identity: b.Boss.Identity}, nil
	}
	if sourceID == defaultSource {
		a := b.defaultAI
		if b.Boss == nil || b.Boss.SourceID != defaultSource || b.Boss.GrantID != a.ID || a.Model != model || b.Boss.Project != b.room.ProjectID || b.Boss.Provider != a.Provider {
			return plugin.AI{}, nil, errBossSource
		}
		if found.Personal {
			return plugin.AI{}, &cloudBinding{Account: CloudAccount{Provider: a.Provider}, Identity: a.Identity}, nil
		}
		key = a.Key
	} else if sourceID == "direct" {
		if found.Model != model {
			return plugin.AI{}, nil, errBossSource
		}
		key = b.Boss.Key
	} else {
		e, err := s.target(b, sourceID)
		if err != nil {
			return plugin.AI{}, nil, err
		}
		if found.Personal {
			if model != "" {
				return plugin.AI{}, nil, errBossSource
			}
			return plugin.AI{}, e, nil
		}
		key = e.Key
	}
	if validModel.MatchString(model) && deliveryText(model, 120) && !b.bossSensitive(model) {
		for _, p := range pluginPresets() {
			if p.Protocol == "ai" && p.Kind == found.Provider {
				return plugin.AI{Base: p.Endpoint, Model: model, Token: key}, nil, nil
			}
		}
	}
	return plugin.AI{}, nil, errBossSource
}

func (s *CloudService) bossModel(ctx context.Context, b pluginBook, sourceID, model, system, input string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if len(system) > 16<<10 || len(input) > 64<<10 || !deliveryText(system, 16<<10) || !deliveryText(input, 64<<10) ||
		b.bossSensitive(system) || b.bossSensitive(input) {
		return "", errors.New("消息过长、格式无效或含有疑似凭据，请检查后再发送")
	}
	ai, account, err := s.bossTarget(b, sourceID, model)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 150*time.Second)
	defer cancel()
	var raw string
	if account == nil {
		raw, err = ai.Text(ctx, system, input)
	} else {
		raw, err = s.bossPersonal(ctx, *account, system+"\n\n"+input)
	}
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err != nil {
		return "", err
	}
	if len(raw) > 64<<10 || !deliveryText(raw, 64<<10) || b.bossSensitive(raw) {
		return "", errors.New("群助理回复不完整、过长或疑似包含凭据，未采用")
	}
	return strings.TrimSpace(raw), nil
}

func (s *CloudService) bossPersonal(ctx context.Context, e cloudBinding, prompt string) (string, error) {
	if !s.desktop || !personal(e.Account.Provider) || e.Identity == "" || e.Key != "" {
		return "", errDesktopLogin
	}
	if !s.core.cloudAuth.TryLock() {
		return "", errors.New("正在登录或使用个人账号，请稍后重试")
	}
	defer s.core.cloudAuth.Unlock()
	info, err := s.inspect(ctx, e.Account.Provider)
	if err != nil || !info.Installed || !info.SignedIn || info.Identity != e.Identity {
		return "", errors.New("当前个人账号与群授权不一致，请检查本机登录")
	}
	if e.Account.Provider == "claude" {
		return claudeDelivery(ctx, prompt, func(string) error { return nil })
	}
	return bossCodex(ctx, prompt)
}

var errBossCodex = errors.New("Codex 未完成独立的只读文本回复。请检查本机登录、额度和 CLI 的隔离选项支持，或选择文字模型 API")

// Use the local signed-in client, not a cloud task. Refuse older clients that
// cannot ignore user config or disable tools. Never retry with fewer flags.
func bossCodex(ctx context.Context, prompt string) (string, error) {
	args := []string{
		"exec", "--strict-config", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check",
		"--json", "--sandbox", "read-only", "-c", `approval_policy="never"`, "-c", `web_search="disabled"`,
		"-c", `forced_login_method="chatgpt"`, "-c", "project_doc_max_bytes=0", "-c", "mcp_servers={}", "--enable", "skip_host_skill_discovery",
	}
	for _, feature := range []string{
		"shell_tool", "unified_exec", "shell_snapshot", "hooks", "apps", "plugins", "skill_search", "skill_mcp_dependency_install",
		"browser_use", "computer_use", "view_image", "image_generation", "multi_agent", "multi_agent_v2", "memories",
	} {
		args = append(args, "--disable", feature)
	}
	cmd, err := cloudlogin.Command(ctx, "codex", append(args, "-")...)
	if err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp("", "agentmux-codex-")
	if err != nil {
		return "", errors.New("无法创建 Codex 独立临时目录")
	}
	defer os.RemoveAll(dir)
	out := cloudOutput{limit: 2 << 20}
	cmd.Dir, cmd.Stdin, cmd.Stdout = dir, strings.NewReader(prompt), &out
	if err = cmd.Run(); err != nil {
		return "", errBossCodex
	}
	return bossCodexResult(out.data.String())
}

// Ignore private reasoning. Accept exactly one complete text turn. Any
// command, tool invocation, extra turn, error or truncated event fails closed.
func bossCodexResult(events string) (string, error) {
	if !utf8.ValidString(events) {
		return "", errBossCodex
	}
	var phase int
	var answer string
	for line := range strings.Lines(events) {
		var e struct {
			Type string
			Item struct{ Type, Text string }
		}
		if json.Unmarshal([]byte(line), &e) != nil {
			return "", errBossCodex
		}
		switch {
		case phase == 0 && e.Type == "thread.started":
			phase++
		case phase == 1 && e.Type == "turn.started":
			phase++
		case phase == 2 && (e.Type == "item.started" || e.Type == "item.completed"):
			if e.Item.Type == "reasoning" {
				continue
			}
			if e.Item.Type != "agent_message" || answer != "" {
				return "", errBossCodex
			}
			if e.Type == "item.completed" {
				answer = strings.TrimSpace(e.Item.Text)
				if answer == "" {
					return "", errBossCodex
				}
			}
		case phase == 2 && answer != "" && e.Type == "turn.completed":
			phase++
		default:
			return "", errBossCodex
		}
	}
	if phase != 3 {
		return "", errBossCodex
	}
	return answer, nil
}
