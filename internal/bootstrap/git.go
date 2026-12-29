package bootstrap

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"agentmux/internal/forge"
	"agentmux/internal/plugin"
	"github.com/google/uuid"
)

// Git is an operator-approved target, never a clone URL from a model.
// Tokens are supplied by the encrypted grant for one call at a time.
type Git struct {
	Provider   string `json:"provider"`
	Repository string `json:"repository"`
	Token      string `json:"-"`
	client     *http.Client
}

// GitRepo is the durable outcome of one setup step. ID binds to an immutable
// platform project. RequestID is a random operation identifier, not a credential.
type GitRepo struct {
	ID        string `json:"id"`
	Base      string `json:"base"`
	Head      string `json:"head"`
	Staging   string `json:"staging"`
	RequestID string `json:"requestId"`
}

var (
	ErrGitUnknown  = errors.New("仓库写入结果不明，请只读核对平台记录，不要重复提交")
	ErrGitExists   = errors.New("同名仓库或分支已存在，不能自动接管")
	ErrGitMissing  = errors.New("尚未找到仓库或分支，请核对访问权限及平台初始化状态")
	errGitTarget   = errors.New("请检查仓库平台、所属账号或组织、仓库名称及专用令牌")
	errGitChanged  = errors.New("仓库身份、私有状态、初始提交或分支已变化，已停止初始化")
	errGitResponse = errors.New("仓库平台返回不完整，请核对访问权限和资源状态")
	gitSlug        = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$`)
	gitOwner       = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]{0,38}$`)
	gitSHA         = regexp.MustCompile(`^[a-f0-9]{40}$`)
)

func (g Git) Validate() error {
	if forge.Validate(g.Provider, g.Repository, "main") != nil || len(g.Token) < 8 || len(g.Token) > 4096 ||
		strings.IndexFunc(g.Token, func(r rune) bool { return r < '!' || r > '~' }) >= 0 ||
		strings.Contains(g.Repository, g.Token) {
		return errGitTarget
	}
	for i, p := range strings.Split(g.Repository, "/") {
		lower := strings.ToLower(p)
		if !gitSlug.MatchString(p) || strings.Contains(p, "..") || strings.HasSuffix(p, ".") || strings.HasSuffix(lower, ".git") || strings.HasSuffix(lower, ".atom") ||
			(i == 0 && g.Provider == "github" && (!gitOwner.MatchString(p) || strings.HasSuffix(p, "-"))) {
			return errGitTarget
		}
	}
	return nil
}

func (g Git) connection() (Git, error) {
	if err := g.Validate(); err != nil {
		return Git{}, err
	}
	if g.client == nil {
		g.client = plugin.ForgeClient()
	}
	h := *g.client
	h.Timeout = 12 * time.Second
	h.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	g.client = &h
	return g, nil
}

func (g Git) root() string {
	if g.Provider == "github" {
		return "/repos/" + g.Repository
	}
	return "/projects/" + url.PathEscape(g.Repository)
}

// No caller-supplied URL, raw provider errors, automatic write retries or
// redirects. An interrupted or malformed response to a write is uncertain.
func (g Git) send(ctx context.Context, path string, data, dst any) error {
	root := "https://api.github.com"
	if g.Provider == "gitlab" {
		root = "https://gitlab.com/api/v4"
	}
	method := http.MethodGet
	unknown := errGitResponse
	var body io.Reader
	if data != nil {
		payload, err := json.Marshal(data)
		if err != nil || bytes.Contains(payload, []byte(g.Token)) {
			return errGitTarget
		}
		body = bytes.NewReader(payload)
		method = http.MethodPost
		unknown = ErrGitUnknown
	}
	if strings.Contains(path, g.Token) {
		return errGitTarget
	}
	req, err := http.NewRequestWithContext(ctx, method, root+path, body)
	if err != nil {
		return errGitTarget
	}
	if g.Provider == "github" {
		req.Header.Set("Authorization", "Bearer "+g.Token)
	} else {
		req.Header.Set("PRIVATE-TOKEN", g.Token)
	}
	req.Header.Set("Accept", "application/json")
	if data != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	resp, err := g.client.Do(req)
	if err != nil {
		return unknown
	}
	defer resp.Body.Close()
	if data == nil && resp.StatusCode == 404 {
		return ErrGitMissing
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		switch resp.StatusCode {
		case 400, 401, 403, 404, 409, 422, 429:
			return fmt.Errorf("%s HTTP %d，请检查仓库名、组织权限、令牌及限流", g.Provider, resp.StatusCode)
		}
		return unknown
	}
	const limit = 1 << 20
	raw, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(raw) > limit || !utf8.Valid(raw) || json.Unmarshal(raw, dst) != nil {
		return unknown
	}
	return nil
}

type gitMeta struct {
	ID            int64
	FullName      string `json:"full_name"`
	NamespacePath string `json:"path_with_namespace"`
	Default       string `json:"default_branch"`
	Owner         struct {
		ID    int64
		Login string
	}
	Namespace struct {
		ID       int64
		FullPath string `json:"full_path"`
	}
	Private                 bool
	Description, Visibility string
	Archived                bool
}

func (g Git) metadata(ctx context.Context) (gitMeta, error) {
	var m gitMeta
	err := g.send(ctx, g.root(), nil, &m)
	return m, err
}

// Only a provider-specific correlation tag goes into the public-facing
// repository description, not the UUID shared by the other setup steps.
func gitMarker(request string) string {
	tag := sha256.Sum256([]byte("AgentMux Git setup/" + request))
	return fmt.Sprintf("AgentMux setup %x", tag[:16])
}

func validGitRequest(request string) bool {
	id, err := uuid.Parse(request)
	return err == nil && id.Version() == 4 && id.Variant() == uuid.RFC4122 && id.String() == request
}

func (g Git) matches(m gitMeta) bool {
	owner := g.Repository[:strings.LastIndex(g.Repository, "/")]
	if m.ID <= 0 || strings.Contains(strconv.FormatInt(m.ID, 10), g.Token) || m.Archived || m.Visibility != "private" || strings.EqualFold(m.Default, "staging") ||
		forge.Validate(g.Provider, g.Repository, m.Default) != nil || strings.Contains(m.Default, g.Token) {
		return false
	}
	if g.Provider == "github" {
		return m.Private && strings.EqualFold(m.FullName, g.Repository) && m.Owner.ID > 0 && strings.EqualFold(m.Owner.Login, owner)
	}
	return m.NamespacePath == g.Repository && m.Namespace.ID > 0 && m.Namespace.FullPath == owner
}

// Preflight resolves the credential's owner or the exact named organization.
// GitLab project creation must use namespace_id, not the logged-in user's
// default namespace for a similarly named subgroup.
func (g Git) preflight(ctx context.Context) (string, int64, error) {
	owner := g.Repository[:strings.LastIndex(g.Repository, "/")]
	var who struct {
		ID              int64
		Login, Username string
	}
	if err := g.send(ctx, "/user", nil, &who); err != nil {
		return "", 0, err
	}
	if who.ID <= 0 || (g.Provider == "github" && who.Login == "") || (g.Provider == "gitlab" && who.Username == "") {
		return "", 0, errGitResponse
	}
	var id int64
	var dest string
	if g.Provider == "github" {
		id, dest = who.ID, "/user/repos"
		if !strings.EqualFold(who.Login, owner) {
			var org struct {
				ID    int64
				Login string
			}
			if err := g.send(ctx, "/orgs/"+owner, nil, &org); err != nil {
				return "", 0, err
			}
			if org.ID <= 0 || !strings.EqualFold(org.Login, owner) {
				return "", 0, errGitTarget
			}
			id, dest = org.ID, "/orgs/"+owner+"/repos"
		}
	} else {
		var namespace struct {
			ID       int64
			FullPath string `json:"full_path"`
		}
		if err := g.send(ctx, "/namespaces/"+url.PathEscape(owner), nil, &namespace); err != nil {
			return "", 0, err
		}
		if namespace.ID <= 0 || namespace.FullPath != owner {
			return "", 0, errGitTarget
		}
		id, dest = namespace.ID, "/projects"
	}
	if _, err := g.metadata(ctx); err != ErrGitMissing {
		if err == nil {
			return "", 0, ErrGitExists
		}
		return "", 0, err
	}
	return dest, id, nil
}

// Check is read-only. Actual write access is proved only by a create.
func (g Git) Check(ctx context.Context) error {
	c, err := g.connection()
	if err != nil {
		return err
	}
	defer c.client.CloseIdleConnections()
	_, _, err = c.preflight(ctx)
	return err
}

// Create never adopts an existing repository, even after an interrupted
// request. Call Recover with the original persisted operation UUID instead.
func (g Git) Create(ctx context.Context, requestID string) (GitRepo, error) {
	if !validGitRequest(requestID) {
		return GitRepo{}, errGitTarget
	}
	c, err := g.connection()
	if err != nil {
		return GitRepo{}, err
	}
	defer c.client.CloseIdleConnections()
	dest, owner, err := c.preflight(ctx)
	if err != nil {
		return GitRepo{}, err
	}
	name := g.Repository[strings.LastIndex(g.Repository, "/")+1:]
	body := map[string]any{"name": name, "description": gitMarker(requestID)}
	if g.Provider == "github" {
		body["private"], body["auto_init"] = true, true
	} else {
		body["path"], body["visibility"], body["namespace_id"] = name, "private", owner
		body["default_branch"], body["initialize_with_readme"] = "main", true
		body["auto_devops_enabled"] = false
	}
	var made gitMeta
	if err := c.send(ctx, dest, body, &made); err != nil {
		return GitRepo{}, err
	}
	if !c.matches(made) || made.Description != gitMarker(requestID) ||
		(g.Provider == "github" && made.Owner.ID != owner) || (g.Provider == "gitlab" && made.Namespace.ID != owner) {
		return GitRepo{}, ErrGitUnknown
	}
	result, err := c.initial(ctx, made, requestID)
	if err != nil {
		return GitRepo{}, ErrGitUnknown
	}
	return result, nil
}

func (g Git) initial(ctx context.Context, m gitMeta, requestID string) (GitRepo, error) {
	if !g.matches(m) || m.Description != gitMarker(requestID) {
		return GitRepo{}, errGitChanged
	}
	sha, err := g.head(ctx, m.Default)
	if err != nil {
		return GitRepo{}, err
	}
	return GitRepo{ID: strconv.FormatInt(m.ID, 10), Base: m.Default, Head: sha, RequestID: requestID}, nil
}

// Recover only reads. A matching path or an apparently empty repository
// alone is never evidence that a previous create operation succeeded.
func (g Git) Recover(ctx context.Context, requestID string) (GitRepo, error) {
	if !validGitRequest(requestID) {
		return GitRepo{}, errGitTarget
	}
	c, err := g.connection()
	if err != nil {
		return GitRepo{}, err
	}
	defer c.client.CloseIdleConnections()
	m, err := c.metadata(ctx)
	if err != nil {
		return GitRepo{}, err
	}
	repo, err := c.initial(ctx, m, requestID)
	if err != nil {
		return GitRepo{}, err
	}
	if err = c.verifyTree(ctx, repo.Head, ""); err != nil {
		return GitRepo{}, err
	}
	return repo, nil
}

type gitBranch struct {
	Name   string
	Commit struct{ SHA, ID string }
}

func (g Git) head(ctx context.Context, branch string) (string, error) {
	prefix := "/branches/"
	if g.Provider == "gitlab" {
		prefix = "/repository/branches/"
	}
	var b gitBranch
	if err := g.send(ctx, g.root()+prefix+url.PathEscape(branch), nil, &b); err != nil {
		return "", err
	}
	sha := b.Commit.SHA
	if g.Provider == "gitlab" {
		sha = b.Commit.ID
	}
	if b.Name != branch || !gitSHA.MatchString(sha) || strings.Contains(sha, g.Token) {
		return "", errGitResponse
	}
	return sha, nil
}

func (g Git) read(ctx context.Context, expected GitRepo, setup bool) (GitRepo, error) {
	m, err := g.metadata(ctx)
	if err != nil {
		return GitRepo{}, err
	}
	if !g.matches(m) || expected.ID != strconv.FormatInt(m.ID, 10) || expected.Base != m.Default || setup && (!validGitRequest(expected.RequestID) || m.Description != gitMarker(expected.RequestID)) {
		return GitRepo{}, errGitChanged
	}
	head, err := g.head(ctx, m.Default)
	if err != nil {
		return GitRepo{}, err
	}
	if setup && expected.Head != head {
		return GitRepo{}, errGitChanged
	}
	repo := GitRepo{ID: expected.ID, Base: m.Default, Head: head, RequestID: expected.RequestID}
	stage, err := g.head(ctx, "staging")
	if err != nil {
		return repo, err
	}
	repo.Staging = stage
	return repo, nil
}

// Read reports both current branch heads. It can be used after the scaffold
// has been replaced with application code and the description has changed.
func (g Git) Read(ctx context.Context, repo GitRepo) (GitRepo, error) {
	c, err := g.connection()
	if err != nil {
		return GitRepo{}, err
	}
	defer c.client.CloseIdleConnections()
	return c.read(ctx, repo, false)
}

// Staging creates only a new ref at the exact auto-init SHA. Never update
// or reset a branch. Preflight is repeated on every step after a restart.
func (g Git) Staging(ctx context.Context, repo GitRepo) (GitRepo, error) {
	c, err := g.connection()
	if err != nil {
		return GitRepo{}, err
	}
	defer c.client.CloseIdleConnections()
	checked, err := c.read(ctx, repo, true)
	if err == nil {
		return GitRepo{}, ErrGitExists
	}
	if err != ErrGitMissing || checked.ID == "" {
		return GitRepo{}, err
	}
	if err = c.verifyTree(ctx, checked.Head, ""); err != nil {
		return GitRepo{}, err
	}
	if g.Provider == "github" {
		var ref struct {
			Ref    string
			Object struct{ SHA string }
		}
		if err = c.send(ctx, c.root()+"/git/refs", map[string]string{"ref": "refs/heads/staging", "sha": repo.Head}, &ref); err != nil {
			return GitRepo{}, err
		}
		if ref.Ref != "refs/heads/staging" || ref.Object.SHA != repo.Head {
			return GitRepo{}, ErrGitUnknown
		}
	} else {
		var stage gitBranch
		if err = c.send(ctx, c.root()+"/repository/branches", map[string]string{"branch": "staging", "ref": repo.Head}, &stage); err != nil {
			return GitRepo{}, err
		}
		if stage.Name != "staging" || stage.Commit.ID != repo.Head {
			return GitRepo{}, ErrGitUnknown
		}
	}
	repo.Staging = repo.Head
	return repo, nil
}
