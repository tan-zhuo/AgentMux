package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const mockSecret = "secret-not-for-output"

type mockMCPTransport func(*http.Request) (*http.Response, error)

func (f mockMCPTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type mcpRequest struct {
	JSONRPC string
	Method  string
	ID      int
	Params  json.RawMessage
}

// Exercise HTTPS and real JSON-RPC framing locally. The test-only transport
// rewrites the destination before any resolution or network connection.
func mockMCP(t *testing.T, github bool, handler func(http.ResponseWriter, *http.Request, mcpRequest)) *mcpSession {
	t.Helper()
	header, token, endpoint, readonly := "", "", "https://tools.example.org/mcp/", ""
	if github {
		header, token, endpoint, readonly = "Bearer "+mockSecret, mockSecret, "https://api.githubcopilot.com/mcp/", "true"
	}
	var count atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var message mcpRequest
		if r.Method != "POST" || r.URL.Path != "/mcp/" || r.Header.Get("Content-Type") != "application/json" ||
			r.Header.Get("Accept") != "application/json, text/event-stream" || r.Header.Get("Authorization") != header ||
			r.Header.Get("X-MCP-Readonly") != readonly || json.NewDecoder(r.Body).Decode(&message) != nil || message.JSONRPC != "2.0" {
			t.Error("invalid MCP request or headers")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		step := int(count.Add(1))
		w.Header().Set("Content-Type", "application/json; charset=UTF-8")
		if step == 1 {
			var p struct {
				ProtocolVersion string
				Capabilities    map[string]any
				ClientInfo      struct{ Name, Version string }
			}
			if message.ID != 1 || message.Method != "initialize" || json.Unmarshal(message.Params, &p) != nil || p.ProtocolVersion != mcpProtocol ||
				p.ClientInfo.Name != "AgentMux" || p.ClientInfo.Version == "" || p.Capabilities == nil ||
				r.Header.Get("Mcp-Session-Id") != "" || r.Header.Get("MCP-Protocol-Version") != "" {
				t.Error("invalid initialize")
			}
			w.Header().Set("Mcp-Session-Id", "opaque-id.1")
			io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"mock","version":"1"}}}`)
			return
		}
		if r.Header.Get("Mcp-Session-Id") != "opaque-id.1" || r.Header.Get("MCP-Protocol-Version") != "2025-06-18" {
			t.Error("missing session id or negotiated version")
		}
		if step == 2 {
			if message.Method != "notifications/initialized" || message.ID != 0 {
				t.Error("missing initialized notification")
			}
			w.WriteHeader(http.StatusAccepted)
			return
		}
		if message.ID != step-1 {
			t.Error("incorrect JSON-RPC ID")
		}
		handler(w, r, message)
	}))
	t.Cleanup(server.Close)
	client := HTTPClient()
	client.Transport = mockMCPTransport(func(req *http.Request) (*http.Response, error) {
		local := req.Clone(req.Context())
		local.URL.Host = server.Listener.Addr().String()
		local.Host = ""
		return server.Client().Transport.RoundTrip(local)
	})
	return &mcpSession{client: client, endpoint: endpoint, token: token}
}

func TestMCPList(t *testing.T) {
	session := mockMCP(t, true, func(w http.ResponseWriter, r *http.Request, m mcpRequest) {
		if m.Method != "tools/list" {
			t.Error("wrong method")
		}
		switch string(m.Params) {
		case "{}":
			io.WriteString(w, `{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"repo.info","description":"Read repo","inputSchema":{"type":"object"},"annotations":{"readOnlyHint":true}}],"nextCursor":"next"}}`)
		case `{"cursor":"next"}`:
			w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
			fmt.Fprint(w, "\ufeffid: 0\r\ndata:\r\n\r\n: ping\r\n\r\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\r\n\r\n")
			fmt.Fprint(w, `event: message
id: 1
data: {"jsonrpc":"2.0","id":3,
data: "result":{"tools":[{"name":"submit","inputSchema":{"type":"object","properties":{}}}]}}

`)
			w.(http.Flusher).Flush()
			select {
			case <-r.Context().Done():
			case <-time.After(3 * time.Second):
				t.Error("client waited for EOF instead of complete SSE event")
			}
		default:
			t.Error("wrong pagination cursor")
		}
	})
	tools, err := session.list(t.Context())
	if err != nil || len(tools) != 2 {
		t.Fatal(tools, err)
	}
	encoded, _ := json.Marshal(tools)
	if string(encoded) != `[{"name":"repo.info","description":"Read repo","schema":{"type":"object"},"readOnly":true},{"name":"submit","description":"","schema":{"type":"object","properties":{}},"readOnly":false}]` {
		t.Errorf("unexpected catalog: %s", encoded)
	}
}

func TestMCPCall(t *testing.T) {
	for _, tc := range []struct{ result, args, want string }{
		{`{"content":[{"type":"text","text":"hi"},{"type":"image","data":"zzz"},{"type":"text","text":"two"}],"structuredContent":{"v":2}}`, `{"name":"A"}`, "hi\ntwo"},
		{`{"structuredContent":{"items":[5]}}`, "", `{"items":[5]}`},
	} {
		session := mockMCP(t, false, func(w http.ResponseWriter, _ *http.Request, m mcpRequest) {
			var p struct {
				Name      string
				Arguments json.RawMessage
			}
			args := tc.args
			if args == "" {
				args = "{}"
			}
			if m.Method != "tools/call" || json.Unmarshal(m.Params, &p) != nil || p.Name != "read_info-v2" || string(p.Arguments) != args {
				t.Error("wrong call arguments")
			}
			fmt.Fprintf(w, `{"jsonrpc":"2.0","id":2,"result":%s}`, tc.result)
		})
		got, err := session.call(t.Context(), "read_info-v2", json.RawMessage(tc.args))
		if err != nil || got != tc.want {
			t.Errorf("got %q, %v", got, err)
		}
	}
}

func TestMCPCallErrorsArePrivate(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		status     int
	}{
		{"http", mockSecret, 401},
		{"redirect", mockSecret, 307},
		{"rpc", `{"jsonrpc":"2.0","id":2,"error":{"code":-32000,"message":"` + mockSecret + `"}}`, 200},
		{"tool", `{"jsonrpc":"2.0","id":2,"result":{"isError":true,"content":[{"type":"text","text":"` + mockSecret + `"}]}}`, 200},
		{"wrong id", `{"jsonrpc":"2.0","id":12,"result":{"structuredContent":{}}}`, 200},
		{"changed session", `{"jsonrpc":"2.0","id":2,"result":{"structuredContent":{}}}`, 200},
		{"invalid content", `{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"image","data":"` + mockSecret + `"}]}}`, 200},
		{"oversized", `{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"` + strings.Repeat("x", maxOutput+1) + `"}]}}`, 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			s := mockMCP(t, true, func(w http.ResponseWriter, _ *http.Request, _ mcpRequest) {
				calls.Add(1)
				if tc.name == "changed session" {
					w.Header().Set("Mcp-Session-Id", mockSecret)
				}
				if tc.status == 307 {
					w.Header().Set("Location", "https://api.githubcopilot.com/"+mockSecret)
				}
				w.WriteHeader(tc.status)
				io.WriteString(w, tc.body)
			})
			got, err := s.call(t.Context(), "read", nil)
			if got != "" || err == nil || strings.Contains(err.Error(), mockSecret) || calls.Load() != 1 {
				t.Errorf("invalid failure handling: calls=%d, err=%v", calls.Load(), err)
			}
		})
	}
}

func TestMCPListLimits(t *testing.T) {
	for _, tc := range []struct {
		name  string
		pages int
		body  string
	}{
		{"cursor loop", 2, `{"tools":[],"nextCursor":"same"}`},
		{"too many pages", maxPages, `{"tools":[],"nextCursor":"$id"}`},
		{"duplicate names", 1, `{"tools":[{"name":"read","inputSchema":{}},{"name":"read","inputSchema":{}}]}`},
		{"invalid schema", 1, `{"tools":[{"name":"read","inputSchema":[]}]}`},
		{"too many tools", 1, `{"tools":[` + strings.Repeat("{},", maxTools) + `{}]}`},
		{"large catalog", 3, `{"tools":[],"nextCursor":"$id","padding":"` + strings.Repeat("x", maxCatalogBytes/3+1) + `"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			s := mockMCP(t, false, func(w http.ResponseWriter, _ *http.Request, m mcpRequest) {
				calls.Add(1)
				fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%d,"result":%s}`, m.ID, strings.Replace(tc.body, "$id", fmt.Sprint(m.ID), 1))
			})
			if items, err := s.list(t.Context()); err == nil || items != nil || int(calls.Load()) != tc.pages {
				t.Error("expected bounded failure without partial catalog", err, calls.Load())
			}
		})
	}
}

func TestMCPValidationAndDeadline(t *testing.T) {
	s := &mcpSession{endpoint: "https://api.example.org", client: &http.Client{Transport: mockMCPTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("invalid input reached transport")
		return nil, nil
	})}}
	for _, tc := range []struct{ name, args string }{
		{"read", "[]"}, {"../read", "{}"}, {"read", "{"}, {"read", "null"}, {"read", `{"x":"` + strings.Repeat("x", maxOutput) + `"}`},
	} {
		if _, err := s.call(t.Context(), tc.name, json.RawMessage(tc.args)); err == nil {
			t.Error("bad tool or args accepted")
		}
	}
	s.token = "token\r\nInjected: bad"
	if _, err := s.list(t.Context()); err == nil {
		t.Error("invalid credential accepted")
	}
	for _, kind := range []string{"application/json", "text/event-stream"} {
		if _, err := readMCPReply(strings.NewReader(strings.Repeat("x", maxWireBytes+1)), kind, 1); !errors.Is(err, errMCPLimit) {
			t.Error(kind, err)
		}
	}
	s.token = ""
	s.client.Transport = mockMCPTransport(func(req *http.Request) (*http.Response, error) {
		if deadline, ok := req.Context().Deadline(); !ok || time.Until(deadline) > time.Second {
			t.Fatal("deadline lost")
		}
		<-req.Context().Done()
		return nil, req.Context().Err()
	})
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if _, err := s.list(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
}

func TestMCPStatelessNegotiation(t *testing.T) {
	for _, version := range []string{mcpProtocol, "2025-03-26", "2024-11-05"} {
		t.Run(version, func(t *testing.T) {
			step := 0
			s := &mcpSession{endpoint: "https://api.example.org", client: HTTPClient()}
			s.client.Transport = mockMCPTransport(func(r *http.Request) (*http.Response, error) {
				defer r.Body.Close()
				step++
				if r.Header.Get("Mcp-Session-Id") != "" || step > 1 && r.Header.Get("MCP-Protocol-Version") != version {
					t.Error("invalid stateless request headers")
				}
				status, body := http.StatusOK, ""
				switch step {
				case 1:
					body = fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"%s","capabilities":{"tools":{}}}}`, version)
				case 2:
					status = http.StatusAccepted
				case 3:
					body = `{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}`
				default:
					t.Fatal("unexpected request")
				}
				return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
			})
			tools, err := s.list(t.Context())
			if version == "2024-11-05" {
				if err == nil || step != 1 {
					t.Error("unsupported transport was accepted")
				}
			} else if err != nil || tools == nil || len(tools) != 0 || step != 3 {
				t.Error("invalid stateless negotiation", step, err)
			}
		})
	}
}
