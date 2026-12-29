package hosting

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

const (
	emptyProject = `{"id":"prj_ABC","name":"new-app","accountId":"team_DEF","targets":{},"link":null}`
	ownedDomain  = `{"name":"app.example.com","projectId":"prj_ABC","verified":true}`
	dbURL        = "postgresql://app_owner:a%2Fb%26c@ep-quiet-sun-123-pooler.c-2.us-east-2.aws.neon.tech:5432/app?sslmode=require&channel_binding=require"
)

func setupFixture(t *testing.T, serve func(path, body string) (int, string)) VercelSetup {
	t.Helper()
	hc := &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		t.Helper()
		query := "teamId=team_DEF"
		if r.URL.Path == "/v7/deployments" {
			query = "projectId=prj_ABC&" + query
		}
		if r.URL.Scheme != "https" || r.Host != "api.vercel.com" || r.URL.RawQuery != query || r.Header.Get("Authorization") != "Bearer "+token || r.URL.User != nil || strings.Contains(r.URL.String(), token) {
			t.Fatal("unsafe provider request")
		}
		var body string
		if r.Body != nil {
			defer r.Body.Close()
			b, err := io.ReadAll(r.Body)
			if err != nil || !json.Valid(b) || strings.Contains(string(b), token) {
				t.Fatal("invalid request body")
			}
			body = string(b)
		}
		code, raw := serve(r.Method+" "+r.URL.Path, body)
		return &http.Response{StatusCode: code, Header: http.Header{"Location": []string{"https://other.example.com"}}, Body: io.NopCloser(strings.NewReader(raw))}, nil
	})}
	return VercelSetup{Team: "team_DEF", Name: "new-app", Marker: "12345678-abcd-1234-a111-b33333333333", Token: token, client: hc}
}

func markerEnv(s VercelSetup) string {
	return `{"key":"` + s.markerKey() + `","type":"plain","target":"development"}`
}

func TestVercelCreateAndReconcile(t *testing.T) {
	for _, reply := range []int{201, 502, 307, 403} {
		var s VercelSetup
		created := false
		marker := ""
		s = setupFixture(t, func(path, body string) (int, string) {
			switch path {
			case "GET /v2/teams/team_DEF":
				return 200, `{"id":"team_DEF"}`
			case "GET /v9/projects/new-app", "GET /v9/projects/prj_ABC":
				if !created {
					return 404, ""
				}
				return 200, emptyProject
			case "POST /v11/projects":
				if created {
					t.Fatal("creation replayed")
				}
				var spec struct {
					Name                 string
					EnvironmentVariables []json.RawMessage
				}
				var fields map[string]any
				if json.Unmarshal([]byte(body), &spec) != nil || spec.Name != "new-app" || len(spec.EnvironmentVariables) != 1 ||
					json.Unmarshal([]byte(body), &fields) != nil || len(fields) != 2 {
					t.Fatal("creation must not connect Git, publish or configure other services")
				}
				marker = string(spec.EnvironmentVariables[0])
				if !strings.Contains(marker, s.markerKey()) {
					t.Fatal("missing marker")
				}
				created = true
				if reply != 201 {
					return reply, token
				}
				return 201, emptyProject
			case "GET /v10/projects/prj_ABC/env":
				return 200, "[" + marker + "]"
			default:
				t.Fatalf("unexpected request %s", path)
			}
			return 500, ""
		})
		ctx := t.Context()
		if err := s.Check(ctx); err != nil {
			t.Fatal(err)
		}
		id, err := s.Create(ctx)
		switch reply {
		case 201:
			if id != "prj_ABC" || err != nil {
				t.Fatal(id, err)
			}
		case 403:
			if err == nil || errors.Is(err, ErrSetupUnknown) {
				t.Fatal("expected explicit rejection")
			}
		default:
			if !errors.Is(err, ErrSetupUnknown) || id != "" {
				t.Fatal("missing uncertain write outcome")
			}
		}
		if err != nil && strings.Contains(err.Error(), token) {
			t.Fatal("leaked token")
		}
		if id, err = s.InspectProject(ctx, ""); err != nil || id != "prj_ABC" {
			t.Fatal(id, err)
		}
		if _, err = s.Create(ctx); err == nil || errors.Is(err, ErrSetupUnknown) {
			t.Fatal("must reject existing project")
		}
		s.Marker += "x"
		if _, err = s.InspectProject(ctx, ""); err == nil {
			t.Fatal("adopted by project name alone")
		}
	}
}

func TestVercelDatabaseIsolation(t *testing.T) {
	ctx := t.Context()
	var s VercelSetup
	var posted []string
	s = setupFixture(t, func(path, body string) (int, string) {
		switch path {
		case "GET /v9/projects/prj_ABC":
			return 200, emptyProject
		case "GET /v10/projects/prj_ABC/env":
			return 200, `{"envs":[` + strings.Join(append([]string{markerEnv(s)}, posted...), ",") + `]}`
		case "POST /v10/projects/prj_ABC/env":
			var e struct {
				Key, Value, Type, Comment, GitBranch string
				Target                               []string
			}
			if json.Unmarshal([]byte(body), &e) != nil || e.Key != "DATABASE_URL" || e.Type != "sensitive" || len(e.Target) != 1 || e.GitBranch != "" {
				t.Fatal("unsafe database write")
			}
			if len(posted) == 0 {
				if e.Target[0] != "preview" || e.Value != dbURL || e.Comment != s.dbComment("test") {
					t.Fatal("wrong preview value")
				}
			} else if len(posted) > 1 || e.Target[0] != "production" || e.Value != strings.Replace(dbURL, "quiet", "sunny", 1) || e.Comment != s.dbComment("production") {
				t.Fatal("wrong production value")
			}
			posted = append(posted, strings.Replace(body, e.Value, "", 1))
			if len(posted) == 2 {
				return 503, dbURL
			}
			return 201, `{"failed":[]}`
		default:
			t.Fatalf("unexpected request %s", path)
		}
		return 500, ""
	})
	if err := s.Database(ctx, "prj_ABC", "test", dbURL); err != nil {
		t.Fatal(err)
	}
	if err := s.Database(ctx, "prj_ABC", "test", dbURL); err == nil {
		t.Fatal("overwrote an existing key")
	}
	if err := s.HasDatabase(ctx, "prj_ABC", "production"); err == nil {
		t.Fatal("preview met production requirement")
	}
	if err := s.Database(ctx, "prj_ABC", "production", strings.Replace(dbURL, "quiet", "sunny", 1)); !errors.Is(err, ErrSetupUnknown) || strings.Contains(err.Error(), "app_owner") {
		t.Fatal("unexpected or unsafe failure")
	}
	for _, stage := range []string{"production", "test"} {
		if err := s.HasDatabase(ctx, "prj_ABC", stage); err != nil {
			t.Fatal(err)
		}
	}
	posted[0] = strings.Replace(posted[0], `"preview"`, `"preview","production"`, 1)
	if err := s.HasDatabase(ctx, "prj_ABC", "production"); err == nil {
		t.Fatal("cross-environment variable accepted")
	}
	if len(posted) != 2 {
		t.Fatal("unexpected additional writes")
	}
}

func TestVercelDomainNoTakeover(t *testing.T) {
	ctx := t.Context()
	const domain = "app.example.com"
	alias := 404
	inventory := `{"deployments":[],"pagination":{"count":0,"next":null}}`
	config := `{"recommendedCNAME":[{"rank":2,"value":"ignore.example.org"},{"rank":1,"value":"a3bdB.vercel-dns-017.com."}]}`
	associations := `{"projectDomains":[]}`
	bound := ownedDomain
	projectJSON := emptyProject
	writes := 0
	var s VercelSetup
	s = setupFixture(t, func(path, body string) (int, string) {
		switch path {
		case "GET /v9/projects/prj_ABC":
			return 200, projectJSON
		case "GET /v10/projects/prj_ABC/env":
			return 200, "[" + markerEnv(s) + "]"
		case "GET /v7/deployments":
			return 200, inventory
		case "GET /v4/aliases/app.example.com":
			return alias, `{}`
		case "GET /v1/domains/example.com/project-domains":
			return 200, associations
		case "POST /v10/projects/prj_ABC/domains":
			if body != `{"name":"app.example.com"}` || writes != 0 {
				t.Fatal("unsafe binding")
			}
			writes++
			return 200, bound
		case "GET /v9/projects/prj_ABC/domains/app.example.com":
			return 200, bound
		case "GET /v6/domains/app.example.com/config":
			return 200, config
		default:
			t.Fatalf("unexpected request %s", path)
		}
		return 500, ""
	})
	bind := func() error { return s.Bind(ctx, "prj_ABC", "production", domain) }
	if err := s.Bind(ctx, "prj_ABC", "test", domain); err == nil {
		t.Fatal("assigned production alias to preview")
	}
	if err := s.CheckDomain(ctx, domain); err != nil || writes != 0 {
		t.Fatal(err)
	}
	if err := bind(); err != nil {
		t.Fatal(err)
	}
	if target, err := s.HasDomain(ctx, "prj_ABC", domain); err != nil || target != "a3bdb.vercel-dns-017.com" {
		t.Fatal(target, err)
	}
	for _, bad := range []string{"evil.example.net", "cname.vercel-dns.com.evil.org", "foo.vercel-dns.com/path", token + ".vercel-dns.com"} {
		config = `{"recommendedCNAME":[{"rank":1,"value":"` + bad + `"}]}`
		if target, err := s.HasDomain(ctx, "prj_ABC", domain); err == nil || target != "" {
			t.Fatal("unsafe CNAME")
		}
	}
	bound = strings.Replace(ownedDomain, "true", "false", 1)
	if _, err := s.HasDomain(ctx, "prj_ABC", domain); !errors.Is(err, errVerification) {
		t.Fatal("ignored verification challenge")
	}
	alias = 200
	if bind() == nil {
		t.Fatal("alias takeover")
	}
	alias = 404
	associations = `{"projectDomains":[{"name":"*.example.com"}]}`
	if bind() == nil {
		t.Fatal("wildcard shadowed")
	}
	associations = `{"projectDomains":[]}`
	for _, invalid := range []string{`{}`, `{"deployments":[],"pagination":{"count":0,"next":3}}`, `{"deployments":[{}],"pagination":{"count":1}}`} {
		inventory = invalid
		if bind() == nil {
			t.Fatal("bound a hostname with an unsafe inventory")
		}
		if _, err := s.HasDomain(ctx, "prj_ABC", domain); err == nil || errors.Is(err, errVerification) {
			t.Fatal("proceeded to DNS for a deployed project")
		}
	}
	projectJSON = strings.Replace(emptyProject, `"targets":{}`, `"targets":{"production":{"id":"dpl_ABC"}}`, 1)
	if bind() == nil {
		t.Fatal("bound a live project")
	}
	if writes != 1 {
		t.Fatal("binding replayed")
	}
}

func TestPreparedVercelPreflightAndDeployment(t *testing.T) {
	ctx := t.Context()
	for _, prod := range []bool{false, true} {
		var s VercelSetup
		target := vercel()
		idKey := "repoId"
		domain := ""
		stage := "null"
		if prod {
			target.Branch = "stable"
			target.Forge = "gitlab"
			target.Stage = "production"
			idKey = "projectId"
			domain = "app.example.com"
			stage = `"production"`
		}
		posted := false
		projectJSON := emptyProject
		domains := `{"domains":[` + ownedDomain + `]}`
		serverHost := "new-app-preview-234.vercel.app"
		s = setupFixture(t, func(path, body string) (int, string) {
			switch path {
			case "GET /v9/projects/prj_ABC":
				return 200, projectJSON
			case "GET /v10/projects/prj_ABC/env":
				return 200, "[" + markerEnv(s) + "]"
			case "GET /v9/projects/prj_ABC/domains":
				return 200, domains
			case "POST /v13/deployments":
				if posted {
					t.Fatal("unexpected second deployment")
				}
				posted = true
				var req struct {
					GitSource             map[string]string
					ProjectSettings       *struct{}
					Project, Name, Target string
				}
				if json.Unmarshal([]byte(body), &req) != nil || req.Project != "prj_ABC" || req.Name != s.Name || req.ProjectSettings == nil || req.GitSource[idKey] != "123" || req.GitSource["type"] != target.Forge || req.GitSource["ref"] != target.Branch || req.GitSource["sha"] != sha || prod && req.Target != "production" || !prod && strings.Contains(body, `"target"`) {
					t.Fatal("unexpected deployment data")
				}
				return 201, `{"id":"dpl_123","projectId":"prj_ABC","target":` + stage + `,"readyState":"QUEUED"}`
			case "GET /v13/deployments/dpl_123":
				return 200, `{"id":"dpl_123","projectId":"prj_ABC","target":` + stage + `,"readyState":"READY","url":"` + serverHost + `","gitSource":{"sha":"` + sha + `"}}`
			default:
				t.Fatalf("unexpected request %s", path)
			}
			return 500, ""
		})
		p := PreparedVercel{Client: Client{Target: target, Token: token, Domain: domain, client: s.client}, Name: s.Name, RepoID: "123", Marker: s.Marker}
		info, err := p.Check(ctx)
		if err != nil || info.Status != "connected" || posted || strings.Join(info.Domains, ",") != domain {
			t.Fatal(info, err)
		}
		reject := func() {
			t.Helper()
			var pe PreflightError
			if _, err := p.Deploy(ctx, sha); !errors.As(err, &pe) || posted {
				t.Fatal("unsafe submission", err)
			}
		}
		p.NeedDatabase = true
		reject()
		p.NeedDatabase = false
		projectJSON = strings.Replace(emptyProject, `"link":null`, `"link":{"type":"github"}`, 1)
		reject()
		projectJSON = strings.Replace(emptyProject, `"targets":{}`, `"customEnvironments":[{}]`, 1)
		reject()
		projectJSON = emptyProject
		if prod {
			domains = `{"domains":[` + ownedDomain + `,{"name":"another.example.com","projectId":"prj_ABC","verified":true}]}`
			p.Target.Branch = "staging"
		} else {
			domains = `{"domains":[{"name":"app.example.com","projectId":"prj_ABC","gitBranch":"staging","verified":true}]}`
			p.Target.Branch = "main"
		}
		reject()
		p.Target.Branch = target.Branch
		reject()
		domains = `{"domains":[` + ownedDomain + `]}`
		info, err = p.Deploy(ctx, sha)
		if err != nil || !posted || info.Status != "queued" {
			t.Fatal(info, err)
		}
		info, err = p.Status(ctx, info.ID)
		if err != nil || info.URL != "https://"+serverHost || info.SHA != sha || info.Status != "ready" {
			t.Fatal(info, err)
		}
		for _, serverHost = range []string{"name.vercel.app.example.net", "user@site.vercel.app", "name.vercel.app/", "name.vercel.app?token=x", token + ".vercel.app"} {
			info, err = p.Status(ctx, info.ID)
			if err != nil || info.URL != "" {
				t.Fatal("unsafe deployment URL")
			}
		}
	}
}

func TestVercelSetupRejectsUnsafeParameters(t *testing.T) {
	s := setupFixture(t, func(path, _ string) (int, string) { t.Fatalf("unexpected request %s", path); return 500, "" })
	ctx := t.Context()
	for _, domain := range []string{"example.com", "example.co.uk", "foo.example.com/", "*.example.com", "foo.example.com?key=x", "metadata.google.internal", "127.0.0.1", "app.foo.example.com:443"} {
		if s.Bind(ctx, "prj_ABC", "production", domain) == nil {
			t.Fatal(domain)
		}
	}
	for _, uri := range []string{"", strings.Replace(dbURL, "sslmode=require", "sslmode=disable", 1), strings.Replace(dbURL, "neon.tech", "neon.tech.evil", 1), dbURL + "&host=elsewhere.example.com", dbURL + "&sslmode=disable"} {
		if s.Database(ctx, "prj_ABC", "test", uri) == nil {
			t.Fatal("accepted unsafe database URI")
		}
	}
	s.Team = "team_DEF?other=abc"
	if err := s.Check(ctx); err == nil {
		t.Fatal("accepted unsafe team")
	}
}
