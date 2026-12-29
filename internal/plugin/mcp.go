package plugin

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	mcpProtocol     = "2025-11-25"
	maxWireBytes    = 2 << 20
	maxCatalogBytes = 4 << 20
	maxTools        = 512
	maxPages        = 16
	maxOutput       = 64 << 10
)

var (
	errMCPResponse = errors.New("invalid MCP server response")
	errMCPLimit    = errors.New("MCP response exceeds the size limit")
)

type Tool struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Schema      json.RawMessage `json:"schema"`
	ReadOnly    bool            `json:"readOnly"`
}

// One short-lived session per operation. Never share negotiated state between
// endpoints, credentials or employees. Never replay a call on session expiry.
type mcpSession struct {
	client              *http.Client
	endpoint, token     string
	protocol, sessionID string
	next                int
}

func List(ctx context.Context, endpoint, token string) ([]Tool, error) {
	client := HTTPClient()
	defer client.CloseIdleConnections()
	return (&mcpSession{client: client, endpoint: endpoint, token: token}).list(ctx)
}

func Call(ctx context.Context, endpoint, token, tool string, args json.RawMessage) (string, error) {
	client := HTTPClient()
	defer client.CloseIdleConnections()
	return (&mcpSession{client: client, endpoint: endpoint, token: token}).call(ctx, tool, args)
}

func (s *mcpSession) initialize(ctx context.Context) error {
	if err := ValidateURL(s.endpoint); err != nil {
		return err
	}
	if len(s.token) > 8192 || !visibleASCII(s.token) {
		return errors.New("invalid MCP credential")
	}
	data, err := s.post(ctx, "initialize", map[string]any{
		"protocolVersion": mcpProtocol,
		"capabilities":    struct{}{},
		"clientInfo":      map[string]string{"name": "AgentMux", "version": "1.0"},
	})
	if err != nil {
		return err
	}
	var response struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	if json.Unmarshal(data, &response) != nil {
		return errMCPResponse
	}
	switch response.ProtocolVersion {
	case mcpProtocol, "2025-06-18", "2025-03-26":
		s.protocol = response.ProtocolVersion
	default:
		return errors.New("unsupported MCP Streamable HTTP protocol version")
	}
	_, err = s.post(ctx, "notifications/initialized", nil)
	return err
}

func visibleASCII(s string) bool {
	for _, ch := range s {
		if ch < 0x21 || ch > 0x7e {
			return false
		}
	}
	return true
}

func (s *mcpSession) post(ctx context.Context, method string, params any) (json.RawMessage, error) {
	message := map[string]any{"jsonrpc": "2.0", "method": method}
	notification := method == "notifications/initialized"
	if !notification {
		s.next++
		message["id"], message["params"] = s.next, params
	}
	raw, err := json.Marshal(message)
	if err != nil {
		return nil, errors.New("invalid MCP request")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.endpoint, bytes.NewReader(raw))
	if err != nil {
		return nil, errEndpoint
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	if s.token != "" {
		req.Header.Set("Authorization", "Bearer "+s.token)
	}
	if strings.EqualFold(req.URL.Hostname(), "api.githubcopilot.com") {
		req.Header.Set("X-MCP-Readonly", "true")
	}
	if s.protocol != "" {
		req.Header.Set("MCP-Protocol-Version", s.protocol)
	}
	if s.sessionID != "" {
		req.Header.Set("Mcp-Session-Id", s.sessionID)
	}
	response, err := s.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errors.New("MCP HTTPS request failed, check the endpoint, certificate and connectivity")
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		// Do not expose remote status text, bodies, request URLs or headers.
		return nil, fmt.Errorf("MCP request failed (HTTP %d)", response.StatusCode)
	}
	if ids := response.Header.Values("Mcp-Session-Id"); len(ids) > 0 {
		if len(ids) != 1 || ids[0] == "" || len(ids[0]) > 1024 || !visibleASCII(ids[0]) ||
			(method != "initialize" && ids[0] != s.sessionID) {
			return nil, errMCPResponse
		}
		s.sessionID = ids[0]
	}
	if notification {
		// A notification is acknowledged without a JSON-RPC response.
		if response.StatusCode == http.StatusOK || response.StatusCode == http.StatusAccepted || response.StatusCode == http.StatusNoContent {
			return nil, nil
		}
		return nil, errMCPResponse
	}
	data, err := readMCPReply(response.Body, response.Header.Get("Content-Type"), s.next)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	return data, err
}

func decodeReply(raw []byte, id int) (json.RawMessage, error) {
	var envelope struct {
		JSONRPC string          `json:"jsonrpc"`
		ID      json.RawMessage `json:"id"`
		Method  string          `json:"method"`
		Result  json.RawMessage `json:"result"`
		Error   json.RawMessage `json:"error"`
	}
	if !utf8.Valid(raw) || json.Unmarshal(raw, &envelope) != nil || envelope.JSONRPC != "2.0" {
		return nil, errMCPResponse
	}
	if envelope.Method != "" && envelope.ID == nil && envelope.Result == nil && envelope.Error == nil {
		return nil, nil // notification on an SSE response stream
	}
	if envelope.Method != "" || string(envelope.ID) != strconv.Itoa(id) {
		return nil, errMCPResponse
	}
	if envelope.Error != nil {
		return nil, errors.New("MCP server rejected the request")
	}
	if len(envelope.Result) == 0 || envelope.Result[0] != '{' {
		return nil, errMCPResponse
	}
	return envelope.Result, nil
}

func readMCPReply(body io.Reader, contentType string, id int) (json.RawMessage, error) {
	mediaType, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return nil, errMCPResponse
	}
	r := &io.LimitedReader{R: body, N: maxWireBytes + 1}
	switch mediaType {
	case "application/json":
		raw, err := io.ReadAll(r)
		if err != nil {
			return nil, errMCPResponse
		}
		if r.N == 0 {
			return nil, errMCPLimit
		}
		result, err := decodeReply(raw, id)
		if result == nil && err == nil {
			return nil, errMCPResponse
		}
		return result, err
	case "text/event-stream":
		// Consume complete events, not the entire stream. Some services
		// keep the connection open after returning the requested result.
		scan := bufio.NewScanner(r)
		scan.Buffer(make([]byte, 4096), maxWireBytes+1)
		var event bytes.Buffer
		first := true
		for scan.Scan() {
			if r.N == 0 {
				return nil, errMCPLimit
			}
			line := scan.Text()
			if first {
				line = strings.TrimPrefix(line, "\ufeff")
				first = false
			}
			if line == "" {
				// An empty data field can prime resumable streams
				// (2025-11-25) before the first JSON-RPC message.
				if len(bytes.TrimSpace(event.Bytes())) == 0 {
					event.Reset()
					continue
				}
				result, err := decodeReply(event.Bytes(), id)
				if result != nil || err != nil {
					return result, err
				}
				event.Reset()
			} else if data, ok := strings.CutPrefix(line, "data:"); ok {
				event.WriteString(strings.TrimPrefix(data, " "))
				event.WriteByte('\n')
			}
		}
		if r.N == 0 {
			return nil, errMCPLimit
		}
	}
	return nil, errMCPResponse
}

func validToolName(name string) bool {
	if len(name) == 0 || len(name) > 128 {
		return false
	}
	for _, c := range name {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_' || c == '.') {
			return false
		}
	}
	return true
}

func (s *mcpSession) list(ctx context.Context) ([]Tool, error) {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	if err := s.initialize(ctx); err != nil {
		return nil, err
	}
	out := []Tool{}
	names, cursors := map[string]bool{}, map[string]bool{}
	params := map[string]string{}
	total := 0
	for range maxPages {
		raw, err := s.post(ctx, "tools/list", params)
		if err != nil {
			return nil, err
		}
		total += len(raw)
		if total > maxCatalogBytes {
			return nil, errMCPLimit
		}
		var page struct {
			Tools []struct {
				Name        string          `json:"name"`
				Description string          `json:"description"`
				InputSchema json.RawMessage `json:"inputSchema"`
				Annotations struct {
					ReadOnlyHint bool `json:"readOnlyHint"`
				} `json:"annotations"`
			} `json:"tools"`
			Cursor string `json:"nextCursor"`
		}
		if json.Unmarshal(raw, &page) != nil || page.Tools == nil {
			return nil, errMCPResponse
		}
		if len(out)+len(page.Tools) > maxTools || len(page.Cursor) > 2048 {
			return nil, errMCPLimit
		}
		for _, t := range page.Tools {
			if !validToolName(t.Name) || names[t.Name] || len(t.InputSchema) == 0 || t.InputSchema[0] != '{' {
				return nil, errMCPResponse
			}
			if len(t.InputSchema) > 256<<10 || len(t.Description) > 16<<10 {
				return nil, errMCPLimit
			}
			names[t.Name] = true
			out = append(out, Tool{Name: t.Name, Description: t.Description, Schema: t.InputSchema, ReadOnly: t.Annotations.ReadOnlyHint})
		}
		if page.Cursor == "" {
			return out, nil
		}
		if cursors[page.Cursor] {
			return nil, errors.New("MCP server repeated a tools cursor")
		}
		cursors[page.Cursor] = true
		params["cursor"] = page.Cursor
	}
	return nil, errMCPLimit
}

func (s *mcpSession) call(ctx context.Context, tool string, args json.RawMessage) (string, error) {
	if len(args) == 0 {
		args = json.RawMessage("{}")
	}
	if !validToolName(tool) || len(args) > maxOutput || !bytes.HasPrefix(bytes.TrimSpace(args), []byte("{")) || !utf8.Valid(args) || !json.Valid(args) {
		return "", errors.New("MCP requires a tool name and JSON object arguments up to 64 KiB")
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	if err := s.initialize(ctx); err != nil {
		return "", err
	}
	raw, err := s.post(ctx, "tools/call", map[string]any{"name": tool, "arguments": args})
	if err != nil {
		return "", err
	}
	var result struct {
		IsError bool `json:"isError"`
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Structured json.RawMessage `json:"structuredContent"`
	}
	if json.Unmarshal(raw, &result) != nil {
		return "", errMCPResponse
	}
	if result.IsError {
		return "", errors.New("MCP tool reported a failure")
	}
	var text strings.Builder
	for _, part := range result.Content {
		if part.Type != "text" || part.Text == "" {
			continue
		}
		if text.Len() > 0 {
			text.WriteByte('\n')
		}
		if text.Len()+len(part.Text) > maxOutput {
			return "", errMCPLimit
		}
		text.WriteString(part.Text)
	}
	// MCP servers often include the same result as text for compatibility.
	if text.Len() == 0 && len(result.Structured) > 0 && result.Structured[0] == '{' {
		if len(result.Structured) > maxOutput {
			return "", errMCPLimit
		}
		return string(result.Structured), nil
	}
	if text.Len() == 0 {
		return "", errors.New("MCP tool returned no supported text or structured result")
	}
	return text.String(), nil
}
