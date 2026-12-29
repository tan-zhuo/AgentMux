package hosting

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
)

const (
	token       = "private-test-credential"
	sha         = "1234567890123456789012345678901234567890"
	project     = "11111111-1111-4444-8888-111111111111"
	service     = "22222222-2222-4444-8888-222222222222"
	environment = "33333333-3333-4444-8888-333333333333"
	deployID    = "44444444-4444-4444-8888-444444444444"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func offline(t *testing.T, target Target, serve func(*http.Request, string) string) Client {
	t.Helper()
	host := map[string]string{"vercel": "api.vercel.com", "railway": "backboard.railway.com", "render": "api.render.com"}[target.Provider]
	return Client{Target: target, Token: token, client: &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		t.Helper()
		if r.URL.Scheme != "https" || r.URL.Host != host || r.Header.Get("Authorization") != "Bearer "+token || r.URL.User != nil || strings.Contains(r.URL.String(), token) {
			t.Fatalf("request sent to wrong endpoint or without authorization")
		}
		body := ""
		if r.Body != nil {
			defer r.Body.Close()
			raw, err := io.ReadAll(r.Body)
			if err != nil || r.Method != http.MethodPost || !json.Valid(raw) || strings.Contains(string(raw), token) {
				t.Fatal("invalid provider POST")
			}
			body = string(raw)
		} else if r.Method != http.MethodGet {
			t.Fatal("invalid provider GET")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(serve(r, body)))}, nil
	})}}
}

func vercel() Target {
	return Target{Provider: "vercel", Project: "prj_ABC", Team: "team_DEF", Stage: "test", Forge: "github", Repository: "org/repo", Branch: "staging"}
}
func railway() Target {
	return Target{Provider: "railway", Project: project, Service: service, Environment: environment, Stage: "test", Forge: "github", Repository: "org/repo", Branch: "staging"}
}
func render() Target {
	return Target{Provider: "render", Service: "srv-xyz", Stage: "production", Forge: "gitlab", Repository: "group/sub/app", Branch: "main"}
}

const vercelProjectJSON = `{"id":"prj_ABC","name":"app","accountId":"team_DEF","link":{"type":"github","org":"org","repo":"repo","repoId":33,"productionBranch":"main"}}`
const vercelDomains = `{"domains":[{"projectId":"prj_ABC","name":"Preview.Example.com","gitBranch":"staging"},{"projectId":"prj_ABC","name":"app.example.com"},{"projectId":"prj_ABC","name":"wrong.example.com","gitBranch":"staging","customEnvironmentId":"other"},{"projectId":"prj_ABC","name":"data.example.com/?secret","gitBranch":"staging"}]}`

func TestVercelCheckDeployStatus(t *testing.T) {
	for _, prod := range []bool{false, true} {
		target := vercel()
		body := vercelProjectJSON
		domain := "preview.example.com"
		resultTarget := "null"
		if prod {
			target.Stage, target.Branch, target.Forge = "production", "main", "gitlab"
			body = `{"id":"prj_ABC","name":"app","accountId":"team_DEF","link":{"type":"gitlab","projectUrl":"https://gitlab.com/org/repo","projectId":"45","productionBranch":"main"}}`
			domain = "app.example.com"
			resultTarget = `"production"`
		}
		var checks, posts int
		c := offline(t, target, func(r *http.Request, b string) string {
			if r.URL.RawQuery != "teamId=team_DEF" {
				t.Fatal("missing team binding")
			}
			switch r.URL.Path {
			case "/v9/projects/prj_ABC":
				checks++
				return body
			case "/v9/projects/prj_ABC/domains":
				return vercelDomains
			case "/v13/deployments":
				posts++
				var data struct {
					Project, Name, Target string
					GitSource             map[string]string
				}
				if json.Unmarshal([]byte(b), &data) != nil || data.Project != target.Project || data.Name != "app" || data.GitSource["ref"] != target.Branch || data.GitSource["sha"] != sha || data.GitSource["type"] != target.Forge || prod && (data.Target != "production" || data.GitSource["projectId"] != "45") || !prod && (strings.Contains(b, "target") || data.GitSource["repoId"] != "33") {
					t.Fatalf("incorrect deployment body: %s", b)
				}
				return fmt.Sprintf(`{"id":"dpl_123","projectId":"prj_ABC","target":%s,"readyState":"QUEUED"}`, resultTarget)
			case "/v13/deployments/dpl_123":
				return fmt.Sprintf(`{"id":"dpl_123","projectId":"prj_ABC","target":%s,"readyState":"READY","gitSource":{"sha":"%s"}}`, resultTarget, sha)
			default:
				t.Fatal("unexpected endpoint")
				return ""
			}
		})
		c.Domain = domain
		info, err := c.Check(t.Context())
		if err != nil || info.Status != "connected" || !slices.Equal(info.Domains, []string{domain}) || posts != 0 {
			t.Fatal(info, err)
		}
		info, err = c.Deploy(t.Context(), sha)
		if err != nil || info.Status != "queued" || info.ID != "dpl_123" || posts != 1 || checks != 2 {
			t.Fatal(info, err)
		}
		info, err = c.Status(t.Context(), info.ID)
		if err != nil || info.Status != "ready" || info.SHA != sha {
			t.Fatal(info, err)
		}
	}
}

func railwayResponse(env string) string {
	return fmt.Sprintf(`{"data":{"environment":{"id":"%[1]s","name":"%[2]s","projectId":"%[3]s","canAccess":true},"serviceInstance":{"serviceId":"%[4]s","environmentId":"%[1]s","service":{"id":"%[4]s","projectId":"%[3]s","name":"api"},"source":{"repo":"org/repo"},"domains":{"customDomains":[{"domain":"api.example.com"}],"serviceDomains":[{"domain":"app.up.railway.app"}]}}}}`, environment, env, project, service)
}

func TestRailwayCheckDeployStatus(t *testing.T) {
	var writes int
	c := offline(t, railway(), func(r *http.Request, b string) string {
		if r.URL.Path != "/graphql/v2" {
			t.Fatal(r.URL.Path)
		}
		var req struct {
			Query     string
			Variables map[string]string
		}
		if json.Unmarshal([]byte(b), &req) != nil {
			t.Fatal("invalid graphQL")
		}
		v := req.Variables
		if strings.Contains(req.Query, "AgentMuxStatus") {
			if v["id"] != deployID {
				t.Fatal("wrong deployment ID")
			}
			return fmt.Sprintf(`{"data":{"deployment":{"id":"%s","serviceId":"%s","projectId":"%s","environmentId":"%s","status":"SUCCESS","meta":{"commitHash":"%s"}}}}`, deployID, service, project, environment, sha)
		}
		if v["serviceId"] != service || v["environmentId"] != environment {
			t.Fatal("wrong service or environment")
		}
		if strings.HasPrefix(req.Query, "mutation") {
			writes++
			if !strings.Contains(req.Query, "serviceInstanceDeployV2") || v["commitSha"] != sha {
				t.Fatal("unbound commit")
			}
			return fmt.Sprintf(`{"data":{"serviceInstanceDeployV2":"%s"}}`, deployID)
		}
		return railwayResponse("Staging")
	})
	c.Domain = "api.example.com"
	info, err := c.Check(t.Context())
	if err != nil || writes != 0 || len(info.Domains) != 2 || !strings.Contains(info.Name, "Staging") {
		t.Fatal(info, err)
	}
	info, err = c.Deploy(t.Context(), sha)
	if err != nil || info.ID != deployID || info.SHA != "" || info.Status != "queued" || writes != 1 {
		t.Fatal(info, err)
	}
	info, err = c.Status(t.Context(), deployID)
	if err != nil || info.SHA != sha || info.Status != "ready" {
		t.Fatal(info, err)
	}
}

const renderServiceJSON = `{"id":"srv-xyz","name":"app","environmentId":"evm-xyz","branch":"main","repo":"https://gitlab.com/group/sub/app","type":"web_service","suspended":"not_suspended","serviceDetails":{"url":"https://app.onrender.com"}}`

func TestRenderCheckDeployStatus(t *testing.T) {
	var posts int
	c := offline(t, render(), func(r *http.Request, b string) string {
		switch r.URL.Path {
		case "/v1/services/srv-xyz":
			return renderServiceJSON
		case "/v1/environments/evm-xyz":
			return `{"id":"evm-xyz","name":"Production","serviceIds":["srv-xyz"]}`
		case "/v1/services/srv-xyz/custom-domains":
			return `[{"customDomain":{"name":"app.example.com"}}]`
		case "/v1/services/srv-xyz/deploys":
			posts++
			if b != `{"commitId":"`+sha+`"}` {
				t.Fatal(b)
			}
			return `{"id":"dep-XYZ","status":"created"}`
		case "/v1/services/srv-xyz/deploys/dep-XYZ":
			return `{"id":"dep-XYZ","status":"live","commit":{"id":"` + sha + `"}}`
		default:
			t.Fatal("unexpected endpoint")
			return ""
		}
	})
	c.Domain = "app.example.com"
	info, err := c.Check(t.Context())
	if err != nil || len(info.Domains) != 2 || posts != 0 {
		t.Fatal(info, err)
	}
	info, err = c.Deploy(t.Context(), sha)
	if err != nil || info.ID != "dep-XYZ" || posts != 1 || info.Status != "queued" {
		t.Fatal(info, err)
	}
	info, err = c.Status(t.Context(), info.ID)
	if err != nil || info.SHA != sha || info.Status != "ready" {
		t.Fatal(info, err)
	}
}

func TestInvalidTargetRejectedLocally(t *testing.T) {
	for _, bad := range []func(*Target){
		func(v *Target) { v.Team = "team_A&key=oops" },
		func(v *Target) { v.Project = "prj_A/../../team" },
		func(v *Target) { v.Provider = "https://webhooks.example.com" },
		func(v *Target) { v.Service = "srv-wrong" },
		func(v *Target) { v.Stage = "staginG" },
		func(v *Target) { v.Branch = "../other" },
		func(v *Target) { v.Repository = "owner/repo?token" },
		func(v *Target) { *v = railway(); v.Forge = "gitlab" },
		func(v *Target) { *v = railway(); v.Environment = "production" },
		func(v *Target) { *v = render(); v.Service = "srv-example/other" },
	} {
		v := vercel()
		bad(&v)
		if v.Validate() == nil {
			t.Fatal("accepted bad target", v)
		}
	}
	c := offline(t, vercel(), func(*http.Request, string) string { t.Fatal("unexpected request"); return "" })
	for _, bad := range []string{"", "main", sha[:8], "../other", sha + "\n"} {
		if _, err := c.Deploy(t.Context(), bad); err == nil {
			t.Fatal("invalid SHA")
		}
		if _, err := c.Status(t.Context(), bad); err == nil {
			t.Fatal("invalid id")
		}
	}
	c.Token = "invalid\r\nheader"
	if _, err := c.Check(t.Context()); err == nil {
		t.Fatal("invalid token")
	}
}

func TestDeployBlocksSourceOrEnvironmentMismatch(t *testing.T) {
	for _, tc := range []struct {
		target        Target
		reply, domain string
	}{
		{vercel(), strings.Replace(vercelProjectJSON, "org", "other", 1), ""},
		{vercel(), strings.Replace(vercelProjectJSON, "team_DEF", "team_Wrong", 1), ""},
		{vercel(), strings.Replace(vercelProjectJSON, "main", "staging", 1), ""},
		{vercel(), strings.Replace(vercelProjectJSON, "app", token, 1), ""},
		{vercel(), vercelProjectJSON, "app.example.com"},
		{vercel(), strings.Replace(vercelProjectJSON, `"link":`, `"customEnvironments":[{"branchMatcher":{"type":"startsWith","pattern":"stag"}}],"link":`, 1), ""},
		{railway(), railwayResponse("Production"), ""},
		{railway(), strings.Replace(railwayResponse("test"), project, service, 1), ""},
		{railway(), strings.Replace(railwayResponse("test"), "org/repo", "other/repo", 1), ""},
		{railway(), `{"errors":[{"message":"` + token + `"}],"data":{}}`, ""},
		{render(), strings.Replace(renderServiceJSON, "main", "dev", 1), ""},
		{render(), renderServiceJSON, ""},
		{render(), strings.Replace(renderServiceJSON, "web_service", "cron_job", 1), ""},
	} {
		c := offline(t, tc.target, func(r *http.Request, b string) string {
			if b != "" && !strings.Contains(b, "query AgentMuxBinding") {
				t.Fatal("sent a deployment", tc)
			}
			if strings.HasSuffix(r.URL.Path, "/domains") {
				return vercelDomains
			}
			if strings.Contains(r.URL.Path, "/environments/") {
				return `{"id":"evm-xyz","name":"test","serviceIds":["srv-xyz"]}`
			}
			return tc.reply
		})
		c.Domain = tc.domain
		got, err := c.Deploy(t.Context(), sha)
		if _, preflight := err.(PreflightError); !preflight || strings.Contains(err.Error(), token) || got.Name != "" {
			t.Fatal(tc, got, err)
		}
	}
}

func TestUnknownWriteNeverRetried(t *testing.T) {
	for _, bad := range []string{`{"error":"` + token + `"}`, `{"id":"dpl_123","projectId":"prj_ABC","target":"production"}`, `{"id":"dpl_123","projectId":"prj_ABC","gitSource":{"sha":"abcdef"}}`, "not json"} {
		posts := 0
		c := offline(t, vercel(), func(r *http.Request, b string) string {
			if b != "" {
				posts++
				return bad
			}
			if strings.HasSuffix(r.URL.Path, "/domains") {
				return vercelDomains
			}
			return vercelProjectJSON
		})
		if i, err := c.Deploy(t.Context(), sha); err != errDeploy || i.ID != "" || posts != 1 {
			t.Fatal(i, err, posts)
		}
	}
}

func TestStatusRejectsOtherDeploymentOrUnprovenSuccess(t *testing.T) {
	for _, tc := range []struct{ reply, want string }{
		{`{"id":"dep-other","status":"live"}`, ""},
		{`{"id":"dep-XYZ","status":"live"}`, "unknown"},
		{`{"id":"dep-XYZ","status":"build_failed"}`, "failed"},
		{`{"id":"dep-XYZ","status":"canceled"}`, "cancelled"},
		{`{"id":"dep-XYZ","status":"build_in_progress"}`, "building"},
		{`{"id":"dep-XYZ","status":"new_status"}`, "unknown"},
	} {
		c := offline(t, render(), func(*http.Request, string) string { return tc.reply })
		if i, err := c.Status(t.Context(), "dep-XYZ"); i.Status != tc.want || (err != nil) != (tc.want == "") {
			t.Fatal(i, err)
		}
	}
}

func TestResponseLimitsAndRedirects(t *testing.T) {
	for _, code := range []int{200, 307, 401, 429, 502} {
		calls := 0
		c := Client{Target: vercel(), Token: token, client: &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			calls++
			if calls > 1 {
				t.Fatal("redirect or retry")
			}
			raw := token
			if code == 200 {
				raw = vercelProjectJSON + strings.Repeat(" ", 2<<20)
			}
			return &http.Response{StatusCode: code, Header: http.Header{"Location": {"https://other.example.com/"}}, Body: io.NopCloser(strings.NewReader(raw))}, nil
		})}}
		if _, err := c.Check(t.Context()); err == nil || calls != 1 || strings.Contains(err.Error(), token) {
			t.Fatal(calls, err)
		}
		data, err := json.Marshal(c)
		if err != nil || strings.Contains(string(data), token) {
			t.Fatal("serialized token")
		}
	}
}
