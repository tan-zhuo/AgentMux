package forge

import (
	"strings"
	"testing"
)

func TestProposals(t *testing.T) {
	const pr = `{"number":7,"state":"open","merged":false,"head":{"ref":"` + branch + `","sha":"` + next + `","repo":{"full_name":"acme/repo"}},"base":{"ref":"main","repo":{"full_name":"acme/repo"}}}`
	const mr = `{"iid":7,"state":"opened","source_branch":"` + branch + `","target_branch":"main","project_id":3,"source_project_id":3,"target_project_id":3,"sha":"` + next + `"}`
	for _, tt := range []struct {
		provider, api, url, body, response string
		metadata                           []exchange
		changes                            []struct {
			from, to string
			closed   bool
		}
	}{
		{"github", gh + "/pulls", "https://github.com/acme/repo/pull/7", `{"head":"` + branch + `","base":"main","title":"Test","body":"Body"}`, pr, nil,
			[]struct {
				from, to string
				closed   bool
			}{
				{"open", "closed", true}, {"false", "true", true}, {branch, "agentmux/other", false}, {"main", "dev", false}, {"acme/repo", "fork/repo", false}, {`"number":7`, `"number":8`, false},
			}},
		{"gitlab", gl + "/merge_requests", "https://gitlab.com/acme/cloud/repo/-/merge_requests/7", `{"source_branch":"` + branch + `","target_branch":"main","title":"Test","description":"Body"}`, mr, []exchange{get(gl, glMeta)},
			[]struct {
				from, to string
				closed   bool
			}{
				{"opened", "closed", true}, {"opened", "merged", true}, {branch, "agentmux/other", false}, {"main", "dev", false}, {`"source_project_id":3`, `"source_project_id":4`, false}, {`"iid":7`, `"iid":8`, false},
			}},
	} {
		t.Run(tt.provider, func(t *testing.T) {
			c := fake(t, tt.provider, append(tt.metadata, post(tt.api, tt.body, tt.response))...)
			want := Request{Number: 7, URL: tt.url, Head: next, Open: true}
			if result, err := c.Open(t.Context(), branch, "main", "Test", "Body"); result != want || err != nil {
				t.Fatalf("open %+v: %v", result, err)
			}
			check := func(response string) (Request, error) {
				c := fake(t, tt.provider, append(tt.metadata, get(tt.api+"/7", response))...)
				return c.Check(t.Context(), 7, branch, "main")
			}
			want.Head = other
			if result, err := check(strings.Replace(tt.response, next, other, 1)); result != want || err != nil {
				t.Fatalf("check %+v: %v", result, err)
			}
			for _, change := range tt.changes {
				result, err := check(strings.Replace(tt.response, change.from, change.to, 1))
				if result.Open || (err == nil) != change.closed {
					t.Errorf("incorrect handling of %+v: %+v, %v", change, result, err)
				}
			}
		})
	}
	c := fake(t, "gitlab", get(gl, glMeta), post(gl+"/merge_requests", `{"source_branch":"`+branch+`","target_branch":"main","title":"Test","description":"Body"}`, strings.Replace(mr, next, "", 1)),
		get(gl, glMeta), get(gl+"/merge_requests/7", mr))
	if result, err := c.Open(t.Context(), branch, "main", "Test", "Body"); err != nil || result.Head != next {
		t.Fatalf("pending MR SHA %+v: %v", result, err)
	}
}

func TestGitHubChecks(t *testing.T) {
	const none = `{"sha":"` + next + `","total_count":0,"state":"pending","statuses":[]}`
	const status = `{"sha":"` + next + `","total_count":1,"state":"success","statuses":[{"state":"success"}]}`
	const empty = `{"total_count":0,"check_runs":[]}`
	const runs = `{"total_count":1,"check_runs":[{"head_sha":"` + next + `","status":"completed","conclusion":"success"}]}`
	const root = gh + "/commits/" + next
	for _, tt := range []struct{ status, runs, want string }{
		{none, empty, "missing"}, {status, empty, "success"}, {none, runs, "success"},
		{strings.ReplaceAll(status, "success", "failure"), "", "failed"},
		{status, strings.Replace(runs, "success", "timed_out", 1), "failed"},
		{status, strings.Replace(runs, "success", "skipped", 1), "pending"},
		{status, strings.Replace(runs, "success", "unknown", 1), "pending"},
		{status, strings.Replace(runs, "completed", "in_progress", 1), "pending"},
		{status, strings.Replace(runs, ":1", ":2", 1), "pending"},
		{status, strings.Replace(runs, next, old, 1), ""},
		{strings.Replace(status, next, old, 1), "", ""},
	} {
		steps := []exchange{get(root+"/status", tt.status)}
		if tt.runs != "" {
			steps = append(steps, get(root+"/check-runs", tt.runs))
		}
		c := fake(t, "github", steps...)
		got, err := c.Checks(t.Context(), next)
		if got != tt.want || (err != nil) != (tt.want == "") {
			t.Errorf("%+v: %v, %v", tt, got, err)
		}
	}
}
func TestGitLabChecks(t *testing.T) {
	const success = `{"id":"` + next + `","status":"success","last_pipeline":{"sha":"` + next + `","status":"success"}}`
	for _, tt := range []struct{ response, want string }{
		{success, "success"},
		{`{"id":"` + next + `","last_pipeline":null}`, "missing"},
		{strings.Replace(success, "success", "failed", 1), "failed"},
		{strings.ReplaceAll(success, "success", "canceled"), "failed"},
		{strings.ReplaceAll(success, "success", "running"), "pending"},
		{strings.ReplaceAll(success, "success", "unknown"), "pending"},
		{strings.Replace(success, `"sha":"`+next, `"sha":"`+old, 1), ""},
	} {
		c := fake(t, "gitlab", get(gl+"/repository/commits/"+next, tt.response))
		got, err := c.Checks(t.Context(), next)
		if got != tt.want || (err != nil) != (tt.want == "") {
			t.Errorf("%+v: %v, %v", tt, got, err)
		}
	}
}
