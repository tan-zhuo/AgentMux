package plugin

import (
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func TestCreativeProviders(t *testing.T) {
	const secret = "test-only-credential"
	for _, tc := range []struct {
		base, identity, action, args, path, body, response, expected string
	}{
		{FigmaAPI, "/me", "file_outline", `{"fileKey":"abc"}`, "/files/abc?depth=2", "", `{"document":{"id":"0:0","children":[{"id":"1:1","name":"Overview","thumbnailUrl":"hidden"}]}}`, "Overview"},
		{FigmaAPI, "/me", "node_outline", `{"fileKey":"abc","nodeId":"1:2"}`, "/files/abc/nodes?ids=1:2&depth=1", "", `{"nodes":{"1:2":{"document":{"id":"1:2","name":"Card","children":[{"id":"1:3","characters":"hidden"}]}}}}`, "Card"},
		{V0API, "/user", "list_projects", `{}`, "/projects", "", `{"data":[{"id":"one","name":"Prototype","instructions":"hidden"}]}`, "Prototype"},
		{V0API, "/user", "chat_status", `{"chatId":"abc"}`, "/chats/abc", "", `{"id":"abc","messages":["hidden"],"latestVersion":{"status":"completed","files":["hidden"]}}`, "completed"},
		{V0API, "/user", "generate_prototype", `{"prompt":"Build a form"}`, "/chats", `{"message":"Build a form","chatPrivacy":"private","responseMode":"async"}`, `{"id":"c1","privacy":"private","messages":["hidden"]}`, "private"},
		{HubAPI, "/whoami-v2", "model_info", `{"model":"org/qa.1"}`, "/models/org/qa.1/revision/HEAD", "", `{"id":"org/qa.1","siblings":["hidden"]}`, "org/qa.1"},
		{HubAPI, "/whoami-v2", "dataset_info", `{"dataset":"org/dataset"}`, "/datasets/org/dataset/revision/HEAD", "", `{"id":"org/dataset","siblings":["hidden"]}`, "org/dataset"},
		{ReplicateAPI, "/account", "model_info", `{"model":"org/photo"}`, "/models/org/photo", "", `{"name":"photo","latest_version":{"secret":"hidden"}}`, "photo"},
		{ReplicateAPI, "/account", "prediction_status", `{"predictionId":"p1"}`, "/predictions/p1", "", `{"id":"p1","status":"succeeded","output":["result","test-only-credential"],"logs":"hidden"}`, "result"},
		{ReplicateAPI, "/account", "generate_prediction", `{"model":"org/photo","prompt":"Clouds"}`, "/models/org/photo/predictions", `{"input":{"prompt":"Clouds"}}`, `{"id":"p1","status":"starting","input":"hidden"}`, "starting"},
	} {
		t.Run(tc.base+"/"+tc.action, func(t *testing.T) {
			calls := 0
			client := Creative{Base: tc.base, Token: secret, client: &http.Client{Transport: modelTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if tc.base == FigmaAPI {
					if r.Header.Get("X-Figma-Token") != secret || r.Header.Get("Authorization") != "" {
						t.Fatal("wrong token header")
					}
				} else if r.Header.Get("Authorization") != "Bearer "+secret || r.Header.Get("X-Figma-Token") != "" {
					t.Fatal("wrong bearer header")
				}
				path, method, payload := tc.path, "GET", tc.response
				if calls == 1 {
					path, payload = tc.identity, `{"id":"me","username":"test","email":"hidden"}`
				} else if tc.body != "" {
					method = "POST"
					var got, want map[string]any
					if r.Body == nil || json.NewDecoder(r.Body).Decode(&got) != nil || json.Unmarshal([]byte(tc.body), &want) != nil || !reflect.DeepEqual(got, want) {
						t.Fatal("wrong submission body")
					}
				}
				if r.URL.String() != tc.base+path || r.Method != method || method == "GET" && r.Body != nil {
					t.Fatalf("unexpected %s %s", r.Method, r.URL)
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(payload))}, nil
			})}}
			tools, err := client.Probe(t.Context())
			found := false
			for _, tool := range tools {
				if tool.Name == tc.action && tool.ReadOnly == (tc.body == "") && json.Valid(tool.Schema) {
					found = true
				}
			}
			if err != nil || !found || calls != 1 {
				t.Fatal("unsafe/unavailable discovery", err)
			}
			if tc.body != "" {
				if _, err := client.Run(t.Context(), tc.action, []byte(tc.args), false); err == nil || calls != 1 {
					t.Fatal("unapproved request sent")
				}
			}
			out, err := client.Run(t.Context(), tc.action, []byte(tc.args), tc.body != "")
			if err != nil || calls != 2 || !strings.Contains(out, tc.expected) || strings.Contains(out, "hidden") || strings.Contains(out, secret) {
				t.Fatal("unexpected result", err)
			}
		})
	}
}

func TestCreativeRejectsUnsafeParameters(t *testing.T) {
	c := Creative{Token: "test", client: &http.Client{Transport: modelTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("unexpected provider request")
		return nil, nil
	})}}
	for _, tc := range []struct{ base, tool, args string }{
		{FigmaAPI, "file_outline", `{"fileKey":"../me"}`},
		{FigmaAPI, "node_outline", `{"fileKey":"file","nodeId":"1:2&path=other"}`},
		{V0API, "generate_prototype", `{"prompt":"preview","chatPrivacy":"public"}`},
		{V0API, "generate_prototype", `{"prompt":"  "}`},
		{V0API, "delete_project", `{}`},
		{HubAPI, "dataset_info", `{"dataset":"a/.."}`},
		{HubAPI, "model_info", `{"model":"org/a%2Fother"}`},
		{ReplicateAPI, "generate_prediction", `{"model":"org/name","prompt":"Hello","webhook":"https://example.org"}`},
		{ReplicateAPI, "generate_prediction", `{"model":"org/name","other":"Hello"}`},
		{ReplicateAPI, "prediction_status", `{"predictionId":"a/file"}`},
		{"https://other.example.org", "file_outline", `{"fileKey":"file"}`},
	} {
		c.Base = tc.base
		if _, err := c.Run(t.Context(), tc.tool, []byte(tc.args), true); err == nil {
			t.Fatal(tc)
		}
	}
	if _, err := c.Probe(t.Context()); err == nil {
		t.Fatal("unknown origin accepted")
	}
}

func TestCreativeProbeFailuresDoNotReflectSecrets(t *testing.T) {
	for _, tc := range []struct {
		status   int
		response string
	}{{401, "test-key"}, {429, "test-key"}, {200, `{}`}, {200, `<html>`}, {200, strings.Repeat("x", maxWireBytes+2)}} {
		c := Creative{Base: V0API, Token: "test-key", client: &http.Client{Transport: modelTransport(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: tc.status, Body: io.NopCloser(strings.NewReader(tc.response))}, nil
		})}}
		if _, err := c.Probe(t.Context()); err == nil || strings.Contains(err.Error(), c.Token) {
			t.Fatal("unsafe error")
		}
	}
}
