// Package forge publishes reviewed work to an isolated branch on a supported
// forge. No API here merges changes, force-pushes or deletes a branch.
package forge

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"agentmux/internal/plugin"
)

type Client struct {
	Provider   string
	Repository string
	Token      string       `json:"-"`
	client     *http.Client // private for offline protocol tests
}

type File struct {
	Path    string `json:"path"`
	Content string `json:"content"`
	Exists  bool   `json:"exists"`
}

type Request struct {
	Number int    `json:"number"`
	URL    string `json:"url"`
	Head   string `json:"head"`
	Open   bool   `json:"open"`
}

const maxFile = 128 << 10

var (
	shaRE       = regexp.MustCompile(`^[a-f0-9]{40}([a-f0-9]{24})?$`)
	slugRE      = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,255}$`)
	branchRE    = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,179}$`)
	errTarget   = errors.New("invalid repository or branch")
	errChanged  = errors.New("branch or proposal changed, check the latest commit before continuing")
	errResponse = errors.New("incomplete or unexpected repository response")
	errFile     = errors.New("expected a regular UTF-8 text file up to 128 KiB")
	errConflict = errors.New("cannot update an existing or protected delivery branch")
)

func validRepo(provider, repository string) bool {
	parts := strings.Split(repository, "/")
	if (provider != "gitlab" && provider != "github") || len(repository) > 512 || len(parts) < 2 || (provider == "github" && len(parts) != 2) {
		return false
	}
	for _, p := range parts {
		if !slugRE.MatchString(p) || p == "." || p == ".." {
			return false
		}
	}
	return true
}
func validBranch(branch string) bool {
	if !branchRE.MatchString(branch) || strings.Contains(branch, "..") || strings.HasSuffix(branch, ".") {
		return false
	}
	for _, p := range strings.Split(branch, "/") {
		if p == "" || strings.HasPrefix(p, ".") || strings.HasSuffix(p, ".lock") {
			return false
		}
	}
	return true
}
func deliveryBranch(branch string) bool {
	return strings.HasPrefix(branch, "agentmux/") && validBranch(branch)
}

// RepositoryPath accepts canonical clone URLs but never uses one as a request
// destination. Credentials may only be submitted through the token field.
func RepositoryPath(provider, input string) string {
	if provider != "github" && provider != "gitlab" {
		return ""
	}
	host := provider + ".com"
	input = strings.TrimSpace(input)
	for _, prefix := range []string{"https://" + host + "/", "git@" + host + ":", "ssh://git@" + host + "/"} {
		if strings.HasPrefix(input, prefix) {
			input = strings.TrimSuffix(strings.TrimSuffix(strings.TrimPrefix(input, prefix), "/"), ".git")
			break
		}
	}
	if !validRepo(provider, input) {
		return ""
	}
	return input
}

func Validate(provider, repository, branch string) error {
	if !validRepo(provider, repository) || !validBranch(branch) || strings.HasPrefix(strings.ToLower(branch), "agentmux/") {
		return errTarget
	}
	return nil
}
func validPath(p string) bool {
	if p == "" || len(p) > 768 || !utf8.ValidString(p) || path.IsAbs(p) || path.Clean(p) != p || strings.ContainsAny(p, "\\:") || strings.IndexFunc(p, unicode.IsControl) >= 0 {
		return false
	}
	for _, part := range strings.Split(p, "/") {
		if part == "." || part == ".." || strings.EqualFold(part, ".git") {
			return false
		}
	}
	return true
}
func textFile(s string) bool {
	return len(s) <= maxFile && utf8.ValidString(s) && strings.IndexFunc(s, func(r rune) bool {
		return unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t'
	}) < 0
}
func (c Client) root() string {
	if c.Provider == "github" {
		return "https://api.github.com/repos/" + c.Repository
	}
	return "https://gitlab.com/api/v4/projects/" + url.PathEscape(c.Repository)
}
func (c Client) withClient() Client {
	if c.client == nil {
		c.client = plugin.ForgeClient()
	}
	return c
}

// All URLs are constructed locally. Never follow pagination, redirects or API
// links from the forge with the caller's credentials. Never retry a write.
func (c Client) send(ctx context.Context, endpoint string, body, output any) error {
	if !validRepo(c.Provider, c.Repository) {
		return errTarget
	}
	if c.Token == "" || len(c.Token) > 4096 || strings.IndexFunc(c.Token, func(r rune) bool { return r < '!' || r > '~' }) >= 0 {
		return errors.New("enter a valid repository token")
	}
	method := http.MethodGet
	var r io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return errors.New("invalid repository request")
		}
		method, r = http.MethodPost, bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, r)
	if err != nil {
		return errTarget
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.Provider == "github" {
		req.Header.Set("Authorization", "Bearer "+c.Token)
	} else {
		req.Header.Set("PRIVATE-TOKEN", c.Token)
	}
	resp, err := c.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("repository connection failed, verify remote state before retrying")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("%s HTTP %d, check the repository, permissions, branch and rate limits", c.Provider, resp.StatusCode)
	}
	const max = 4 << 20
	data, err := io.ReadAll(io.LimitReader(resp.Body, max+1))
	if err != nil || len(data) > max || !utf8.Valid(data) || json.Unmarshal(data, output) != nil {
		return errResponse
	}
	return nil
}

func (c Client) Head(ctx context.Context, branch string) (string, error) {
	if !validBranch(branch) {
		return "", errTarget
	}
	c = c.withClient()
	defer c.client.CloseIdleConnections()
	prefix := "/branches/"
	if c.Provider == "gitlab" {
		prefix = "/repository/branches/"
	}
	var result struct {
		Name   string
		Commit struct{ SHA, ID string }
	}
	if err := c.send(ctx, c.root()+prefix+url.PathEscape(branch), nil, &result); err != nil {
		return "", err
	}
	sha := result.Commit.SHA
	if c.Provider == "gitlab" {
		sha = result.Commit.ID
	}
	if result.Name != branch || !shaRE.MatchString(sha) {
		return "", errResponse
	}
	return sha, nil
}

// For GitLab also return the most recent commit affecting this path for
// update/delete actions. A 404 might be missing access, never treat it as
// an invitation to create files. Only a complete tree can establish absence.
func (c Client) read(ctx context.Context, sha, p string) (File, string, error) {
	if !shaRE.MatchString(sha) || !validPath(p) {
		return File{}, "", errFile
	}
	if c.Provider == "github" {
		return c.readGitHub(ctx, sha, p)
	}
	return c.readGitLab(ctx, sha, p)
}
func (c Client) Read(ctx context.Context, sha, p string) (File, error) {
	c = c.withClient()
	defer c.client.CloseIdleConnections()
	f, _, err := c.read(ctx, sha, p)
	return f, err
}
func decodeFile(p, content, encoding string, size *int) (File, error) {
	raw, err := base64.StdEncoding.DecodeString(content)
	if err != nil || encoding != "base64" || size == nil || len(raw) != *size || !textFile(string(raw)) {
		return File{}, errFile
	}
	return File{Path: p, Content: string(raw), Exists: true}, nil
}

type treeItem struct {
	Path, Type, Mode, SHA, ID string
}

func (c Client) readGitHub(ctx context.Context, sha, p string) (File, string, error) {
	var commit struct {
		SHA  string
		Tree struct{ SHA string }
	}
	root := c.root() + "/git/"
	if err := c.send(ctx, root+"commits/"+sha, nil, &commit); err != nil {
		return File{}, "", err
	}
	if commit.SHA != sha || !shaRE.MatchString(commit.Tree.SHA) {
		return File{}, "", errResponse
	}
	id := commit.Tree.SHA
	// The Contents API can transparently follow links. Check each tree entry
	// instead, then fetch the exact approved blob, never its linked target.
	pieces := strings.Split(p, "/")
	for i, part := range pieces {
		var t struct {
			SHA       string
			Truncated bool
			Tree      []treeItem
		}
		if err := c.send(ctx, root+"trees/"+id, nil, &t); err != nil {
			return File{}, "", err
		}
		if t.SHA != id || t.Truncated || t.Tree == nil {
			return File{}, "", errResponse
		}
		var child treeItem
		for _, item := range t.Tree {
			if item.Path == part {
				child = item
				break
			}
		}
		if child.Path == "" {
			return File{Path: p}, "", nil
		}
		if !shaRE.MatchString(child.SHA) {
			return File{}, "", errResponse
		}
		if i == len(pieces)-1 {
			if !regular(child) {
				return File{}, "", errFile
			}
		} else if child.Type != "tree" || child.Mode != "040000" {
			return File{}, "", errFile
		}
		id = child.SHA
	}
	var blob struct {
		SHA, Content, Encoding string
		Size                   *int
	}
	if err := c.send(ctx, root+"blobs/"+id, nil, &blob); err != nil {
		return File{}, "", err
	}
	if blob.SHA != id {
		return File{}, "", errResponse
	}
	f, err := decodeFile(p, blob.Content, blob.Encoding, blob.Size)
	return f, "", err
}
func regular(item treeItem) bool {
	return item.Type == "blob" && (item.Mode == "100644" || item.Mode == "100755")
}
func (c Client) labChild(ctx context.Context, sha, dir, p string) (treeItem, error) {
	for page := 1; page <= 20; page++ {
		params := url.Values{"path": {dir}, "ref": {sha}, "page": {strconv.Itoa(page)}, "per_page": {"100"}}
		var items []treeItem
		if err := c.send(ctx, c.root()+"/repository/tree?"+params.Encode(), nil, &items); err != nil {
			return treeItem{}, err
		}
		if items == nil {
			return treeItem{}, errResponse
		}
		for _, item := range items {
			if item.Path == p {
				return item, nil
			}
		}
		if len(items) < 100 {
			return treeItem{}, nil
		}
	}
	return treeItem{}, errors.New("repository directory exceeds the 2000 entry lookup limit")
}
func (c Client) readGitLab(ctx context.Context, sha, p string) (File, string, error) {
	var dir, id string
	for _, piece := range strings.Split(p, "/") {
		name := path.Join(dir, piece)
		item, err := c.labChild(ctx, sha, dir, name)
		if err != nil {
			return File{}, "", err
		}
		if item.Path == "" {
			return File{Path: p}, "", nil
		}
		if name == p {
			if !regular(item) {
				return File{}, "", errFile
			}
			id = item.ID
		} else if item.Type != "tree" || item.Mode != "040000" {
			return File{}, "", errFile
		}
		dir = name
	}
	var blob struct {
		File              string `json:"file_path"`
		Blob              string `json:"blob_id"`
		Commit            string `json:"commit_id"`
		Last              string `json:"last_commit_id"`
		Encoding, Content string
		Size              *int
	}
	if err := c.send(ctx, c.root()+"/repository/files/"+url.PathEscape(p)+"?ref="+sha, nil, &blob); err != nil {
		return File{}, "", err
	}
	if blob.File != p || blob.Blob != id || !shaRE.MatchString(id) || blob.Commit != sha || !shaRE.MatchString(blob.Last) {
		return File{}, "", errResponse
	}
	f, err := decodeFile(p, blob.Content, blob.Encoding, blob.Size)
	return f, blob.Last, err
}
