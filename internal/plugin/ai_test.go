package plugin

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

type modelTransport func(*http.Request) (*http.Response, error)

func (f modelTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestAIProviderProtocols(t *testing.T) {
	for _, base := range []string{"https://api.openai.com/v1", "https://api.anthropic.com/v1", "https://api.deepseek.com", "https://generativelanguage.googleapis.com/v1beta/openai"} {
		t.Run(base, func(t *testing.T) {
			provider := AI{Base: base, Model: "team-model", Token: "example-key"}
			calls := 0
			provider.client = &http.Client{Transport: modelTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if provider.anthropic() {
					if r.Header.Get("x-api-key") != provider.Token || r.Header.Get("anthropic-version") != "2023-06-01" || r.Header.Get("Authorization") != "" {
						t.Fatal("wrong Anthropic headers")
					}
				} else if r.Header.Get("Authorization") != "Bearer "+provider.Token || r.Header.Get("x-api-key") != "" {
					t.Fatal("wrong bearer headers")
				}
				result := `{"data":[{"id":"team-model"}]}`
				if r.Method == "GET" {
					if r.URL.String() != base+"/models" || r.Body != nil {
						t.Fatal("probe sent content")
					}
				} else {
					var body map[string]any
					data, _ := io.ReadAll(r.Body)
					if json.Unmarshal(data, &body) != nil || body["model"] != provider.Model || body["stream"] != false || strings.Contains(string(data), provider.Token) || !strings.Contains(string(data), "sample text") || !strings.Contains(string(data), "Japanese") {
						t.Fatalf("unexpected model input %s", data)
					}
					if provider.anthropic() {
						if r.URL.String() != base+"/messages" || body["system"] == nil || body["max_tokens"] == nil {
							t.Fatal("wrong Messages request")
						}
						result = `{"content":[{"type":"thinking","text":"hidden"},{"type":"text","text":"done"}]}`
					} else {
						if r.URL.String() != base+"/chat/completions" || body["system"] != nil {
							t.Fatal("wrong completion request")
						}
						result = `{"choices":[{"message":{"content":"done"}}]}`
					}
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(result))}, nil
			})}
			if tools, err := provider.Probe(t.Context()); err != nil || len(tools) != 3 {
				t.Fatal(tools, err)
			}
			if out, err := provider.Run(t.Context(), "translate", json.RawMessage(`{"text":"sample text","language":"Japanese"}`)); err != nil || out != "done" {
				t.Fatal(out, err)
			}
			for _, bad := range []string{`{"text":"hi"}`, `{"text":"hi","language":"abc","tools":[]}`, `{"language":"abc"}`, `null`} {
				if _, err := provider.Run(t.Context(), "translate", []byte(bad)); err == nil {
					t.Fatal("invalid input accepted")
				}
			}
			if calls != 2 {
				t.Fatal(calls)
			}
		})
	}
}
func TestAIProviderErrors(t *testing.T) {
	for _, code := range []int{200, 401, 429, 503} {
		a := AI{Base: "https://api.openai.com/v1", client: &http.Client{Transport: modelTransport(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(fmt.Sprintf(`{"error":"secret body %d"}`, code)))}, nil
		})}}
		if _, err := a.Run(t.Context(), "review", []byte(`{"text":"abc"}`)); err == nil || strings.Contains(err.Error(), "secret body") {
			t.Fatal(err)
		}
	}
}
