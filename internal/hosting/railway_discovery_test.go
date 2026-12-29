package hosting

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

const workspace = "55555555-5555-4444-8888-555555555555"
const accessReply = `{"data":{"apiToken":{"workspaces":[{"id":"` + workspace + `"}]}}}`

func railwayReaderTest(t *testing.T, serve func(string, map[string]string) string) Client {
	t.Helper()
	target := Target{Provider: "railway", Forge: "github", Repository: "org/repo", Stage: "test"}
	return offline(t, target, func(r *http.Request, body string) string {
		var q struct {
			Query     string
			Variables map[string]string
		}
		if r.URL.RequestURI() != "/graphql/v2" || r.Header.Get("project-access-token") != "" || json.Unmarshal([]byte(body), &q) != nil ||
			!strings.HasPrefix(q.Query, "query ") || strings.Contains(body, "mutation") || strings.Contains(body, "email") || strings.Contains(body, "org/repo") {
			t.Fatal("unexpected or non-read-only query", body)
		}
		if deadline, ok := r.Context().Deadline(); !ok || time.Until(deadline) > 15*time.Second {
			t.Fatal("missing request timeout")
		}
		return serve(q.Query, q.Variables)
	})
}

func TestRailwayAccessUsesTokenContext(t *testing.T) {
	for _, reply := range []string{accessReply, `{"data":null}`, `{"data":{"apiToken":{"workspaces":[]}}}`,
		strings.Replace(accessReply, workspace, "bad", 1), `{"errors":[{"message":"` + token + `"}],"data":null}`} {
		calls := 0
		c := railwayReaderTest(t, func(query string, vars map[string]string) string {
			calls++
			if !strings.Contains(query, "apiToken { workspaces { id } }") || len(vars) != 0 {
				t.Fatal(query)
			}
			return reply
		})
		c.Target = Target{Provider: "railway"}
		err := c.CheckRailwayAccess(t.Context())
		if calls != 1 || (err == nil) != (reply == accessReply) || err != nil && strings.Contains(err.Error(), token) {
			t.Fatal(calls, err)
		}
	}
}

func railPage(cursor string, nodes ...string) string {
	var edges []string
	for _, n := range nodes {
		edges = append(edges, `{"node":`+n+`}`)
	}
	return fmt.Sprintf(`{"pageInfo":{"hasNextPage":%t,"endCursor":%q},"edges":[%s]}`, cursor != "", cursor, strings.Join(edges, ","))
}

const instanceNode = `{"serviceId":"` + service + `","environmentId":"` + environment + `","service":{"id":"` + service + `","name":"API","projectId":"` + project + `"},"source":{"image":null,"repo":"Org/Repo"}}`

func envNode(instances string) string {
	return `{"id":"` + environment + `","name":"Staging","projectId":"` + project + `","canAccess":true,"isEphemeral":false,"serviceInstances":` + instances + `}`
}
func projectNode(envs string) string {
	return `{"id":"` + project + `","name":"App","workspaceId":"` + workspace + `","environments":` + envs + `}`
}
func projectsReply(page string) string { return `{"data":{"projects":` + page + `}}` }

func TestRailwayTargetsNestedPages(t *testing.T) {
	const second = "66666666-6666-4444-8888-666666666666"
	calls := 0
	c := railwayReaderTest(t, func(query string, vars map[string]string) string {
		calls++
		switch calls {
		case 1:
			return strings.Replace(accessReply, `"}]`, `"},{"id":"`+second+`"}]`, 1)
		case 2:
			if query == railwayProjectsQuery && vars["workspaceId"] == workspace && len(vars) == 1 {
				return projectsReply(railPage("projects-next", strings.Replace(projectNode(railPage("")), project, deployID, 1)))
			}
		case 3:
			if query == railwayProjectsQuery && vars["after"] == "projects-next" && vars["workspaceId"] == workspace {
				other := strings.Replace(envNode(railPage("")), "Staging", "Production", 1)
				return projectsReply(railPage("", projectNode(railPage("env-next", strings.Replace(other, environment, deployID, 1)))))
			}
		case 4:
			if query == railwayEnvsQuery && vars["projectId"] == project && vars["after"] == "env-next" {
				other := strings.ReplaceAll(strings.Replace(instanceNode, "Org/Repo", "other/repo", 1), service, deployID)
				return `{"data":{"environments":` + railPage("", envNode(railPage("service-next", other))) + `}}`
			}
		case 5:
			if query == railwayServicesQuery && vars["id"] == environment && vars["instanceAfter"] == "service-next" {
				return `{"data":{"environment":` + envNode(railPage("", instanceNode, instanceNode)) + `}}`
			}
		case 6:
			if query == railwayProjectsQuery && vars["workspaceId"] == second && len(vars) == 1 {
				return projectsReply(railPage(""))
			}
		}
		t.Fatal("unexpected page request", calls, query, vars)
		return ""
	})
	got, err := c.RailwayTargets(t.Context())
	want := RailwayTarget{Project: project, Environment: environment, Service: service, ProjectName: "App", EnvironmentName: "Staging", ServiceName: "API"}
	if err != nil || len(got) != 1 || got[0] != want || calls != 6 {
		t.Fatal(got, err, calls)
	}
	payload, _ := json.Marshal(got)
	if strings.Contains(string(payload), workspace) || !strings.Contains(string(payload), `"environmentName":"Staging"`) {
		t.Fatal(string(payload))
	}
}

func TestRailwayTargetsRejectUnrelatedServices(t *testing.T) {
	page := projectsReply(railPage("", projectNode(railPage("", envNode(railPage("", instanceNode))))))
	prod := strings.Replace(page, "Staging", "Production", 1)
	for _, tc := range []struct{ from, to string }{
		{"Org/Repo", "other/repo"}, {`"image":null`, `"image":"redis"`},
		{`"canAccess":true`, `"canAccess":false`}, {"Staging", "Production"}, {"Staging", "review-1"},
		{"API", "<bad>"}, {`"serviceId":"` + service, `"serviceId":"` + deployID},
		{`"environmentId":"` + environment, `"environmentId":"` + deployID},
		{`"name":"API","projectId":"` + project, `"name":"API","projectId":"` + deployID},
		{`"serviceId":`, `"deletedAt":"now","serviceId":`},
		{`"name":"App"`, `"deletedAt":"now","name":"App"`},
		{`"name":"API"`, `"deletedAt":"now","name":"API"`},
		{`"name":"Staging"`, `"deletedAt":"now","name":"Staging"`},
	} {
		reply := strings.Replace(page, tc.from, tc.to, 1)
		c := railwayReaderTest(t, func(query string, _ map[string]string) string {
			if query == railwayProjectsQuery {
				return reply
			}
			return accessReply
		})
		if got, err := c.RailwayTargets(t.Context()); err != nil || got == nil || len(got) != 0 {
			t.Fatal(tc, got, err)
		}
	}
	for _, reply := range []string{prod, strings.Replace(prod, `"isEphemeral":false`, `"isEphemeral":true`, 1), strings.Replace(prod, `"isEphemeral":false,`, "", 1)} {
		c := railwayReaderTest(t, func(query string, _ map[string]string) string {
			if query == railwayProjectsQuery {
				return reply
			}
			return accessReply
		})
		c.Target.Stage = "production"
		if got, err := c.RailwayTargets(t.Context()); err != nil || (len(got) == 1) != (reply == prod) {
			t.Fatal(got, err)
		}
	}
}

func TestRailwayDiscoveryRejectsIncompleteResults(t *testing.T) {
	p := projectNode(railPage("", envNode(railPage("", instanceNode))))
	for _, mode := range []string{"limit", "loop", "error", "truncated", "workspace", "credential", "cursor"} {
		calls := 0
		c := railwayReaderTest(t, func(query string, _ map[string]string) string {
			if query != railwayProjectsQuery {
				return accessReply
			}
			calls++
			if calls > railwayMaxPages {
				t.Fatal("request budget exceeded")
			}
			if calls == 1 {
				return projectsReply(railPage("a", p))
			}
			switch mode {
			case "limit":
				return projectsReply(railPage(fmt.Sprint(calls), p))
			case "loop":
				return projectsReply(railPage("a", p))
			case "error":
				return `{"errors":[{"message":"` + token + `"}],"data":null}`
			case "truncated":
				return projectsReply(`{"edges":[]}`)
			case "workspace":
				return projectsReply(railPage("", strings.Replace(p, workspace, deployID, 1)))
			case "cursor":
				return projectsReply(railPage(token, p))
			default:
				return projectsReply(railPage("", strings.Replace(p, "App", token, 1)))
			}
		})
		if got, err := c.RailwayTargets(t.Context()); err == nil || got != nil || strings.Contains(err.Error(), token) || mode == "limit" && !errors.Is(err, errRailwayLimit) {
			t.Fatal(mode, got, err)
		}
	}
}

func TestRailwayReadValidation(t *testing.T) {
	base := railwayReaderTest(t, func(string, map[string]string) string { t.Fatal("unexpected provider call"); return "" })
	for _, bad := range []func(*Client){
		func(c *Client) { c.Target.Forge = "gitlab" }, func(c *Client) { c.Target.Repository = "org/r?key=private" },
		func(c *Client) { c.Target.Stage = "qa" }, func(c *Client) { c.Target.Provider = "render" }, func(c *Client) { c.Token = "bad\nheader" },
	} {
		c := base
		bad(&c)
		if _, err := c.RailwayTargets(t.Context()); err == nil {
			t.Fatal("accepted invalid target")
		}
		if (c.Target.Provider != "railway" || c.Token != token) && c.CheckRailwayAccess(t.Context()) == nil {
			t.Fatal("accepted invalid access")
		}
	}
}

func TestRailwayDeploymentFinalAuthorization(t *testing.T) {
	for _, mode := range []string{"revoke", "cancel", "mismatch", "ok"} {
		ctx, cancel := context.WithCancel(t.Context())
		var events []string
		c := offline(t, railway(), func(_ *http.Request, body string) string {
			if strings.Contains(body, "mutation") {
				events = append(events, "write")
				return `{"data":{"serviceInstanceDeployV2":"` + deployID + `"}}`
			}
			events = append(events, "read")
			if mode == "mismatch" {
				return railwayResponse("Production")
			}
			return railwayResponse("test")
		})
		c.BeforeRailwayDeploy = func() error {
			events = append(events, "guard")
			if mode == "revoke" {
				return errors.New("revoked")
			}
			if mode == "cancel" {
				cancel()
			}
			return nil
		}
		if _, err := json.Marshal(c); err != nil {
			t.Fatal(err)
		}
		info, err := c.Deploy(ctx, sha)
		cancel()
		want := "read,guard"
		if mode == "mismatch" {
			want = "read"
		}
		if mode == "ok" {
			want += ",write"
		}
		var pre PreflightError
		if strings.Join(events, ",") != want || mode == "ok" && (err != nil || info.ID != deployID) || mode != "ok" && (!errors.As(err, &pre) || info.ID != "") {
			t.Fatal(mode, events, info, err)
		}
	}
}
