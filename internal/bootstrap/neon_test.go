package bootstrap

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

const (
	neonTestID   = "shiny-wind-028834"
	neonTestURI  = "postgresql://app_owner:test%25secret@ep-stone-pooler.us-east-2.aws.neon.tech/app?sslmode=require&channel_binding=require"
	neonTestRoot = "/projects/" + neonTestID
)

func neonFixture(stage string) Neon {
	return Neon{Marker: dataTestMarker, Token: dataTestToken, Org: "org-snow", Region: "aws-us-east-2", Stage: stage, Name: "shop-" + stage + "-" + dataTestMarker[:12]}
}

func projectFixture(n Neon) string {
	return `{"id":"` + neonTestID + `","org_id":"org-snow","name":"` + n.Name + `","region_id":"aws-us-east-2","store_passwords":true}`
}

func TestNeonIndependentProjectCreation(t *testing.T) {
	for _, stage := range []string{"test", "production"} {
		t.Run(stage, func(t *testing.T) {
			n := neonFixture(stage)
			writes := 0
			n.client = mockData(t, neonRoot, func(method, path, body string) (int, string) {
				switch method + " " + path {
				case "GET /organizations/org-snow":
					return 200, `{"id":"org-snow"}`
				case "GET /regions?org_id=org-snow":
					return 200, `{"regions":[{"region_id":"aws-us-east-2"}]}`
				case "GET /projects?limit=100&org_id=org-snow&search=" + n.Name:
					if writes > 0 {
						return 200, `{"projects":[` + projectFixture(n) + `]}`
					}
					return 200, `{"projects":[]}`
				case "POST /projects":
					writes++
					var data struct {
						Project struct {
							neonProject
							Branch struct {
								Name        string
								Database    string `json:"database_name"`
								Role        string `json:"role_name"`
								Annotations map[string]string
							}
							Settings map[string]float64 `json:"default_endpoint_settings"`
						}
					}
					if err := json.Unmarshal([]byte(body), &data); err != nil {
						t.Fatal(err)
					}
					p := data.Project
					if p.Org != n.Org || p.Name != n.Name || p.Region != n.Region || !p.Passwords || p.Branch.Name != stage || p.Branch.Database != "app" || p.Branch.Role != "app_owner" ||
						p.Branch.Annotations["agentmux-request"] != n.Marker || p.Branch.Annotations["agentmux-project"] != n.Name || p.Branch.Annotations["agentmux-stage"] != stage ||
						p.Settings["autoscaling_limit_max_cu"] != 0.25 || p.Settings["autoscaling_limit_min_cu"] != 0.25 || p.Settings["suspend_timeout_seconds"] != 300 {
						t.Fatal("wrong project scope or cost settings")
					}
					return 201, `{"project":` + projectFixture(n) + `,"connection_uris":[{"connection_uri":"secret"}]}`
				}
				t.Fatal(method, path)
				return 0, ""
			})
			if err := n.Check(t.Context()); err != nil || writes != 0 {
				t.Fatal("preflight", err)
			}
			db, err := n.Create(t.Context())
			if err != nil || db.ID != neonTestID || db.Name != n.Name || db.Ready || db.URI != "" || writes != 1 {
				t.Fatal("creation did not return only a receipt", err)
			}
			if _, err = n.Create(t.Context()); !errors.Is(err, errNeonCollision) || writes != 1 {
				t.Fatal("duplicate creation", err)
			}
		})
	}
}

func TestNeonPreflightFailsClosed(t *testing.T) {
	for _, bad := range []string{`{}`, `{"projects":[],"pagination":{"cursor":"next"}}`, `{"projects":[],"unavailable_project_ids":["project-1"]}`, `{"projects":[{"id":"p","org_id":"wrong","name":"other"}]}`} {
		n := neonFixture("test")
		n.client = mockData(t, neonRoot, func(method, path, _ string) (int, string) {
			if method != "GET" {
				t.Fatal("attempted creation with incomplete scope")
			}
			switch path {
			case "/organizations/org-snow":
				return 200, `{"id":"org-snow"}`
			case "/regions?org_id=org-snow":
				return 200, `{"regions":[{"region_id":"aws-us-east-2"}]}`
			default:
				return 200, bad
			}
		})
		if _, err := n.Create(t.Context()); err == nil {
			t.Fatal("accepted incomplete project search")
		}
	}
	n := neonFixture("test")
	for _, change := range []func(*Neon){
		func(v *Neon) { v.Org = "../other" }, func(v *Neon) { v.Marker = "" }, func(v *Neon) { v.Name = "unrelated" }, func(v *Neon) { v.Region = "aws-private?secret" }, func(v *Neon) { v.Stage = "production" }, func(v *Neon) { v.Token += "\n" },
	} {
		v := n
		change(&v)
		if v.Validate() == nil {
			t.Fatal("invalid scope accepted")
		}
	}
}

// Branch annotations identify the exact setup request even when an earlier
// create timed out and its project ID could not be checkpointed.
func TestNeonReadOnlyRecovery(t *testing.T) {
	for _, tc := range []struct {
		label, from, to string
		pending, fail   bool
	}{
		{"match", "", "", false, false},
		{"pending", `"finished"`, `"running"`, true, false},
		{"failed", `"finished"`, `"failed"`, false, true},
		{"org", "org-snow", "other", false, true},
		{"scope", dataTestMarker, "wrong-request", false, true},
		{"disabled", `"disabled":false`, `"disabled":true`, false, true},
		{"larger compute", `"autoscaling_limit_max_cu":0.25`, `"autoscaling_limit_max_cu":2`, false, true},
		{"never suspend", `"suspend_timeout_seconds":300`, `"suspend_timeout_seconds":-1`, false, true},
		{"role", `"owner_name":"app_owner"`, `"owner_name":"wrong"`, false, true},
		{"database", `"name":"app"`, `"name":"wrong"`, false, true},
		{"pooler", "ep-stone-pooler", "ep-foreign-pooler", false, true},
		{"tls", "sslmode=require", "sslmode=disable", false, true},
		{"duplicate", "sslmode=require", "sslmode=require&sslmode=disable", false, true},
		{"override", "sslmode=require", "sslmode=require&host=other.example.com", false, true},
	} {
		t.Run(tc.label, func(t *testing.T) {
			n := neonFixture("test")
			payloads := map[string]string{
				"/projects?limit=100&org_id=org-snow&search=" + n.Name: `{"projects":[` + projectFixture(n) + `]}`,
				neonTestRoot:                                      `{"project":` + projectFixture(n) + `}`,
				neonTestRoot + "/branches":                        `{"branches":[{"id":"br-frost","project_id":"` + neonTestID + `","name":"test","default":true,"current_state":"ready"}],"annotations":{"br-frost":{"object":{"type":"console/branch","id":"br-frost"},"value":{"agentmux-project":"` + n.Name + `","agentmux-stage":"test","agentmux-request":"` + dataTestMarker + `"}}}}`,
				neonTestRoot + "/operations":                      `{"operations":[{"project_id":"` + neonTestID + `","status":"finished"}]}`,
				neonTestRoot + "/endpoints":                       `{"endpoints":[{"id":"ep-stone","host":"ep-stone.us-east-2.aws.neon.tech","type":"read_write","project_id":"` + neonTestID + `","branch_id":"br-frost","region_id":"aws-us-east-2","current_state":"idle","disabled":false,"autoscaling_limit_max_cu":0.25,"suspend_timeout_seconds":300}]}`,
				neonTestRoot + "/branches/br-frost/databases/app": `{"database":{"name":"app","owner_name":"app_owner","branch_id":"br-frost"}}`,
				neonTestRoot + "/connection_uri?branch_id=br-frost&database_name=app&endpoint_id=ep-stone&pooled=true&role_name=app_owner": `{"uri":"` + neonTestURI + `"}`,
			}
			n.client = mockData(t, neonRoot, func(method, path, _ string) (int, string) {
				raw, ok := payloads[path]
				if !ok || method != "GET" {
					t.Fatal("unexpected request", method, path)
				}
				return 200, strings.ReplaceAll(raw, tc.from, tc.to)
			})
			for _, id := range []string{"", neonTestID} {
				db, err := n.Inspect(t.Context(), id)
				if (err != nil) != tc.fail || db.Ready != (!tc.fail && !tc.pending) || !tc.fail && db.ID != neonTestID || db.Ready && db.URI != neonTestURI || !db.Ready && db.URI != "" {
					t.Fatal("incorrect state or secret", err)
				}
				b, err := json.Marshal([]any{db, n})
				if err != nil || strings.Contains(string(b), "secret") || strings.Contains(string(b), dataTestToken) || strings.Contains(string(b), dataTestMarker) {
					t.Fatal("private output in receipt")
				}
			}
		})
	}
}
