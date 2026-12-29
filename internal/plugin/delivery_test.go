package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
)

// Wire fixtures mirror openai/openai-python@0804861b (beta/agents/sessions)
// and anthropics/anthropic-sdk-python@d95e7cfb (beta/sessions). No real
// account, external request, environment creation or repository is involved.
const (
	deliveryTask      = "私有任务"
	deliverySessionID = "ses_1"
	openAIModel       = "gpt-5.4"
	claudeAgent       = "agent_01"
	openAIEnv         = `{"id":"env_01-ID","object":"agent.environment","type":"openai_hosted","status":"ready"}`
	claudeEnv         = `{"id":"env_01-ID","name":"isolated","type":"environment","config":{"type":"cloud"}}`
	openAICreate      = `{"agent":{"model":"gpt-5.4","tools":null,"multi_agent":{"enabled":false}},"environment":{"type":"openai_hosted","environment_id":"env_01-ID"},"stream":false}`
	claudeCreate      = `{"agent":{"id":"agent_01","type":"agent_with_overrides","mcp_servers":[],"tools":[],"skills":[]},"environment_id":"env_01-ID"}`
	openAISession     = `{"id":"ses_1","object":"agent.session","status":"idle","agent":{"id":"agent_01","model":"gpt-5.4","tools":[],"multi_agent":{"enabled":false}},"environment":{"id":"env_01-ID","type":"openai_hosted","network":{"access":"disabled"},"desktop":{"enabled":false},"files":[],"plugins":[],"skills":[],"capability_directories":[]},"vault_ids":[],"required_actions":[]}`
	claudeSession     = `{"id":"ses_1","type":"session","status":"idle","agent":{"id":"agent_01","type":"agent","model":{"id":"claude"},"tools":[],"skills":[],"mcp_servers":[],"multiagent":null},"environment_id":"env_01-ID","vault_ids":[],"resources":[]}`
	openAISend        = `{"events":[{"type":"agent.session.input.message","input":[{"role":"user","type":"message","content":[{"type":"input_text","text":"私有任务"}]}]}]}`
	claudeSend        = `{"events":[{"type":"user.message","content":[{"type":"text","text":"私有任务"}]}]}`
	openAITurn        = `{"data":[{"object":"agent.session.turn","session_id":"ses_1","agent_id":"agent_01","id":"turn_01","status":"completed"}],"has_more":false}`
	openAIItems       = `{"data":[
		{"type":"message","turn_id":"turn_01","status":"completed","role":"assistant","phase":"final_answer","content":[{"type":"output_text","text":"交"},{"type":"output_text","text":"付"}]},
		{"type":"message","turn_id":"turn_01","status":"completed","role":"assistant","phase":"commentary","content":[{"type":"output_text","text":"not final"}]},
		{"type":"reasoning","turn_id":"turn_01","summary":[{"text":"private-service-key"}]},
		{"type":"message","turn_id":"turn_01","status":"completed","role":"user","content":[{"type":"input_text","text":"私有任务"}]}
	],"has_more":false}`
	claudeAck    = `{"data":[{"type":"user.message","id":"evt_1"}]}`
	claudeEvents = `{"data":[
		{"type":"session.status_idle"},
		{"type":"user.message","id":"evt_1","content":[{"type":"text","text":"私有任务"}]},
		{"type":"session.status_running"},{"type":"agent.thinking"},
		{"type":"agent.message","content":[{"type":"text","text":"private-service-key"}]},
		{"type":"agent.message","content":[{"type":"text","text":"交付"}]},
		{"type":"session.status_idle","stop_reason":{"type":"end_turn"}},
		{"type":"session.usage"}
	],"next_page":null}`
)

type deliveryStep struct {
	route, request, response string
	status                   int
}

func deliverySteps(provider string) []deliveryStep {
	if provider == "openai" {
		return []deliveryStep{
			{"GET /environments/" + testHostedID, "", openAIEnv, 200},
			{"POST /sessions", openAICreate, openAISession, 201},
			{"POST /sessions/ses_1/events", openAISend, "", 202},
			{"GET /sessions/ses_1/turns", "", openAITurn, 200},
			{"GET /sessions/ses_1/items", "", openAIItems, 200},
		}
	}
	return []deliveryStep{
		{"GET /environments/" + testHostedID, "", claudeEnv, 200},
		{"POST /sessions", claudeCreate, claudeSession, 201},
		{"POST /sessions/ses_1/events", claudeSend, claudeAck, 200},
		{"GET /sessions/ses_1/events", "", claudeEvents, 200},
	}
}

func mockDelivery(t *testing.T, provider string, steps []deliveryStep, callbackErr error, hook func(int)) (Hosted, func(string) error) {
	t.Helper()
	calls, recorded := 0, 0
	record := func(id string) error {
		recorded++
		if calls != 2 || recorded != 1 || id != deliverySessionID {
			t.Fatal("session not recorded immediately and exactly once")
		}
		return callbackErr
	}
	t.Cleanup(func() {
		if calls != len(steps) {
			t.Errorf("got %d requests, want %d", calls, len(steps))
		}
	})
	h := hostedFixture(provider, func(r *http.Request) (int, string) {
		if calls >= len(steps) || (calls >= 2 && recorded != 1) {
			t.Fatal("unexpected retry or unrecorded dispatch")
		}
		step := steps[calls]
		calls++
		base := "https://api.openai.com/v1/agents"
		if provider == "anthropic" {
			base = "https://api.anthropic.com/v1"
			if r.Header.Get("anthropic-version") != "2026-10-21" || r.Header.Get("anthropic-beta") != "managed-agents-2026-04-01" ||
				r.Header.Get("x-api-key") != testHostedKey || r.Header.Get("Authorization") != "" {
				t.Fatal("invalid Claude headers")
			}
		} else if r.Header.Get("OpenAI-Beta") != "agents=v1" || r.Header.Get("Authorization") != "Bearer "+testHostedKey || r.Header.Get("x-api-key") != "" {
			t.Fatal("invalid OpenAI headers")
		}
		method, path, _ := strings.Cut(step.route, " ")
		if r.Method != method || r.URL.String() != base+path {
			t.Fatalf("unexpected route %s %s", r.Method, r.URL)
		}
		if step.request == "" {
			if r.Body != nil {
				t.Fatal("unexpected GET body")
			}
		} else {
			if r.Header.Get("Content-Type") != "application/json" {
				t.Fatal("missing JSON content type")
			}
			data, _ := io.ReadAll(r.Body)
			var want, got any
			if json.Unmarshal([]byte(step.request), &want) != nil || json.Unmarshal(data, &got) != nil || !reflect.DeepEqual(got, want) {
				t.Fatalf("wrong body on %s", step.route)
			}
		}
		if hook != nil {
			hook(calls)
		}
		return step.status, step.response
	})
	return h, record
}

func deliveryModelFor(provider string) string {
	if provider == "openai" {
		return openAIModel
	}
	return claudeAgent
}

func TestDeliverySessions(t *testing.T) {
	for _, provider := range []string{"openai", "anthropic"} {
		t.Run(provider, func(t *testing.T) {
			h, record := mockDelivery(t, provider, deliverySteps(provider), nil, nil)
			got, err := h.Deliver(t.Context(), testHostedID, deliveryModelFor(provider), deliveryTask, record)
			if err != nil || got != "交付" {
				t.Fatalf("got %q, %v", got, err)
			}
		})
	}
}

func TestDeliveryRejectsUnsafeResponses(t *testing.T) {
	for _, tc := range []struct {
		provider         string
		at               int
		old, replacement string
	}{
		{"openai", 1, "ready", "expired"},
		{"openai", 1, "openai_hosted", "self_hosted"},
		{"anthropic", 1, "cloud", "self_hosted"},
		{"openai", 2, "ses_1", "../other"},
		{"anthropic", 2, "ses_1", testHostedKey},
		{"openai", 2, testHostedID, "another_environment"},
		{"openai", 2, openAIModel, "other-model"},
		{"openai", 2, "disabled", "enabled"},
		{"openai", 2, `"plugins":[]`, `"plugins":[{}]`},
		{"openai", 2, `"enabled":false`, `"enabled":true`},
		{"anthropic", 2, `"tools":[]`, `"tools":[{"name":"bash"}]`},
		{"anthropic", 2, `"multiagent":null`, `"multiagent":{}`},
		{"anthropic", 2, `"resources":[]`, `"resources":[{}]`},
		{"anthropic", 2, claudeAgent, "agent_other"},
		{"anthropic", 3, "user.message", "user.interrupt"},
		{"openai", 4, "completed", "failed"},
		{"openai", 4, "completed", "waiting"},
		{"openai", 4, "ses_1", "ses_other"},
		{"openai", 4, claudeAgent, "agent_other"},
		{"openai", 5, "turn_01", "turn_other"},
		{"openai", 5, "final_answer", "commentary"},
		{"openai", 5, "completed", "incomplete"},
		{"openai", 5, "output_text", "input_text"},
		{"openai", 5, "交", testHostedKey},
		{"openai", 5, deliveryTask, "other prompt"},
		{"openai", 5, "交", strings.Repeat("x", deliveryAnswerLimit+1)},
		{"openai", 5, "false", "true"},
		{"anthropic", 4, "evt_1", "another_event"},
		{"anthropic", 4, "agent.thinking", "agent.tool_use"},
		{"anthropic", 4, "agent.thinking", "session.error"},
		{"anthropic", 4, "session.usage", "user.interrupt"},
		{"anthropic", 4, "end_turn", "requires_action"},
		{"anthropic", 4, "end_turn", "refusal"},
		{"anthropic", 4, "null", `"unread"`},
		{"anthropic", 4, "交付", strings.Repeat("x", deliveryBodyLimit+1)},
	} {
		t.Run(fmt.Sprintf("%s/%d/%s", tc.provider, tc.at, tc.old), func(t *testing.T) {
			steps := deliverySteps(tc.provider)[:tc.at]
			last := &steps[tc.at-1]
			if !strings.Contains(last.response, tc.old) {
				t.Fatal("broken fixture mutation")
			}
			last.response = strings.Replace(last.response, tc.old, tc.replacement, 1)
			h, record := mockDelivery(t, tc.provider, steps, nil, nil)
			got, err := h.Deliver(t.Context(), testHostedID, deliveryModelFor(tc.provider), deliveryTask, record)
			if err == nil || got != "" || strings.Contains(err.Error(), testHostedKey) || strings.Contains(err.Error(), deliveryTask) {
				t.Fatal("unsafe cloud output or secret disclosure")
			}
		})
	}
}

func TestDeliveryInvalidInput(t *testing.T) {
	for _, tc := range [][3]string{
		{"codex", testHostedID, openAIModel}, {"openai", "../env", openAIModel},
		{"anthropic", testHostedID, "claude-opus"}, {"openai", testHostedID, "https://other/model"},
	} {
		if ValidateDelivery(tc[0], tc[1], tc[2]) == nil {
			t.Fatal("accepted invalid provider, environment or model")
		}
	}
	h, record := mockDelivery(t, "openai", nil, nil, nil)
	for _, prompt := range []string{"", testHostedKey, "\xff", "\x00", strings.Repeat("x", deliveryPromptLimit+1)} {
		if _, err := h.Deliver(t.Context(), testHostedID, openAIModel, prompt, record); err == nil {
			t.Fatal("invalid task sent")
		}
	}
	if _, err := h.Deliver(t.Context(), testHostedID, openAIModel, deliveryTask, nil); err == nil {
		t.Fatal("missing recorder allowed")
	}
	h.Key = ""
	if _, err := h.Deliver(t.Context(), testHostedID, openAIModel, deliveryTask, record); err == nil {
		t.Fatal("missing key allowed")
	}
}

func TestDeliveryStopsOnFailedRegistrationOrDispatch(t *testing.T) {
	for _, provider := range []string{"openai", "anthropic"} {
		for _, at := range []int{2, 3} {
			t.Run(fmt.Sprintf("%s/%d", provider, at), func(t *testing.T) {
				steps := deliverySteps(provider)[:at]
				fail := errors.New(testHostedKey)
				if at == 3 {
					fail = nil
					steps[2].status, steps[2].response = 401, testHostedKey
				}
				h, record := mockDelivery(t, provider, steps, fail, nil)
				got, err := h.Deliver(t.Context(), testHostedID, deliveryModelFor(provider), deliveryTask, record)
				if got != "" || err == nil || strings.Contains(err.Error(), testHostedKey) {
					t.Fatal("failed dispatch retried or leaked information")
				}
			})
		}
	}
}

func TestDeliveryCancellation(t *testing.T) {
	for _, provider := range []string{"openai", "anthropic"} {
		t.Run(provider, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			steps := deliverySteps(provider)[:4]
			steps[3].response = `{"data":[]}`
			interrupt := "agent.session.input.cancel"
			if provider == "anthropic" {
				interrupt = "user.interrupt"
			}
			steps = append(steps, deliveryStep{"POST /sessions/ses_1/events", `{"events":[{"type":"` + interrupt + `"}]}`, "", 202})
			h, record := mockDelivery(t, provider, steps, nil, func(n int) {
				if n == 4 {
					cancel()
				}
			})
			got, err := h.Deliver(ctx, testHostedID, deliveryModelFor(provider), deliveryTask, record)
			if got != "" || !errors.Is(err, context.Canceled) {
				t.Fatalf("cancellation lost: %v", err)
			}
		})
	}
	h, record := mockDelivery(t, "openai", nil, nil, nil)
	ctx, cancel := context.WithTimeout(t.Context(), -time.Second)
	defer cancel()
	if _, err := h.Deliver(ctx, testHostedID, openAIModel, deliveryTask, record); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("expired deadline ignored")
	}
}
