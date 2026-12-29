package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

const testHostedKey = "private-service-key"
const testHostedID = "env_01-ID"

func hostedFixture(provider string, f func(*http.Request) (int, string)) Hosted {
	return Hosted{Provider: provider, Key: testHostedKey, client: &http.Client{Transport: modelTransport(func(r *http.Request) (*http.Response, error) {
		code, body := f(r)
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}}
}

func TestHostedProviderAPIs(t *testing.T) {
	for _, tcase := range []struct {
		provider, base, reply, extra, expectedName, status, paging string
		bodies                                                     [2]string
	}{
		{
			"openai", "https://api.openai.com/v1/agents/environments",
			`{"id":"env_01-ID","type":"openai_hosted","object":"agent.environment","status":"pending","name":"untrusted","plugins":[{"id":"private-plugin"}]}`,
			`{"type":"self_hosted"}`, "", "pending", `"has_more":true`,
			[2]string{
				`{"environment":{"type":"openai_hosted","network":{"access":"disabled"},"desktop":{"enabled":false}}}`,
				`{"environment":{"type":"openai_hosted","network":{"access":"disabled"},"desktop":{"enabled":false},"packages":{"python":["pytest==8.2.1"],"npm":["@types/node@22.2.0"],"system":["git","libc6=2.38-1"]}}}`,
			},
		},
		{
			"anthropic", "https://api.anthropic.com/v1/environments",
			`{"id":"env_01-ID","name":"研发","type":"environment","config":{"type":"cloud"},"archived_at":null,"metadata":{"private":"private-service-key"}}`,
			`{"config":{"type":"self_hosted"}}`, "研发", "configured", `"next_page":"private-token"`,
			[2]string{
				`{"name":"研发","config":{"type":"cloud","networking":{"type":"limited","allowed_hosts":[],"allow_package_managers":false,"allow_mcp_servers":false}}}`,
				`{"name":"研发","config":{"type":"cloud","networking":{"type":"limited","allowed_hosts":[],"allow_package_managers":true,"allow_mcp_servers":false},"packages":{"type":"packages","pip":["pytest==8.2.1"],"npm":["@types/node@22.2.0"],"apt":["git","libc6=2.38-1"]}}}`,
			},
		},
	} {
		t.Run(tcase.provider, func(t *testing.T) {
			calls := 0
			h := hostedFixture(tcase.provider, func(r *http.Request) (int, string) {
				calls++
				headers := r.Header
				if tcase.provider == "openai" {
					if headers.Get("OpenAI-Beta") != "agents=v1" || headers.Get("Authorization") != "Bearer "+testHostedKey || headers.Get("x-api-key") != "" {
						t.Fatal("OpenAI authorization")
					}
				} else if headers.Get("anthropic-version") != "2026-10-21" || headers.Get("anthropic-beta") != "managed-agents-2026-04-01" || headers.Get("x-api-key") != testHostedKey || headers.Get("Authorization") != "" {
					t.Fatal("Anthropic authorization")
				}
				wantID := ""
				if r.Method == "POST" && tcase.provider == "openai" {
					wantID = "new-env-1"
				}
				if headers.Get("Idempotency-Key") != wantID {
					t.Fatal("incorrect or unexpected idempotency header")
				}
				switch calls {
				case 1, 2:
					if r.Method != "POST" || r.URL.String() != tcase.base || headers.Get("Content-Type") != "application/json" {
						t.Fatal("wrong create route")
					}
					var got, want any
					if json.NewDecoder(r.Body).Decode(&got) != nil || json.Unmarshal([]byte(tcase.bodies[calls-1]), &want) != nil || !reflect.DeepEqual(want, got) {
						t.Fatalf("unexpected environment payload: %+v", got)
					}
					return http.StatusCreated, tcase.reply
				case 3:
					if r.Method != "GET" || r.Body != nil || r.URL.String() != tcase.base+"/"+testHostedID {
						t.Fatal("wrong get route")
					}
					return http.StatusOK, tcase.reply
				case 4:
					if r.Method != "GET" || r.Body != nil || r.URL.String() != tcase.base {
						t.Fatal("wrong list route")
					}
					return http.StatusOK, `{"data":[` + tcase.reply + "," + tcase.extra + "]," + tcase.paging + "}"
				default:
					t.Fatal("unexpected retry or paging")
					return 0, ""
				}
			})
			want := HostedEnvironment{ID: testHostedID, Name: tcase.expectedName, Status: tcase.status}
			for _, spec := range []HostedSpec{{Name: "研发"}, {Name: "研发", Python: []string{"pytest==8.2.1"}, NPM: []string{"@types/node@22.2.0"}, System: []string{"git", "libc6=2.38-1"}}} {
				if item, err := h.Create(t.Context(), spec, "new-env-1"); err != nil || item != want {
					t.Fatal(item, err)
				}
			}
			if item, err := h.Get(t.Context(), testHostedID); err != nil || item != want {
				t.Fatal(item, err)
			}
			page, err := h.List(t.Context())
			if err != nil || !page.HasMore || len(page.Items) != 1 || page.Items[0] != want || calls != 4 {
				t.Fatal(page, err)
			}
			body, _ := json.Marshal([]any{page, h})
			if strings.Contains(string(body), "private") {
				t.Fatalf("leaked private field: %s", body)
			}
		})
	}
}

func TestHostedLocalValidation(t *testing.T) {
	h := hostedFixture("openai", func(*http.Request) (int, string) { t.Fatal("invalid settings reached API"); return 0, "" })
	for _, spec := range []HostedSpec{
		{}, {Name: " 研发"}, {Name: "a\u202e"}, {Name: strings.Repeat("名", 81)}, {Name: testHostedKey},
		{Name: "A", Python: []string{"-r"}}, {Name: "A", Python: []string{"https://example.org/abc"}}, {Name: "A", Python: []string{"a\nimport os"}}, {Name: "A", Python: []string{"foo_Bar", "Foo.bar==1.0"}},
		{Name: "A", NPM: []string{"foo;env"}}, {Name: "A", NPM: []string{"git+https://example.org/a"}}, {Name: "A", NPM: []string{"owner/repo"}}, {Name: "A", NPM: []string{"@org/pkg@latest"}},
		{Name: "A", System: []string{"-oOption"}}, {Name: "A", System: []string{"foo bar"}}, {Name: "A", System: []string{strings.Repeat("x", 129)}}, {Name: "A", System: make([]string, 33)},
	} {
		if h.Validate(spec) == nil {
			t.Fatalf("bad settings %+v", spec)
		}
		if _, err := h.Create(t.Context(), spec, "r"); err == nil {
			t.Fatal("invalid create")
		}
	}
	for _, id := range []string{"", "..", "../other", "%2e", "env_1/test", "env_1?query", "new\r\nOther:secret", testHostedKey} {
		if _, err := h.Get(t.Context(), id); err == nil {
			t.Fatal("accepted unsafe ID")
		}
		if _, err := h.Create(t.Context(), HostedSpec{Name: "test"}, id); err == nil {
			t.Fatal("accepted unsafe request ID")
		}
	}
	h.Key = ""
	if err := h.Validate(HostedSpec{Name: "qa", Python: []string{"PyYAML"}, NPM: []string{"eslint"}, System: []string{"g++"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.List(t.Context()); err == nil {
		t.Fatal("accepted no key")
	}
	h.Key = "key\r\nInjected: yes"
	if _, err := h.List(t.Context()); err == nil {
		t.Fatal("accepted invalid key")
	}
	h.Provider, h.Key = "other", testHostedKey
	if _, err := h.List(t.Context()); err == nil {
		t.Fatal("unknown provider")
	}
}

func TestHostedProjectionAndErrors(t *testing.T) {
	for _, tc := range []struct {
		code int
		body string
	}{
		{200, `{"metadata":{"text":"secret"}}`},
		{200, `{"id":"other","type":"environment","name":"QA","config":{"type":"cloud"}}`},
		{200, `{"id":"env_01-ID","type":"environment","name":"private-service-key","config":{"type":"cloud"}}`},
		{200, `{"id":"env_01-ID","type":"environment","name":"QA","config":{"type":"self_hosted"}}`},
		{200, strings.Repeat(" ", 2<<20) + `{}`},
		{200, `{"error":"secret"`},
		{401, "private-service-key"}, {403, "secret"}, {429, "secret"}, {502, "secret"},
	} {
		h := hostedFixture("anthropic", func(*http.Request) (int, string) { return tc.code, tc.body })
		if env, err := h.Get(t.Context(), testHostedID); err == nil || env.ID != "" || strings.Contains(err.Error(), "secret") || strings.Contains(err.Error(), testHostedKey) {
			t.Fatal("unsafe response", env, err)
		}
	}
	h := hostedFixture("anthropic", func(*http.Request) (int, string) {
		return 200, `{"data":[{"id":"a","name":"QA","type":"environment","config":{"type":"cloud"},"archived_at":"2026-10-20T01:14:01Z"}],"next_page":null}`
	})
	if page, err := h.List(t.Context()); err != nil || page.HasMore || len(page.Items) != 1 || page.Items[0].Status != "archived" {
		t.Fatal(page, err)
	}
	h = hostedFixture("openai", func(*http.Request) (int, string) { return 200, `{"data":[],"has_more":false}` })
	if page, err := h.List(t.Context()); err != nil || page.HasMore || page.Items == nil || len(page.Items) != 0 {
		t.Fatal(page, err)
	}
	h = hostedFixture("openai", func(*http.Request) (int, string) { return 200, `{"error":"secret"}` })
	if _, err := h.List(t.Context()); err == nil {
		t.Fatal("missing list accepted")
	}
	calls := 0
	h.client.Transport = modelTransport(func(*http.Request) (*http.Response, error) {
		calls++
		return nil, errors.New("transport printed " + testHostedKey)
	})
	if _, err := h.Create(t.Context(), HostedSpec{Name: "qa"}, "request-1"); err == nil || strings.Contains(err.Error(), testHostedKey) || calls != 1 {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := h.List(ctx); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
