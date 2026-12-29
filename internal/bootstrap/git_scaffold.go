package bootstrap

import (
	"context"
	"encoding/base64"
	"strings"
)

// The initial preview must not execute code, expose a project name, link to
// a remote resource or have access to any part of a user's conversation.
const gitPreview = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Staging</title></head>
<body><main><h1>Staging</h1><p>Application content has not been added yet.</p></main></body></html>
`
const gitPreviewCommit = "Initialize static staging preview"

type gitFile struct{ Path, Type, Mode, SHA, ID string }

// Verify either the auto-initialized README-only root or the expected preview
// commit. Never infer absence from an arbitrary 404 or a truncated tree.
func (g Git) verifyTree(ctx context.Context, sha, parent string) error {
	var files []gitFile
	var message string
	var parents []string
	if g.Provider == "github" {
		var c struct {
			SHA, Message string
			Parents      []struct{ SHA string }
			Tree         struct{ SHA string }
		}
		if err := g.send(ctx, g.root()+"/git/commits/"+sha, nil, &c); err != nil {
			return err
		}
		if c.SHA != sha || !gitSHA.MatchString(c.Tree.SHA) || c.Parents == nil {
			return errGitResponse
		}
		for _, p := range c.Parents {
			parents = append(parents, p.SHA)
		}
		message = c.Message
		var t struct {
			SHA       string
			Truncated *bool
			Tree      []gitFile
		}
		if err := g.send(ctx, g.root()+"/git/trees/"+c.Tree.SHA, nil, &t); err != nil {
			return err
		}
		if t.Truncated == nil || *t.Truncated || t.SHA != c.Tree.SHA {
			return errGitResponse
		}
		files = t.Tree
	} else {
		var c struct {
			ID, Message string
			Parents     []string `json:"parent_ids"`
		}
		if err := g.send(ctx, g.root()+"/repository/commits/"+sha, nil, &c); err != nil {
			return err
		}
		if c.ID != sha || c.Parents == nil {
			return errGitResponse
		}
		parents, message = c.Parents, c.Message
		if err := g.send(ctx, g.root()+"/repository/tree?page=1&path=&per_page=100&ref="+sha, nil, &files); err != nil {
			return err
		}
	}
	var readme, index string
	for _, item := range files {
		id := item.SHA
		if g.Provider == "gitlab" {
			id = item.ID
		}
		if item.Mode != "100644" || item.Type != "blob" || !gitSHA.MatchString(id) {
			return errGitChanged
		}
		switch item.Path {
		case "README.md":
			readme = id
		case "index.html":
			index = id
		default:
			return errGitChanged
		}
	}
	if readme == "" {
		return errGitChanged
	}
	if parent == "" {
		if len(files) != 1 || len(parents) != 0 {
			return errGitChanged
		}
		return nil
	}
	if len(files) != 2 || index == "" || len(parents) != 1 || parents[0] != parent || strings.TrimSpace(message) != gitPreviewCommit {
		return errGitChanged
	}
	prefix := "/git/blobs/"
	if g.Provider == "gitlab" {
		prefix = "/repository/blobs/"
	}
	var blob struct{ SHA, Encoding, Content string }
	if err := g.send(ctx, g.root()+prefix+index, nil, &blob); err != nil {
		return err
	}
	data, err := base64.StdEncoding.DecodeString(blob.Content)
	if err != nil || blob.SHA != index || blob.Encoding != "base64" || string(data) != gitPreview {
		return errGitChanged
	}
	return nil
}

// Scaffold writes a single fixed file to a pristine staging branch. GitHub
// requires the expected head in the mutation. GitLab's create-only action
// refuses overwrites; verify the resulting parent as well because GitLab
// provides no branch-wide compare-and-swap in the commits endpoint.
func (g Git) Scaffold(ctx context.Context, repo GitRepo) (GitRepo, error) {
	c, err := g.connection()
	if err != nil {
		return GitRepo{}, err
	}
	defer c.client.CloseIdleConnections()
	if repo.Staging != repo.Head {
		return GitRepo{}, errGitChanged
	}
	current, err := c.read(ctx, repo, true)
	if err != nil {
		return GitRepo{}, err
	}
	if current.Staging != repo.Head {
		return GitRepo{}, errGitChanged
	}
	if err = c.verifyTree(ctx, repo.Head, ""); err != nil {
		return GitRepo{}, err
	}
	encoded := base64.StdEncoding.EncodeToString([]byte(gitPreview))
	var next string
	if g.Provider == "github" {
		const mutation = `mutation($input: CreateCommitOnBranchInput!) {
 createCommitOnBranch(input:$input) { commit { oid parents(first: 1) {totalCount nodes {oid}} } }
 }`
		input := map[string]any{
			"branch":          map[string]string{"repositoryNameWithOwner": g.Repository, "branchName": "staging"},
			"expectedHeadOid": repo.Head,
			"message":         map[string]string{"headline": gitPreviewCommit},
			"fileChanges":     map[string]any{"additions": []map[string]string{{"path": "index.html", "contents": encoded}}},
		}
		var result struct {
			Errors []any
			Data   struct {
				CreateCommitOnBranch struct {
					Commit struct {
						OID     string
						Parents struct {
							TotalCount int
							Nodes      []struct{ OID string }
						}
					}
				}
			}
		}
		if err = c.send(ctx, "/graphql", map[string]any{"query": mutation, "variables": map[string]any{"input": input}}, &result); err != nil {
			return GitRepo{}, err
		}
		commit := result.Data.CreateCommitOnBranch.Commit
		if len(result.Errors) != 0 || commit.Parents.TotalCount != 1 || len(commit.Parents.Nodes) != 1 || commit.Parents.Nodes[0].OID != repo.Head {
			return GitRepo{}, ErrGitUnknown
		}
		next = commit.OID
	} else {
		var result struct {
			ID      string
			Parents []string `json:"parent_ids"`
		}
		body := map[string]any{
			"branch": "staging", "commit_message": gitPreviewCommit,
			"actions": []map[string]string{{"action": "create", "file_path": "index.html", "encoding": "base64", "content": encoded}},
		}
		if err = c.send(ctx, g.root()+"/repository/commits", body, &result); err != nil {
			return GitRepo{}, err
		}
		if len(result.Parents) != 1 || result.Parents[0] != repo.Head {
			return GitRepo{}, ErrGitUnknown
		}
		next = result.ID
	}
	if next == repo.Head || !gitSHA.MatchString(next) || strings.Contains(next, g.Token) {
		return GitRepo{}, ErrGitUnknown
	}
	latest, err := c.head(ctx, "staging")
	if err != nil || latest != next {
		return GitRepo{}, ErrGitUnknown
	}
	repo.Staging = next
	return repo, nil
}

// RecoverScaffold does not submit another write. Require an immediate child
// of the recorded SHA with the precise marker, tree and static preview bytes.
func (g Git) RecoverScaffold(ctx context.Context, repo GitRepo) (GitRepo, error) {
	c, err := g.connection()
	if err != nil {
		return GitRepo{}, err
	}
	defer c.client.CloseIdleConnections()
	current, err := c.read(ctx, repo, true)
	if err != nil {
		return GitRepo{}, err
	}
	if current.Staging == repo.Head {
		return GitRepo{}, ErrGitMissing
	}
	if repo.Staging != repo.Head && current.Staging != repo.Staging {
		return GitRepo{}, errGitChanged
	}
	if err = c.verifyTree(ctx, current.Staging, repo.Head); err != nil {
		return GitRepo{}, err
	}
	return current, nil
}
