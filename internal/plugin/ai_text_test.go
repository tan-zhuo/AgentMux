package plugin

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestAssistantTextOnly(t *testing.T) {
	for _, provider := range []struct {
		base, path, result string
	}{
		{"https://api.openai.com/v1", "/chat/completions", `{"choices":[{"message":{"content":"ready"},"finish_reason":"stop"}]}`},
		{"https://api.anthropic.com/v1", "/messages", `{"content":[{"type":"thinking","text":"private"},{"type":"text","text":"ready"}],"stop_reason":"end_turn"}`},
		{"https://api.deepseek.com", "/chat/completions", `{"choices":[{"message":{"content":"ready"},"finish_reason":"stop"}]}`},
		{"https://generativelanguage.googleapis.com/v1beta/openai", "/chat/completions", `{"choices":[{"message":{"content":"ready"},"finish_reason":"stop"}]}`},
	} {
		t.Run(provider.base, func(t *testing.T) {
			a := AI{Base: provider.base, Model: "text-model", Token: "private-api-token"}
			calls := 0
			a.client = &http.Client{Transport: modelTransport(func(req *http.Request) (*http.Response, error) {
				calls++
				if req.Method != "POST" || req.URL.String() != provider.base+provider.path {
					t.Fatal("unexpected API destination")
				}
				data, err := io.ReadAll(req.Body)
				if err != nil || strings.Contains(string(data), a.Token) {
					t.Fatal("malformed message")
				}
				var fields map[string]json.RawMessage
				if json.Unmarshal(data, &fields) != nil || fields["tools"] != nil || fields["environment_id"] != nil || string(fields["model"]) != `"text-model"` {
					t.Fatal("expected a single text request")
				}
				cap := "max_tokens"
				if strings.HasPrefix(provider.base, "https://api.openai.com/") {
					cap = "max_completion_tokens"
				}
				var limit int
				if json.Unmarshal(fields[cap], &limit) != nil || limit < 1 || limit > 8192 {
					t.Fatal("missing output limit")
				}
				var messages []struct{ Role, Content string }
				if err := json.Unmarshal(fields["messages"], &messages); err != nil {
					t.Fatal(err)
				}
				if a.anthropic() {
					if string(fields["system"]) != `"assistant instructions"` || req.Header.Get("x-api-key") != a.Token {
						t.Fatal("missing Anthropic setup")
					}
				} else {
					if len(messages) != 2 || messages[0].Role != "system" || messages[0].Content != "assistant instructions" || req.Header.Get("Authorization") != "Bearer "+a.Token {
						t.Fatal("missing chat setup")
					}
					messages = messages[1:]
				}
				if len(messages) != 1 || messages[0].Role != "user" || messages[0].Content != "user request" {
					t.Fatal("request and instructions must stay separate")
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(provider.result))}, nil
			})}
			if reply, err := a.Text(t.Context(), "assistant instructions", "user request"); err != nil || reply != "ready" || calls != 1 {
				t.Fatal(reply, err, calls)
			}
		})
	}
}

func TestAssistantRejectsPartialOrToolResponses(t *testing.T) {
	for _, tc := range []struct{ base, raw string }{
		{"https://api.anthropic.com/v1", `{"content":[{"type":"text","text":"not complete"},{"type":"tool_use"}]}`},
		{"https://api.anthropic.com/v1", `{"content":[{"type":"text","text":"not complete"}],"stop_reason":"tool_use"}`},
		{"https://api.anthropic.com/v1", `{"content":[{"type":"text","text":"not complete"}],"stop_reason":"max_tokens"}`},
		{"https://api.openai.com/v1", `{"choices":[{"message":{"content":"not complete"},"finish_reason":"length"}]}`},
		{"https://api.openai.com/v1", `{"choices":[{"message":{"role":"user","content":"not from assistant"}}]}`},
		{"https://api.openai.com/v1", `{"choices":[{"message":{"content":"x"}},{"message":{"content":"y"}}]}`},
		{"https://api.openai.com/v1", `{"choices":[{"message":{"content":"x","refusal":"not available"}}]}`},
		{"https://api.openai.com/v1", `{"choices":[{"message":{"content":"x` + "\xff" + `"}}]}`},
		{"https://api.anthropic.com/v1", `{"role":"user","content":[{"type":"text","text":"wrong role"}]}`},
		{"https://api.openai.com/v1", `{"choices":[{"message":{"content":"not complete","tool_calls":[{}]}}]}`},
		{"https://api.openai.com/v1", `{"choices":[{"message":{"content":"not complete","function_call":{}}}]}`},
	} {
		a := AI{Base: tc.base, client: &http.Client{Transport: modelTransport(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(tc.raw))}, nil
		})}}
		if got, err := a.Text(t.Context(), "assistant", "user"); err == nil || got != "" {
			t.Fatal("accepted partial result")
		}
	}
}

func TestAssistantValidatesDestinationBeforeSending(t *testing.T) {
	a := AI{Model: "test", Token: "secret", client: &http.Client{Transport: modelTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("unexpected request")
		return nil, nil
	})}}
	for _, base := range []string{"https://mcp.example.org/v1", "http://api.openai.com/v1", "https://api.openai.com/v1?destination=other"} {
		a.Base = base
		if _, err := a.Text(t.Context(), "system", "body"); err == nil {
			t.Fatal("accepted non-official host")
		}
	}
	a.Base = "https://api.openai.com/v1"
	if _, err := a.Text(t.Context(), "system", strings.Repeat("a", 65537)); err == nil {
		t.Fatal("large prompt")
	}
}
