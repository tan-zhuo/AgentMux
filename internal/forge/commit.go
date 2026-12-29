package forge

import (
	"context"
	"encoding/base64"
	"errors"
	"strings"
	"unicode/utf8"
)

type repository struct {
	FullName  string `json:"full_name"`
	Namespace string `json:"path_with_namespace"`
	Default   string `json:"default_branch"`
	ID        int    `json:"id"`
}

func (c Client) metadata(ctx context.Context) (repository, error) {
	var repo repository
	if err := c.send(ctx, c.root(), nil, &repo); err != nil {
		return repository{}, err
	}
	name := repo.FullName
	if c.Provider == "gitlab" {
		name = repo.Namespace
	}
	if !strings.EqualFold(name, c.Repository) || repo.ID <= 0 || repo.Default == "" {
		return repository{}, errTarget
	}
	return repo, nil
}

func validChanges(files []File) bool {
	if len(files) == 0 || len(files) > 64 {
		return false
	}
	for i, f := range files {
		if !validPath(f.Path) || !textFile(f.Content) || (!f.Exists && f.Content != "") {
			return false
		}
		for _, other := range files[:i] {
			a, b := strings.ToLower(f.Path)+"/", strings.ToLower(other.Path)+"/"
			if strings.HasPrefix(a, b) || strings.HasPrefix(b, a) {
				return false
			}
		}
	}
	return true
}

// Commit makes one commit on an isolated branch. The first call reserves a
// new branch without overriding any existing one, even at the same SHA. A
// failed write may have reached the server. Always inspect before retrying.
func (c Client) Commit(ctx context.Context, branch, expectedSHA, message string, files []File, first bool) (string, error) {
	if !deliveryBranch(branch) || !shaRE.MatchString(expectedSHA) {
		return "", errTarget
	}
	message = strings.TrimSpace(message)
	if !validChanges(files) || message == "" || len(message) > 8192 || !utf8.ValidString(message) || strings.IndexByte(message, 0) >= 0 {
		return "", errors.New("invalid change set or commit message")
	}
	c = c.withClient()
	defer c.client.CloseIdleConnections()
	repo, err := c.metadata(ctx)
	if err != nil {
		return "", err
	}
	if strings.EqualFold(repo.Default, branch) {
		return "", errConflict
	}
	actions := make([]map[string]string, 0, len(files))
	for _, file := range files {
		previous, last, err := c.read(ctx, expectedSHA, file.Path)
		if err != nil {
			return "", err
		}
		if previous == file {
			return "", errors.New("unchanged file or deletion of a missing file")
		}
		if c.Provider == "gitlab" {
			action := map[string]string{"file_path": file.Path, "action": "create"}
			if previous.Exists {
				action["last_commit_id"] = last
				action["action"] = "update"
			}
			if file.Exists {
				action["encoding"] = "base64"
				action["content"] = base64.StdEncoding.EncodeToString([]byte(file.Content))
			} else {
				action["action"] = "delete"
			}
			actions = append(actions, action)
		}
	}
	if first {
		if err := c.createBranch(ctx, branch, expectedSHA); err != nil {
			return "", err
		}
	}
	head, err := c.Head(ctx, branch)
	if err != nil {
		return "", err
	}
	if head != expectedSHA {
		return "", errChanged
	}
	var next string
	if c.Provider == "github" {
		next, err = c.githubCommit(ctx, branch, expectedSHA, message, files)
	} else {
		// GitLab's commits API has per-file last_commit_id but no branch-wide
		// compare-and-swap. Stop delivery if a racing commit changed the parent.
		var result struct {
			ID      string
			Parents []string `json:"parent_ids"`
		}
		err = c.send(ctx, c.root()+"/repository/commits", map[string]any{"branch": branch, "commit_message": message, "actions": actions}, &result)
		if err == nil && (len(result.Parents) != 1 || result.Parents[0] != expectedSHA) {
			return "", errChanged
		}
		next = result.ID
	}
	if err != nil {
		return "", err
	}
	if !shaRE.MatchString(next) || next == expectedSHA {
		return "", errResponse
	}
	head, err = c.Head(ctx, branch)
	if err != nil {
		return "", err
	}
	if head != next {
		return "", errChanged
	}
	return next, nil
}

func (c Client) createBranch(ctx context.Context, branch, sha string) error {
	if c.Provider == "github" {
		ref := "refs/heads/" + branch
		var result struct {
			Ref    string
			Object struct{ SHA string }
		}
		if err := c.send(ctx, c.root()+"/git/refs", map[string]string{"ref": ref, "sha": sha}, &result); err != nil {
			return err
		}
		if result.Ref != ref || result.Object.SHA != sha {
			return errChanged
		}
		return nil
	}
	var result struct {
		Name   string
		Commit struct{ ID string }
	}
	if err := c.send(ctx, c.root()+"/repository/branches", map[string]string{"branch": branch, "ref": sha}, &result); err != nil {
		return err
	}
	if result.Name != branch || result.Commit.ID != sha {
		return errChanged
	}
	return nil
}

// Unlike updating a git ref with force=false, this mutation checks that the
// exact reviewed SHA is still at the tip when writing all the changes.
func (c Client) githubCommit(ctx context.Context, branch, expected, message string, files []File) (string, error) {
	const mutation = `mutation($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid parents(first: 1) { totalCount nodes { oid } } } }
 }`
	additions := []map[string]string{}
	deletions := []map[string]string{}
	for _, f := range files {
		if f.Exists {
			additions = append(additions, map[string]string{"path": f.Path, "contents": base64.StdEncoding.EncodeToString([]byte(f.Content))})
		} else {
			deletions = append(deletions, map[string]string{"path": f.Path})
		}
	}
	headline, body, _ := strings.Cut(message, "\n")
	input := map[string]any{
		"branch":          map[string]string{"repositoryNameWithOwner": c.Repository, "branchName": branch},
		"expectedHeadOid": expected,
		"message":         map[string]string{"headline": strings.TrimSpace(headline), "body": body},
		"fileChanges":     map[string]any{"additions": additions, "deletions": deletions},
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
	err := c.send(ctx, "https://api.github.com/graphql", map[string]any{"query": mutation, "variables": map[string]any{"input": input}}, &result)
	if err != nil {
		return "", err
	}
	if len(result.Errors) != 0 {
		return "", errors.New("GitHub declined commit, check branch head, permissions and repository rules")
	}
	commit := result.Data.CreateCommitOnBranch.Commit
	if commit.Parents.TotalCount != 1 || len(commit.Parents.Nodes) != 1 || commit.Parents.Nodes[0].OID != expected {
		return "", errChanged
	}
	return commit.OID, nil
}
