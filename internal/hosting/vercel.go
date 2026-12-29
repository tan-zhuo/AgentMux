package hosting

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"
)

var deploymentHost = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$`)
var gitID = regexp.MustCompile("^[1-9][0-9]{0,19}$")

type branchMatcher struct{ Type, Pattern string }

// AgentMux supports the standard production and preview targets only. Reject
// any branch mapped to a custom environment before invoking a deployment.
func (m branchMatcher) appliesTo(ref string) bool {
	switch m.Type {
	case "equals":
		return ref == m.Pattern
	case "startsWith":
		return strings.HasPrefix(ref, m.Pattern)
	case "endsWith":
		return strings.HasSuffix(ref, m.Pattern)
	default:
		return true
	}
}

func (c Client) checkVercel(ctx context.Context) (binding, error) {
	t := c.Target
	path := "/v9/projects/" + t.Project
	var p struct {
		ID, AccountID, Name string
		CustomEnvironments  []struct{ BranchMatcher *branchMatcher }
		Link                struct {
			Type, ProductionBranch, Org, Repo, ProjectURL string
			RepoID, ProjectID                             json.Number
		}
	}
	if err := c.send(ctx, path, nil, &p); err != nil {
		return binding{}, err
	}
	if p.ID != t.Project || t.Team != "" && p.AccountID != t.Team || !validName(p.Name) {
		return binding{}, errSource
	}
	l := p.Link
	b := binding{projectName: p.Name, gitType: l.Type}
	switch l.Type {
	case "github", "github-limited":
		if t.Forge != "github" || !strings.EqualFold(l.Org+"/"+l.Repo, t.Repository) {
			return binding{}, errSource
		}
		b.gitID = l.RepoID.String()
	case "gitlab":
		if t.Forge != "gitlab" || !strings.EqualFold(l.ProjectURL, "https://gitlab.com/"+t.Repository) {
			return binding{}, errSource
		}
		b.gitID = l.ProjectID.String()
	default:
		return binding{}, errSource
	}
	if !gitID.MatchString(b.gitID) {
		return binding{}, errSource
	}
	// Preview is the API default. Never submit the production ref as preview
	// even when the provider may infer the environment from the Git branch.
	prod := t.Stage == "production"
	if l.ProductionBranch == "" || prod != (t.Branch == l.ProductionBranch) {
		return binding{}, errStage
	}
	for _, env := range p.CustomEnvironments {
		if m := env.BranchMatcher; m != nil && m.appliesTo(t.Branch) {
			return binding{}, errStage
		}
	}
	b.Name = p.Name + " · preview"
	if prod {
		b.Name = p.Name + " · production"
	}
	var list struct {
		Domains []struct{ Name, ProjectID, GitBranch, CustomEnvironmentID string }
	}
	if err := c.send(ctx, path+"/domains", nil, &list); err != nil {
		return binding{}, err
	}
	for _, d := range list.Domains {
		if d.ProjectID == p.ID && d.CustomEnvironmentID == "" && (prod && d.GitBranch == "" || !prod && d.GitBranch == t.Branch) {
			b.addDomain(d.Name)
		}
	}
	return b, nil
}

func (c Client) vercelDeployment(ctx context.Context, b binding, sha, id string) (Info, error) {
	t := c.Target
	path := "/v13/deployments"
	var body any
	if id != "" {
		path += "/" + id
	} else {
		source := map[string]string{"type": b.gitType, "sha": sha, "ref": t.Branch}
		if t.Forge == "github" {
			source["repoId"] = b.gitID
		} else {
			source["projectId"] = b.gitID
		}
		data := map[string]any{"project": t.Project, "name": b.projectName, "gitSource": source}
		if b.unlinked {
			// Vercel requires projectSettings for a project's first deployment.
			data["projectSettings"] = struct{}{}
		}
		if t.Stage == "production" {
			data["target"] = "production"
		}
		body = data
	}
	var d struct {
		ID, ProjectID, Target, ReadyState, CustomEnvironmentID, URL string
		CustomEnvironment                                           *json.RawMessage
		GitSource                                                   struct{ SHA, Ref, Type string }
		Meta                                                        struct{ GithubCommitSHA, GitlabCommitSHA string }
	}
	if err := c.send(ctx, path, body, &d); err != nil {
		return Info{}, err
	}
	if d.ProjectID != t.Project || d.GitSource.Ref != "" && d.GitSource.Ref != t.Branch || d.GitSource.Type != "" && d.GitSource.Type != t.Forge && !(t.Forge == "github" && d.GitSource.Type == "github-limited") {
		return Info{}, errSource
	}
	if d.CustomEnvironment != nil || d.CustomEnvironmentID != "" || t.Stage == "production" && d.Target != "production" || t.Stage == "test" && d.Target != "" && d.Target != "preview" {
		return Info{}, errStage
	}
	observed := d.GitSource.SHA
	meta := d.Meta.GithubCommitSHA
	if t.Forge == "gitlab" {
		meta = d.Meta.GitlabCommitSHA
	}
	if observed == "" {
		observed = meta
	} else if meta != "" && meta != observed {
		return Info{}, errResponse
	}
	i := Info{ID: d.ID, SHA: observed, Status: "unknown"}
	if deploymentHost.MatchString(d.URL) && !strings.Contains(d.URL, strings.ToLower(c.Token)) {
		i.URL = "https://" + d.URL
	}
	switch d.ReadyState {
	case "READY":
		i.Status = "ready"
	case "QUEUED", "INITIALIZING":
		i.Status = "queued"
	case "BUILDING":
		i.Status = "building"
	case "ERROR", "FAILED":
		i.Status = "failed"
	case "CANCELED":
		i.Status = "cancelled"
	}
	return i, nil
}
