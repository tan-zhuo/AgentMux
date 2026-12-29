package plugin

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	deliveryPromptLimit = 1 << 20
	deliveryAnswerLimit = 512 << 10
	deliveryBodyLimit   = 4 << 20
)

var (
	deliveryModel       = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,191}$`)
	errDeliveryProtocol = errors.New("invalid or unexpected cloud session response")
	errDeliveryAccess   = errors.New("cloud session must be idle and isolated, without tools, subagents, mounted files, skills, plugins or vaults")
	errDeliveryAnswer   = errors.New("missing, incomplete or unsafe cloud agent answer")
)

// ValidateDelivery checks identifiers offline. Claude Managed Agents takes an
// existing agent ID in place of the OpenAI inline agent's model name.
func ValidateDelivery(provider, envID, model string) error {
	if !hostedID.MatchString(envID) {
		return errors.New("invalid cloud environment ID")
	}
	switch provider {
	case "openai":
		if !deliveryModel.MatchString(model) {
			return errors.New("invalid OpenAI Agents model")
		}
	case "anthropic":
		if !hostedID.MatchString(model) || !strings.HasPrefix(model, "agent_") || model == "agent_" {
			return errors.New("use an existing Claude Managed Agents agent ID (agent_…)")
		}
	default:
		return errHostedProvider
	}
	return nil
}

// Deliver opens one fresh session for one text-only turn. Persist the session
// before submitting any task data. Neither POST is retried: a lost response
// does not prove that the service did not receive a billable request.
func (h Hosted) Deliver(ctx context.Context, envID, model, prompt string, onSession func(string) error) (string, error) {
	if err := ValidateDelivery(h.Provider, envID, model); err != nil {
		return "", err
	}
	if h.Key == "" || len(h.Key) > 4096 || !visibleASCII(h.Key) || h.unsafeLabel(envID) || h.unsafeLabel(model) {
		return "", errors.New("invalid cloud credentials or identifiers")
	}
	if len(prompt) > deliveryPromptLimit || strings.TrimSpace(prompt) == "" || !utf8.ValidString(prompt) ||
		strings.Contains(prompt, h.Key) || strings.IndexByte(prompt, 0) >= 0 || onSession == nil {
		return "", errors.New("invalid, unsafe or oversized cloud task, or missing session recorder")
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	if h.client == nil {
		h.client = HTTPClient()
		defer h.client.CloseIdleConnections()
	}
	env, err := h.Get(ctx, envID)
	if err != nil {
		return "", err
	}
	switch env.Status {
	case "pending", "failed", "expired", "archived":
		return "", fmt.Errorf("cloud environment is %s, check the environment before dispatch", env.Status)
	}
	session, err := h.deliverySession(ctx, envID, model, onSession)
	if err != nil {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	var answer string
	if h.Provider == "openai" {
		answer, err = h.openAITurn(ctx, session, prompt)
	} else {
		answer, err = h.claudeTurn(ctx, session, prompt)
	}
	if ctx.Err() != nil {
		// Acknowledgement is not proof of termination. Always stop locally
		// and make just one bounded, best-effort remote interrupt request.
		stop, done := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer done()
		kind := "agent.session.input.cancel"
		if h.Provider == "anthropic" {
			kind = "user.interrupt"
		}
		_ = h.sendDeliveryEvent(stop, session.ID, map[string]any{"type": kind}, nil)
		return "", fmt.Errorf("remote stop unconfirmed, check the provider session: %w", ctx.Err())
	}
	if err != nil {
		return "", err
	}
	if len(answer) > deliveryAnswerLimit || strings.TrimSpace(answer) == "" ||
		strings.Contains(answer, h.Key) || strings.IndexByte(answer, 0) >= 0 {
		return "", errDeliveryAnswer
	}
	return answer, nil
}

// Only fixed provider endpoints and paths constructed from validated session IDs.
// Never surface raw HTTP errors, request bodies or provider diagnostics to chat.
func (h Hosted) deliveryRequest(ctx context.Context, path string, body, result any) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	base := "https://api.openai.com/v1/agents/sessions"
	if h.Provider == "anthropic" {
		base = "https://api.anthropic.com/v1/sessions"
	}
	method := http.MethodGet
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return errors.New("invalid cloud session request")
		}
		method, reader = http.MethodPost, bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, reader)
	if err != nil {
		return errors.New("invalid cloud session endpoint")
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if h.Provider == "openai" {
		req.Header.Set("Authorization", "Bearer "+h.Key)
		req.Header.Set("OpenAI-Beta", "agents=v1")
	} else {
		req.Header.Set("x-api-key", h.Key)
		req.Header.Set("anthropic-version", "2026-10-21")
		req.Header.Set("anthropic-beta", "managed-agents-2026-04-01")
	}
	resp, err := h.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("cloud session connection failed, check provider activity before retrying")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		reason := "check provider activity before retrying"
		switch resp.StatusCode {
		case 400, 404, 409, 422:
			reason = "check environment availability, model or agent ID and session API access"
		case 401, 403:
			reason = "check API key and workspace permissions"
		case 429:
			reason = "check rate limits and quota"
		}
		return fmt.Errorf("%s session HTTP %d: %s", h.label(), resp.StatusCode, reason)
	}
	if result == nil {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, deliveryBodyLimit+1))
	if err != nil || len(data) > deliveryBodyLimit || !utf8.Valid(data) || json.Unmarshal(data, result) != nil {
		return errDeliveryProtocol
	}
	return nil
}

type cloudSession struct {
	ID, Type, Object, Status string
	Error                    *json.RawMessage
	Agent                    struct {
		ID, Type      string
		Model         json.RawMessage
		Tools, Skills []json.RawMessage
		MCPServers    []json.RawMessage `json:"mcp_servers"`
		Multiagent    *json.RawMessage
		Subagents     struct{ Enabled *bool } `json:"multi_agent"`
	}
	Environment struct {
		ID, Type               string
		Network                struct{ Access string }
		Desktop                struct{ Enabled bool }
		Files, Skills, Plugins []json.RawMessage
		Capabilities           []string `json:"capability_directories"`
	}
	EnvironmentID string   `json:"environment_id"`
	Vaults        []string `json:"vault_ids"`
	Resources     []json.RawMessage
	Actions       []json.RawMessage `json:"required_actions"`
}

func (h Hosted) deliverySession(ctx context.Context, envID, model string, record func(string) error) (cloudSession, error) {
	// Both providers accept a session without initial input. Explicit
	// overrides clear inherited tools without changing any saved agent.
	var body map[string]any
	if h.Provider == "openai" {
		body = map[string]any{
			"agent":       map[string]any{"model": model, "tools": nil, "multi_agent": map[string]bool{"enabled": false}},
			"environment": map[string]string{"type": "openai_hosted", "environment_id": envID},
			"stream":      false,
		}
	} else {
		body = map[string]any{
			"agent":          map[string]any{"type": "agent_with_overrides", "id": model, "tools": []any{}, "skills": []any{}, "mcp_servers": []any{}},
			"environment_id": envID,
		}
	}
	var s cloudSession
	if err := h.deliveryRequest(ctx, "", body, &s); err != nil {
		return s, err
	}
	if !hostedID.MatchString(s.ID) || h.unsafeLabel(s.ID) {
		return s, errDeliveryProtocol
	}
	if err := record(s.ID); err != nil {
		return s, errors.New("could not record cloud session, task was not sent")
	}
	a, e := s.Agent, s.Environment
	if s.Status != "idle" || s.Error != nil || s.Vaults == nil || len(s.Vaults)+len(s.Actions)+len(s.Resources) != 0 ||
		a.Tools == nil || len(a.Tools)+len(a.Skills)+len(a.MCPServers) != 0 || a.Multiagent != nil {
		return s, errDeliveryAccess
	}
	if h.Provider == "openai" {
		var actual string
		if s.Object != "agent.session" || !hostedID.MatchString(a.ID) || json.Unmarshal(a.Model, &actual) != nil ||
			actual != model || e.ID != envID || e.Type != "openai_hosted" {
			return s, errDeliveryProtocol
		}
		if s.Actions == nil || a.Subagents.Enabled == nil || *a.Subagents.Enabled {
			return s, errDeliveryAccess
		}
		if e.Network.Access != "disabled" || e.Desktop.Enabled || e.Files == nil || e.Skills == nil ||
			e.Plugins == nil || e.Capabilities == nil || len(e.Files)+len(e.Skills)+len(e.Plugins)+len(e.Capabilities) != 0 {
			return s, errors.New("use an isolated OpenAI environment with networking and desktop disabled and no files, skills or plugins")
		}
	} else if s.Type != "session" || a.Type != "agent" || a.ID != model || s.EnvironmentID != envID {
		return s, errDeliveryProtocol
	} else if a.MCPServers == nil || a.Skills == nil || s.Resources == nil {
		return s, errDeliveryAccess
	}
	return s, nil
}

func (h Hosted) sendDeliveryEvent(ctx context.Context, session string, event map[string]any, result any) error {
	return h.deliveryRequest(ctx, "/"+session+"/events", map[string]any{"events": []any{event}}, result)
}

func waitDelivery(ctx context.Context) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(2 * time.Second):
		return nil
	}
}
