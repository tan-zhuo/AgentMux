package bootstrap

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

const (
	gitTestToken   = "do-not-return-this-token"
	gitTestRequest = "b71369fc-df81-4d9a-8e8b-62510b66d986"
	gitRootSHA     = "1111111111111111111111111111111111111111"
	gitNextSHA     = "2222222222222222222222222222222222222222"
	gitTreeSHA     = "3333333333333333333333333333333333333333"
	gitIndexSHA    = "4444444444444444444444444444444444444444"
)

type gitRT func(*http.Request) (*http.Response, error)

func (f gitRT) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type gitFake struct {
	Git
	t                               *testing.T
	root, path, create              string
	user, meta, init, staging, next string
	exists, extra                   bool
	writes, loseAt                  int
	badPreview                      bool
}

func newGitFake(t *testing.T, provider string) *gitFake {
	t.Helper()
	f := &gitFake{Git: Git{Provider: provider, Token: gitTestToken}, t: t, init: gitRootSHA, next: gitNextSHA}
	marker := gitMarker(gitTestRequest)
	if provider == "github" {
		f.Repository = "acme/site"
		f.root, f.path, f.create = "https://api.github.com", "/repos/acme/site", "/user/repos"
		f.user = `{"id":33,"login":"acme"}`
		f.meta = `{"id":42,"full_name":"acme/site","default_branch":"main","owner":{"id":33,"login":"acme"},"private":true,"visibility":"private","description":"` + marker + `"}`
	} else {
		f.Repository = "acme/tools/site"
		f.root, f.path, f.create = "https://gitlab.com/api/v4", "/projects/acme%2Ftools%2Fsite", "/projects"
		f.user = `{"id":1,"username":"operator"}`
		f.meta = `{"id":42,"path_with_namespace":"acme/tools/site","default_branch":"main","namespace":{"id":33,"full_path":"acme/tools"},"visibility":"private","description":"` + marker + `"}`
	}
	f.client = &http.Client{Transport: gitRT(f.request)}
	return f
}

func gitResponse(code int, text string) (*http.Response, error) {
	return &http.Response{StatusCode: code, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(text))}, nil
}

// Exercise the actual HTTP adapter including path escaping, headers, scope,
// release branch separation and the shape of every write. No DNS or network.
func (f *gitFake) request(r *http.Request) (*http.Response, error) {
	t := f.t
	t.Helper()
	path, ok := strings.CutPrefix(r.URL.String(), f.root)
	if !ok || r.URL.User != nil || strings.Contains(path, gitTestToken) {
		t.Fatal("wrong endpoint", path)
	}
	a, b := r.Header.Get("Authorization"), r.Header.Get("PRIVATE-TOKEN")
	if f.Provider == "github" && (a != "Bearer "+gitTestToken || b != "") || f.Provider == "gitlab" && (b != gitTestToken || a != "") {
		t.Fatal("credential placement")
	}
	gh := f.Provider == "github"
	if r.Method == "GET" {
		switch path {
		case "/user":
			return gitResponse(200, f.user)
		case "/orgs/acme":
			return gitResponse(200, `{"id":33,"login":"acme"}`)
		case "/namespaces/acme%2Ftools":
			return gitResponse(200, `{"id":33,"full_path":"acme/tools"}`)
		case f.path:
			if f.exists {
				return gitResponse(200, f.meta)
			}
			return gitResponse(404, "")
		}
		prefix := f.path + "/branches/"
		if !gh {
			prefix = f.path + "/repository/branches/"
		}
		if branch, ok := strings.CutPrefix(path, prefix); ok {
			sha := f.init
			switch branch {
			case "staging":
				sha = f.staging
			case "main", "trunk":
			default:
				t.Fatal("unexpected branch", branch)
			}
			if sha == "" {
				return gitResponse(404, "")
			}
			key := "sha"
			if !gh {
				key = "id"
			}
			return gitResponse(200, `{"name":"`+branch+`","commit":{"`+key+`":"`+sha+`"}}`)
		}
		for _, sha := range []string{gitRootSHA, gitNextSHA} {
			parents := "[]"
			if sha == gitNextSHA {
				parents = `["` + gitRootSHA + `"]`
				if gh {
					parents = `[{"sha":"` + gitRootSHA + `"}]`
				}
			}
			if gh && path == f.path+"/git/commits/"+sha {
				return gitResponse(200, `{"sha":"`+sha+`","tree":{"sha":"`+gitTreeSHA+`"},"parents":`+parents+`,"message":"`+gitPreviewCommit+`"}`)
			}
			if !gh && path == f.path+"/repository/commits/"+sha {
				return gitResponse(200, `{"id":"`+sha+`","parent_ids":`+parents+`,"message":"`+gitPreviewCommit+`"}`)
			}
			if gh && path == f.path+"/git/trees/"+gitTreeSHA || !gh && path == f.path+"/repository/tree?page=1&path=&per_page=100&ref="+sha {
				key := "sha"
				if !gh {
					key = "id"
				}
				files := `[{"path":"README.md","type":"blob","mode":"100644","` + key + `":"` + gitRootSHA + `"}`
				if f.extra || (gh && f.staging == gitNextSHA) || (!gh && sha == gitNextSHA) {
					files += `,{"path":"index.html","type":"blob","mode":"100644","` + key + `":"` + gitIndexSHA + `"}`
				}
				files += "]"
				if gh {
					return gitResponse(200, `{"sha":"`+gitTreeSHA+`","truncated":false,"tree":`+files+`}`)
				}
				return gitResponse(200, files)
			}
		}
		if gh && path == f.path+"/git/blobs/"+gitIndexSHA || !gh && path == f.path+"/repository/blobs/"+gitIndexSHA {
			text := gitPreview
			if f.badPreview {
				text = "other file"
			}
			return gitResponse(200, `{"sha":"`+gitIndexSHA+`","encoding":"base64","content":"`+base64.StdEncoding.EncodeToString([]byte(text))+`"}`)
		}
		t.Fatal("unexpected read", path)
	}
	if r.Method != "POST" || r.Body == nil || r.Header.Get("Content-Type") != "application/json" {
		t.Fatal("bad verb or body", path)
	}
	defer r.Body.Close()
	raw, err := io.ReadAll(r.Body)
	var payload map[string]any
	if err != nil || strings.Contains(string(raw), gitTestToken) || json.Unmarshal(raw, &payload) != nil {
		t.Fatal("bad request")
	}
	f.writes++
	reply := ""
	switch {
	case path == f.create:
		if f.exists || payload["name"] != "site" || payload["description"] != gitMarker(gitTestRequest) {
			t.Fatal("repository reuse or wrong name")
		}
		if gh && (payload["auto_init"] != true || payload["private"] != true) || !gh &&
			(payload["initialize_with_readme"] != true || payload["default_branch"] != "main" || payload["visibility"] != "private" || payload["namespace_id"] != float64(33) || payload["path"] != "site" || payload["auto_devops_enabled"] != false) {
			t.Fatal("unsafe repository payload")
		}
		f.exists = true
		reply = f.meta
	case gh && path == f.path+"/git/refs":
		if f.staging != "" || payload["ref"] != "refs/heads/staging" || payload["sha"] != gitRootSHA {
			t.Fatal("bad ref")
		}
		f.staging = gitRootSHA
		reply = `{"ref":"refs/heads/staging","object":{"sha":"` + gitRootSHA + `"}}`
	case !gh && path == f.path+"/repository/branches":
		if f.staging != "" || payload["branch"] != "staging" || payload["ref"] != gitRootSHA {
			t.Fatal("bad branch")
		}
		f.staging = gitRootSHA
		reply = `{"name":"staging","commit":{"id":"` + gitRootSHA + `"}}`
	case gh && path == "/graphql":
		input := payload["variables"].(map[string]any)["input"].(map[string]any)
		branch := input["branch"].(map[string]any)
		change := input["fileChanges"].(map[string]any)
		additions := change["additions"].([]any)
		if len(change) != 1 || len(additions) != 1 || branch["branchName"] != "staging" || branch["repositoryNameWithOwner"] != f.Repository || input["expectedHeadOid"] != gitRootSHA || f.staging != gitRootSHA {
			t.Fatal("wrong branch or parent")
		}
		item := additions[0].(map[string]any)
		if item["path"] != "index.html" || item["contents"] != base64.StdEncoding.EncodeToString([]byte(gitPreview)) {
			t.Fatal("unexpected file")
		}
		f.staging = f.next
		reply = `{"data":{"createCommitOnBranch":{"commit":{"oid":"` + gitNextSHA + `","parents":{"totalCount":1,"nodes":[{"oid":"` + gitRootSHA + `"}]}}}}}`
	case !gh && path == f.path+"/repository/commits":
		actions := payload["actions"].([]any)
		if f.staging != gitRootSHA || len(actions) != 1 || payload["branch"] != "staging" {
			t.Fatal("bad commit")
		}
		item := actions[0].(map[string]any)
		if item["action"] != "create" || item["file_path"] != "index.html" || item["content"] != base64.StdEncoding.EncodeToString([]byte(gitPreview)) {
			t.Fatal("unexpected file")
		}
		f.staging = f.next
		reply = `{"id":"` + gitNextSHA + `","parent_ids":["` + gitRootSHA + `"]}`
	default:
		t.Fatal("unexpected write", path)
	}
	if f.loseAt == f.writes {
		return nil, errors.New(gitTestToken)
	}
	return gitResponse(201, reply)
}

func TestGitBootstrapAndReconciliation(t *testing.T) {
	for _, provider := range []string{"github", "gitlab"} {
		for _, loss := range []int{0, 1, 2, 3} {
			t.Run(provider+string('0'+rune(loss)), func(t *testing.T) {
				f := newGitFake(t, provider)
				f.loseAt = loss
				ctx := t.Context()
				if err := f.Check(ctx); err != nil || f.writes != 0 {
					t.Fatal("preflight", err)
				}
				repo, err := f.Create(ctx, gitTestRequest)
				if loss == 1 {
					if err != ErrGitUnknown || f.writes != 1 {
						t.Fatal("ambiguous create", err)
					}
					repo, err = f.Recover(ctx, gitTestRequest)
				}
				if err != nil || repo.ID != "42" || repo.Head != gitRootSHA || repo.Base != "main" || repo.Staging != "" || f.writes != 1 {
					t.Fatal("create", repo, err)
				}
				stage, err := f.Staging(ctx, repo)
				if loss == 2 {
					if err != ErrGitUnknown || f.writes != 2 {
						t.Fatal("ambiguous branch", err)
					}
					stage, err = f.Read(ctx, repo)
				}
				if err != nil || stage.Staging != repo.Head || stage.RequestID != gitTestRequest || f.writes != 2 {
					t.Fatal("branch", stage, err)
				}
				ready, err := f.Scaffold(ctx, stage)
				if loss == 3 {
					if err != ErrGitUnknown || f.writes != 3 {
						t.Fatal("ambiguous scaffold", err)
					}
					ready, err = f.RecoverScaffold(ctx, stage)
				}
				if err != nil || ready.Staging != gitNextSHA || ready.Head != gitRootSHA || f.writes != 3 {
					t.Fatal("preview", ready, err)
				}
				if got, err := f.Read(ctx, ready); err != nil || got != ready {
					t.Fatal("metadata mismatch", got, err)
				}
				if _, err := f.Scaffold(ctx, stage); err == nil || f.writes != 3 {
					t.Fatal("preview replay")
				}
			})
		}
	}
}

func TestGitNoTakeover(t *testing.T) {
	ctx := t.Context()
	for _, provider := range []string{"github", "gitlab"} {
		f := newGitFake(t, provider)
		repo, err := f.Create(ctx, gitTestRequest)
		if err != nil {
			t.Fatal(err)
		}
		if err = f.Check(ctx); err != ErrGitExists {
			t.Fatal("existing repo", err)
		}
		if _, err = f.Create(ctx, gitTestRequest); err != ErrGitExists {
			t.Fatal("took existing repository")
		}
		if _, err = f.Recover(ctx, "a71369fc-df81-4d9a-8e8b-62510b66d986"); err == nil {
			t.Fatal("adopted unrelated repo")
		}
		original := f.meta
		for _, change := range [][2]string{{"42", "44"}, {"private", "public"}, {"site", "new"}, {"main", "staging"}, {gitMarker(gitTestRequest), "other"}} {
			f.meta = strings.ReplaceAll(original, change[0], change[1])
			if _, err = f.Staging(ctx, repo); err == nil {
				t.Fatal("accepted changed identity or scope", change)
			}
		}
		f.meta = original
		f.extra = true
		if _, err = f.Staging(ctx, repo); err == nil {
			t.Fatal("accepted existing content")
		}
		f.extra = false
		f.staging = gitRootSHA
		if _, err = f.Staging(ctx, repo); err != ErrGitExists {
			t.Fatal("branch replay")
		}
		repo.Staging = gitRootSHA
		if _, err = f.RecoverScaffold(ctx, repo); err != ErrGitMissing {
			t.Fatal("false recovery")
		}
		f.staging = gitNextSHA
		f.badPreview = true
		if _, err = f.RecoverScaffold(ctx, repo); err == nil {
			t.Fatal("accepted wrong preview")
		}
		f.init = gitNextSHA
		if _, err = f.Scaffold(ctx, repo); err == nil || f.writes != 1 {
			t.Fatal("accepted drift or extra write")
		}
	}
}
func TestGitHubOrganizationAndDefault(t *testing.T) {
	f := newGitFake(t, "github")
	f.user = `{"login":"operator","id":84}`
	f.create = "/orgs/acme/repos"
	f.meta = strings.ReplaceAll(f.meta, "main", "trunk")
	got, err := f.Create(t.Context(), gitTestRequest)
	if err != nil || got.Base != "trunk" || f.writes != 1 {
		t.Fatal(got, err)
	}
}
func TestGitBadGrantOrDestination(t *testing.T) {
	for _, repo := range []string{"org", "org/name.git", "org/github.com/foo", "https://github.com/org/app", "org/../app", "org/name?param", "evil.test/name", "org/" + gitTestToken, "org/.github"} {
		f := newGitFake(t, "github")
		f.Repository = repo
		if f.Validate() == nil {
			t.Fatal("bad repo accepted", repo)
		}
	}
	for _, token := range []string{"", "abcdef\rx", "1234567", "abc defgh", strings.Repeat("X", 4097)} {
		f := newGitFake(t, "github")
		f.Token = token
		if f.Validate() == nil {
			t.Fatal("bad token")
		}
	}
	f := newGitFake(t, "github")
	if _, err := f.Create(t.Context(), "request-not-uuid"); err == nil || f.writes != 0 {
		t.Fatal("invalid request id")
	}
	payload, _ := json.Marshal(f.Git)
	if strings.Contains(string(payload), gitTestToken) {
		t.Fatal("exposed key")
	}
}
func TestGitRejectsRedirectsAndUntrustedResponses(t *testing.T) {
	for _, status := range []int{200, 201, 302, 403, 500} {
		f := newGitFake(t, "github")
		calls := 0
		f.client.Transport = gitRT(func(r *http.Request) (*http.Response, error) {
			calls++
			if calls > 1 {
				t.Fatal("followed redirect")
			}
			text := gitTestToken
			if status == 200 {
				text = strings.Repeat(" ", (1<<20)+1) + f.user
			}
			resp, _ := gitResponse(status, text)
			resp.Header.Set("Location", "https://api.github.com/other")
			return resp, nil
		})
		if err := f.Check(t.Context()); err == nil || strings.Contains(err.Error(), gitTestToken) || calls != 1 {
			t.Fatal(err, calls)
		}
	}
	c, cancel := context.WithCancel(t.Context())
	cancel()
	if err := newGitFake(t, "github").Check(c); !errors.Is(err, context.Canceled) {
		t.Fatal("missing cancellation", err)
	}
}
