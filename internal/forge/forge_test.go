package forge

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

const (
	gh         = "https://api.github.com/repos/acme/repo"
	gl         = "https://gitlab.com/api/v4/projects/acme%2Fcloud%2Frepo"
	branch     = "agentmux/job-3"
	old        = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	next       = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	other      = "cccccccccccccccccccccccccccccccccccccccc"
	initial    = "dddddddddddddddddddddddddddddddddddddddd"
	ghMeta     = `{"id":3,"full_name":"acme/repo","default_branch":"main"}`
	glMeta     = `{"id":3,"path_with_namespace":"acme/cloud/repo","default_branch":"main"}`
	ghTree     = `{"sha":"` + other + `","truncated":false,"tree":[{"path":"file","mode":"100644","type":"blob","sha":"` + initial + `"}]}`
	glTree     = `[{"path":"file","mode":"100644","type":"blob","id":"` + initial + `"}]`
	ghBlob     = `{"sha":"` + initial + `","size":3,"encoding":"base64","content":"b2xk"}`
	glBlob     = `{"file_path":"file","commit_id":"` + old + `","last_commit_id":"` + other + `","blob_id":"` + initial + `","size":3,"encoding":"base64","content":"b2xk"}`
	ghResponse = `{"data":{"createCommitOnBranch":{"commit":{"oid":"` + next + `","parents":{"totalCount":1,"nodes":[{"oid":"` + old + `"}]}}}}}`
	glResponse = `{"id":"` + next + `","parent_ids":["` + old + `"]}`
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type exchange struct {
	url, body, result string
	code              int
}

func get(url, result string) exchange        { return exchange{url, "", result, 200} }
func post(url, body, result string) exchange { return exchange{url, body, result, 201} }

// Offline fixtures assert exact URL, verb, auth placement, payload, number
// of writes and order. Tests never consult live credentials or dial a host.
func fake(t *testing.T, provider string, steps ...exchange) Client {
	t.Helper()
	const secret = "REPO-TOKEN-DO-NOT-LOG"
	repo, header, auth := "acme/repo", "Authorization", "Bearer "+secret
	if provider == "gitlab" {
		repo, header, auth = "acme/cloud/repo", "PRIVATE-TOKEN", secret
	}
	t.Cleanup(func() {
		if len(steps) > 0 {
			t.Errorf("missing %d calls, next: %s", len(steps), steps[0].url)
		}
	})
	rt := transport(func(req *http.Request) (*http.Response, error) {
		if len(steps) == 0 {
			t.Fatalf("extra call %s %s", req.Method, req.URL)
		}
		step := steps[0]
		steps = steps[1:]
		method := "GET"
		if step.body != "" {
			method = "POST"
		}
		if req.Header.Get(header) != auth || req.URL.String() != step.url || req.Method != method {
			t.Fatalf("got %s %s, expected authenticated %s %s", req.Method, req.URL, method, step.url)
		}
		if step.body != "" {
			var got, want map[string]any
			if err := json.NewDecoder(req.Body).Decode(&got); err != nil {
				t.Fatal(err)
			}
			_ = req.Body.Close()
			if err := json.Unmarshal([]byte(step.body), &want); err != nil {
				t.Fatal(err)
			}
			if req.URL.Path == "/graphql" {
				query, _ := got["query"].(string)
				if !strings.Contains(query, "createCommitOnBranch") || strings.Contains(query, secret) {
					t.Fatalf("unexpected mutation %q", query)
				}
				delete(got, "query")
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("wrong payload: %#v, want %#v", got, want)
			}
		}
		return &http.Response{StatusCode: step.code, Body: io.NopCloser(strings.NewReader(step.result))}, nil
	})
	return Client{Provider: provider, Repository: repo, Token: secret, client: &http.Client{Transport: rt}}
}

func ghBranch(sha string) exchange {
	return get(gh+"/branches/agentmux%2Fjob-3", `{"name":"`+branch+`","commit":{"sha":"`+sha+`"}}`)
}
func glBranch(sha string) exchange {
	return get(gl+"/repository/branches/agentmux%2Fjob-3", `{"name":"`+branch+`","commit":{"id":"`+sha+`"}}`)
}
func ghCommitTree() exchange {
	return get(gh+"/git/commits/"+old, `{"sha":"`+old+`","tree":{"sha":"`+other+`"}}`)
}
func ghReadTree(tree string) exchange { return get(gh+"/git/trees/"+other, tree) }
func glReadTree(dir, tree string) exchange {
	return get(gl+"/repository/tree?page=1&path="+dir+"&per_page=100&ref="+old, tree)
}
func glReadFile() exchange { return get(gl+"/repository/files/file?ref="+old, glBlob) }

func TestGitHubSingleCommit(t *testing.T) {
	c := fake(t, "github",
		get(gh, ghMeta),
		ghCommitTree(), ghReadTree(ghTree), get(gh+"/git/blobs/"+initial, ghBlob),
		ghCommitTree(), ghReadTree(ghTree),
		post(gh+"/git/refs", `{"ref":"refs/heads/`+branch+`","sha":"`+old+`"}`, `{"ref":"refs/heads/`+branch+`","object":{"sha":"`+old+`"}}`),
		ghBranch(old),
		post("https://api.github.com/graphql", `{"variables":{"input":{
    "branch":{"repositoryNameWithOwner":"acme/repo","branchName":"`+branch+`"},
    "expectedHeadOid":"`+old+`","message":{"headline":"Fix","body":"Details"},
    "fileChanges":{"deletions":[{"path":"file"}],"additions":[{"path":"pkg/new","contents":"bmV3"}]}
  }}}`, ghResponse),
		ghBranch(next))
	sha, err := c.Commit(t.Context(), branch, old, "Fix\nDetails", []File{{Path: "file"}, {Path: "pkg/new", Exists: true, Content: "new"}}, true)
	if err != nil || sha != next {
		t.Fatalf("commit %q: %v", sha, err)
	}
}

func TestGitLabSingleCommitAndRevision(t *testing.T) {
	first := fake(t, "gitlab",
		get(gl, glMeta),
		glReadTree("", glTree), glReadFile(),
		glReadTree("", glTree),
		post(gl+"/repository/branches", `{"branch":"`+branch+`","ref":"`+old+`"}`, glBranch(old).result),
		glBranch(old),
		post(gl+"/repository/commits", `{"branch":"`+branch+`","commit_message":"Fix","actions":[
   {"action":"update","file_path":"file","last_commit_id":"`+other+`","encoding":"base64","content":"bmV3"},
   {"action":"create","file_path":"pkg/new","encoding":"base64","content":"bmV3"}
  ]}`, glResponse),
		glBranch(next))
	sha, err := first.Commit(t.Context(), branch, old, "Fix", []File{{Path: "file", Content: "new", Exists: true}, {Path: "pkg/new", Content: "new", Exists: true}}, true)
	if err != nil || sha != next {
		t.Fatalf("commit %q: %v", sha, err)
	}
	revision := fake(t, "gitlab",
		get(gl, glMeta),
		get(gl+"/repository/tree?page=1&path=&per_page=100&ref="+next, glTree),
		get(gl+"/repository/files/file?ref="+next, strings.NewReplacer(old, next, other, next, "b2xk", "bmV3").Replace(glBlob)),
		glBranch(next),
		post(gl+"/repository/commits", `{"branch":"`+branch+`","commit_message":"Remove","actions":[
   {"action":"delete","file_path":"file","last_commit_id":"`+next+`"}
  ]}`, `{"id":"`+other+`","parent_ids":["`+next+`"]}`),
		glBranch(other))
	sha, err = revision.Commit(t.Context(), branch, next, "Remove", []File{{Path: "file"}}, false)
	if err != nil || sha != other {
		t.Fatalf("revision %q: %v", sha, err)
	}
}

func TestConflictAndCredentialHandling(t *testing.T) {
	const payload = `{"branch":"` + branch + `","commit_message":"Fix","actions":[{"action":"create","file_path":"add","encoding":"base64","content":""}]}`
	for _, tt := range []struct {
		name  string
		first bool
		steps []exchange
	}{
		{"default branch", false, []exchange{get(gl, strings.Replace(glMeta, "main", branch, 1))}},
		{"existing branch", true, []exchange{get(gl, glMeta), glReadTree("", glTree),
			{gl + "/repository/branches", `{"branch":"` + branch + `","ref":"` + old + `"}`, "REPO-TOKEN-DO-NOT-LOG", 409}}},
		{"external change", false, []exchange{get(gl, glMeta), glReadTree("", glTree), glBranch(other)}},
		{"racing parent", false, []exchange{get(gl, glMeta), glReadTree("", glTree), glBranch(old),
			post(gl+"/repository/commits", payload, strings.Replace(glResponse, old, other, 1))}},
		{"post-commit race", false, []exchange{get(gl, glMeta), glReadTree("", glTree), glBranch(old),
			post(gl+"/repository/commits", payload, glResponse), glBranch(other)}},
		{"unknown write outcome", false, []exchange{get(gl, glMeta), glReadTree("", glTree), glBranch(old),
			{gl + "/repository/commits", payload, "REPO-TOKEN-DO-NOT-LOG", 503}}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			c := fake(t, "gitlab", tt.steps...)
			if sha, err := c.Commit(t.Context(), branch, old, "Fix", []File{{Path: "add", Exists: true}}, tt.first); sha != "" || err == nil || strings.Contains(err.Error(), "REPO-TOKEN") {
				t.Fatalf("got unexpected result %q / %v", sha, err)
			}
		})
	}
	c := fake(t, "github", get(gh, ghMeta), ghCommitTree(), ghReadTree(ghTree), ghBranch(old),
		post("https://api.github.com/graphql", `{"variables":{"input":{
    "branch":{"repositoryNameWithOwner":"acme/repo","branchName":"`+branch+`"},
    "expectedHeadOid":"`+old+`","message":{"headline":"Fix","body":""},
    "fileChanges":{"deletions":[],"additions":[{"path":"add","contents":""}]}
  }}}`, `{"errors":[{"message":"REPO-TOKEN-DO-NOT-LOG"}]}`))
	if _, err := c.Commit(t.Context(), branch, old, "Fix", []File{{Path: "add", Exists: true}}, false); err == nil || strings.Contains(err.Error(), "REPO-TOKEN") {
		t.Fatalf("GraphQL failure exposed: %v", err)
	}
}

func TestReadSafety(t *testing.T) {
	c := fake(t, "github", ghCommitTree(), ghReadTree(ghTree), get(gh+"/git/blobs/"+initial, ghBlob))
	if f, err := c.Read(t.Context(), old, "file"); err != nil || !f.Exists || f.Content != "old" || f.Path != "file" {
		t.Fatalf("read %+v: %v", f, err)
	}
	c = fake(t, "gitlab", glReadTree("", `[{"path":"dir","mode":"040000","type":"tree","id":"`+other+`"}]`),
		glReadTree("dir", strings.Replace(glTree, `"file"`, `"dir/file"`, 1)),
		get(gl+"/repository/files/dir%2Ffile?ref="+old, strings.Replace(glBlob, `"file"`, `"dir/file"`, 1)))
	if f, err := c.Read(t.Context(), old, "dir/file"); err != nil || !f.Exists || f.Content != "old" || f.Path != "dir/file" {
		t.Fatalf("read %+v: %v", f, err)
	}
	c = fake(t, "gitlab", glReadTree("", glTree))
	if f, err := c.Read(t.Context(), old, "new"); err != nil || f.Exists || f.Path != "new" {
		t.Fatalf("absent %+v: %v", f, err)
	}
	for _, c := range []Client{
		fake(t, "github", ghCommitTree(), ghReadTree(strings.Replace(ghTree, "100644", "120000", 1))),
		fake(t, "github", ghCommitTree(), ghReadTree(strings.Replace(ghTree, "false", "true", 1))),
		fake(t, "github", ghCommitTree(), ghReadTree(ghTree), get(gh+"/git/blobs/"+initial, strings.Replace(ghBlob, "b2xk", "AAAB", 1))),
		fake(t, "gitlab", glReadTree("", strings.Replace(glTree, "100644", "120000", 1))),
		fake(t, "gitlab", glReadTree("", glTree), get(glReadFile().url, strings.Replace(glBlob, old, next, 1))),
		fake(t, "gitlab", glReadTree("", glTree), exchange{url: glReadFile().url, result: "not found", code: 404}),
	} {
		if _, err := c.Read(t.Context(), old, "file"); err == nil {
			t.Fatal("allowed unsafe read")
		}
	}
}

func TestLocalValidation(t *testing.T) {
	if Validate("gitlab", "group/sub/project", "releases/3.4") != nil || Validate("github", "org/repo", "main") != nil {
		t.Fatal("valid target rejected")
	}
	for _, tt := range [][3]string{
		{"gitlab", "group/../repo", "main"}, {"github", "org/repo/extra", "main"}, {"github", "https://evil.com/x", "main"}, {"gitea", "foo/bar", "main"}, {"github", "org/repo", "agentmux/foo"}, {"gitlab", "org/repo", "main..secret"}, {"gitlab", "org/repo", "a/.b"}, {"gitlab", "org/repo", "a.lock"},
	} {
		if Validate(tt[0], tt[1], tt[2]) == nil {
			t.Fatalf("accepted %v", tt)
		}
	}
	c := fake(t, "github")
	for _, p := range []string{"a/../secret", "foo/.git/config", "", "/var/foo", "a\\\\b", ".", "../secrets", "a//b", "dir/", "a\nb"} {
		if _, err := c.Read(t.Context(), old, p); err == nil {
			t.Fatalf("allowed file %q", p)
		}
	}
	for _, files := range [][]File{
		{}, {{Path: "one"}, {Path: "one"}}, {{Path: "dir"}, {Path: "dir/file"}}, {{Path: "n", Content: "bad\x00", Exists: true}}, {{Path: "n", Content: strings.Repeat("a", maxFile+1), Exists: true}},
	} {
		if _, err := c.Commit(t.Context(), branch, old, "Edit", files, true); err == nil {
			t.Fatal("unsafe changes")
		}
	}
	if _, err := c.Commit(t.Context(), "main", old, "Edit", []File{{Path: "file"}}, false); err == nil {
		t.Fatal("allowed main")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	c.client.Transport = transport(func(r *http.Request) (*http.Response, error) { return nil, r.Context().Err() })
	if _, err := c.Head(ctx, "main"); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled %v", err)
	}
}
