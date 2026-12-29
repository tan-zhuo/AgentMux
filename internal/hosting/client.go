package hosting

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"agentmux/internal/plugin"
)

type providerHTTPError struct {
	provider string
	status   int
}

func (e providerHTTPError) Error() string {
	return fmt.Sprintf("%s HTTP %d, check hosting project, token scope and rate limits", e.provider, e.status)
}

// The HTTP client never follows redirects, uses untrusted links or retries
// a deployment after a lost response. HTTP and GraphQL bodies may contain
// secrets, so neither is included in errors.
func (c Client) send(ctx context.Context, path string, body, result any) error {
	var root string
	switch c.Target.Provider {
	case "vercel":
		root = "https://api.vercel.com"
		if c.Target.Team != "" {
			sep := "?"
			if strings.Contains(path, "?") {
				sep = "&"
			}
			path += sep + "teamId=" + c.Target.Team
		}
	case "render":
		root = "https://api.render.com/v1"
	case "railway":
		root = "https://backboard.railway.com"
	default:
		return errTarget
	}
	var data io.Reader
	method := http.MethodGet
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return errTarget
		}
		method, data = http.MethodPost, bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, root+path, data)
	if err != nil {
		return errTarget
	}
	req.Header.Set("Authorization", "Bearer "+c.Token)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("hosting service connection failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return providerHTTPError{c.Target.Provider, resp.StatusCode}
	}
	const limit = 2 << 20
	raw, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(raw) > limit || !utf8.Valid(raw) || json.Unmarshal(raw, result) != nil {
		return errResponse
	}
	return nil
}

func (c Client) connect() (Client, error) {
	if err := c.Target.Validate(); err != nil {
		return Client{}, err
	}
	return c.secureClient()
}

func (c Client) secureClient() (Client, error) {
	if c.Token == "" || len(c.Token) > 4096 || strings.IndexFunc(c.Token, func(r rune) bool { return r < '!' || r > '~' }) >= 0 {
		return Client{}, errors.New("invalid hosting access token")
	}
	if c.client == nil {
		c.client = plugin.HostingClient()
	}
	hc := *c.client
	hc.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	hc.Timeout = 15 * time.Second
	c.client = &hc
	return c, nil
}
