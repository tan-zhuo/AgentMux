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
	"unicode"
	"unicode/utf8"
)

// Hosted manages provider API resources. It does not consume a CLI's sign-in,
// a user's browser cookies, or the credentials of any other connection.
type Hosted struct {
	Provider string
	Key      string       `json:"-"`
	client   *http.Client // test transport only
}

type HostedSpec struct {
	Name   string   `json:"name"`
	Python []string `json:"python"`
	NPM    []string `json:"npm"`
	System []string `json:"system"`
}

type HostedEnvironment struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Status string `json:"status"`
}

type HostedList struct {
	Items   []HostedEnvironment `json:"items"`
	HasMore bool                `json:"hasMore"`
}

var (
	hostedID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,191}$`)
	// The first group is always the package name. Only registry packages
	// and exact version pins are accepted. Never take flags, scripts or URLs.
	pythonPackage     = regexp.MustCompile(`^([A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?)(?:==[0-9][0-9A-Za-z.+_-]*)?$`)
	pythonSep         = regexp.MustCompile(`[_.-]+`)
	npmPackage        = regexp.MustCompile(`^((?:@[a-z0-9][a-z0-9_.-]*/)?[a-z0-9][a-z0-9_.-]*)(?:@[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?)?$`)
	aptPackage        = regexp.MustCompile(`^([a-z0-9][a-z0-9+.-]*)(?:=(?:[0-9]+:)?[0-9][0-9A-Za-z.+~-]*)?$`)
	errHostedProvider = errors.New("unsupported hosted environment provider")
)

func (h Hosted) unsafeLabel(value string) bool {
	return !utf8.ValidString(value) || (h.Key != "" && strings.Contains(value, h.Key)) ||
		strings.IndexFunc(value, func(c rune) bool { return unicode.IsControl(c) || unicode.In(c, unicode.Cf, unicode.Zl, unicode.Zp) }) >= 0
}

// Validate performs only local checks. Existence and compatibility of packages
// are verified by the provider at install time.
func (h Hosted) Validate(s HostedSpec) error {
	if h.Provider != "openai" && h.Provider != "anthropic" {
		return errHostedProvider
	}
	if s.Name == "" || strings.TrimSpace(s.Name) != s.Name || utf8.RuneCountInString(s.Name) > 80 || h.unsafeLabel(s.Name) {
		return errors.New("use a hosted environment name of 1–80 characters without control characters or surrounding whitespace")
	}
	for _, group := range []struct {
		kind     string
		pattern  *regexp.Regexp
		packages []string
	}{
		{"Python", pythonPackage, s.Python}, {"npm", npmPackage, s.NPM}, {"system", aptPackage, s.System},
	} {
		if len(group.packages) > 32 {
			return fmt.Errorf("at most 32 %s packages", group.kind)
		}
		seen := make(map[string]bool, len(group.packages))
		for _, item := range group.packages {
			match := group.pattern.FindStringSubmatch(item)
			if len(item) > 128 || match == nil || h.unsafeLabel(item) {
				return fmt.Errorf("invalid %s package, use a name or exact version only", group.kind)
			}
			name := match[1]
			if group.pattern == pythonPackage {
				name = pythonSep.ReplaceAllString(strings.ToLower(name), "-")
			}
			if seen[name] {
				return fmt.Errorf("duplicate %s package", group.kind)
			}
			seen[name] = true
		}
	}
	return nil
}

func (h Hosted) createBody(s HostedSpec) any {
	// OpenAI's prewarming endpoint has no name field. Keep a friendly
	// label locally, not in a remote environment variable or setup command.
	if h.Provider == "openai" {
		settings := map[string]any{
			"type":    "openai_hosted",
			"network": map[string]string{"access": "disabled"},
			"desktop": map[string]bool{"enabled": false},
		}
		if len(s.Python)+len(s.NPM)+len(s.System) > 0 {
			settings["packages"] = map[string][]string{"python": s.Python, "npm": s.NPM, "system": s.System}
		}
		return map[string]any{"environment": settings}
	}
	packages := len(s.Python)+len(s.NPM)+len(s.System) > 0
	settings := map[string]any{
		"type":       "cloud",
		"networking": map[string]any{"type": "limited", "allowed_hosts": []string{}, "allow_mcp_servers": false, "allow_package_managers": packages},
	}
	if packages {
		settings["packages"] = map[string]any{"type": "packages", "pip": s.Python, "npm": s.NPM, "apt": s.System}
	}
	return map[string]any{"name": s.Name, "config": settings}
}

func (h Hosted) label() string {
	if h.Provider == "anthropic" {
		return "Claude Managed Agents"
	}
	return "OpenAI Agents prewarming beta"
}

func (h Hosted) request(ctx context.Context, id, requestID string, body, out any) error {
	var url string
	switch h.Provider {
	case "openai":
		url = "https://api.openai.com/v1/agents/environments"
	case "anthropic":
		url = "https://api.anthropic.com/v1/environments"
	default:
		return errHostedProvider
	}
	if h.Key == "" || len(h.Key) > 4096 || !visibleASCII(h.Key) {
		return fmt.Errorf("%s: invalid API key", h.label())
	}
	if id != "" {
		url += "/" + id
	}
	method := http.MethodGet
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return errors.New("invalid environment configuration")
		}
		method, reader = http.MethodPost, bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, reader)
	if err != nil {
		return errors.New("invalid hosted environment request")
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if h.Provider == "openai" {
		req.Header.Set("Authorization", "Bearer "+h.Key)
		req.Header.Set("OpenAI-Beta", "agents=v1")
		if requestID != "" {
			req.Header.Set("Idempotency-Key", requestID)
		}
	} else {
		req.Header.Set("x-api-key", h.Key)
		req.Header.Set("anthropic-version", "2026-10-21")
		req.Header.Set("anthropic-beta", "managed-agents-2026-04-01")
	}
	client := h.client
	if client == nil {
		client = HTTPClient()
		defer client.CloseIdleConnections()
	}
	// No application retries. In particular, a timeout does not prove that
	// creation failed, and Anthropic does not specify an idempotency header.
	resp, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("%s: %w", h.label(), ctx.Err())
		}
		return fmt.Errorf("%s: connection failed, check connectivity and environment list", h.label())
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		reason := "request failed, check the environment list before retrying"
		switch resp.StatusCode {
		case 400, 422:
			reason = "check environment settings and dependency versions"
		case 401:
			reason = "check the API key"
		case 403:
			reason = "check workspace permissions and API access"
		case 404:
			reason = "check environment ID and API availability"
		case 409:
			reason = "conflict, refresh the environment list"
		case 429:
			reason = "check rate limits and quota"
		}
		return fmt.Errorf("%s HTTP %d: %s", h.label(), resp.StatusCode, reason)
	}
	const max = 2 << 20
	data, err := io.ReadAll(io.LimitReader(resp.Body, max+1))
	if err != nil || len(data) > max || !utf8.Valid(data) || json.Unmarshal(data, out) != nil {
		return fmt.Errorf("%s: invalid or oversized response", h.label())
	}
	return nil
}

// The projection deliberately excludes files, metadata, plugins, environment
// variables, package lists and the provider's opaque page token.
type hostedResource struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Object     string `json:"object"`
	Type       string `json:"type"`
	Status     string `json:"status"`
	ArchivedAt string `json:"archived_at"`
	Config     struct {
		Type string `json:"type"`
	} `json:"config"`
}

func (h Hosted) summary(r hostedResource) (HostedEnvironment, error) {
	invalid := fmt.Errorf("%s: unexpected environment response", h.label())
	if !hostedID.MatchString(r.ID) || h.unsafeLabel(r.ID) {
		return HostedEnvironment{}, invalid
	}
	if h.Provider == "openai" {
		if r.Type != "openai_hosted" || r.Object != "agent.environment" {
			return HostedEnvironment{}, invalid
		}
		switch r.Status {
		case "pending", "ready", "connected", "disconnected", "suspended", "expired", "failed":
			return HostedEnvironment{ID: r.ID, Status: r.Status}, nil
		}
		return HostedEnvironment{}, invalid
	}
	if r.Type != "environment" || r.Config.Type != "cloud" || strings.TrimSpace(r.Name) == "" || utf8.RuneCountInString(r.Name) > 512 || h.unsafeLabel(r.Name) {
		return HostedEnvironment{}, invalid
	}
	// A Managed Agents environment is a configuration. Only a later
	// session can have a running container.
	state := "configured"
	if r.ArchivedAt != "" {
		state = "archived"
	}
	return HostedEnvironment{ID: r.ID, Name: r.Name, Status: state}, nil
}

// List gets only the provider's first page. Do not paginate automatically
// across the whole account or expose self-hosted environments as cloud ones.
func (h Hosted) List(ctx context.Context) (HostedList, error) {
	var page struct {
		Data     []hostedResource `json:"data"`
		HasMore  bool             `json:"has_more"`
		NextPage string           `json:"next_page"`
	}
	if err := h.request(ctx, "", "", nil, &page); err != nil {
		return HostedList{}, err
	}
	if page.Data == nil {
		return HostedList{}, fmt.Errorf("%s: missing environment list", h.label())
	}
	result := HostedList{Items: []HostedEnvironment{}, HasMore: page.HasMore || page.NextPage != ""}
	for _, item := range page.Data {
		if h.Provider == "anthropic" && item.Config.Type == "self_hosted" || h.Provider == "openai" && item.Type == "self_hosted" {
			continue
		}
		env, err := h.summary(item)
		if err != nil {
			return HostedList{}, err
		}
		result.Items = append(result.Items, env)
	}
	return result, nil
}

func (h Hosted) Get(ctx context.Context, id string) (HostedEnvironment, error) {
	if !hostedID.MatchString(id) || h.unsafeLabel(id) {
		return HostedEnvironment{}, errors.New("invalid environment ID")
	}
	var resource hostedResource
	if err := h.request(ctx, id, "", nil, &resource); err != nil {
		return HostedEnvironment{}, err
	}
	if resource.ID != id {
		return HostedEnvironment{}, fmt.Errorf("%s: environment identity mismatch", h.label())
	}
	return h.summary(resource)
}

func (h Hosted) Create(ctx context.Context, s HostedSpec, requestID string) (HostedEnvironment, error) {
	if err := h.Validate(s); err != nil {
		return HostedEnvironment{}, err
	}
	if h.Provider == "openai" && (!hostedID.MatchString(requestID) || h.unsafeLabel(requestID)) {
		return HostedEnvironment{}, errors.New("invalid hosted environment request ID")
	}
	var resource hostedResource
	if err := h.request(ctx, "", requestID, h.createBody(s), &resource); err != nil {
		return HostedEnvironment{}, err
	}
	return h.summary(resource)
}
