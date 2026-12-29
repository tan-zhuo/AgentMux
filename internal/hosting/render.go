package hosting

import (
	"context"
	"regexp"
	"slices"
	"strings"
)

var renderEnvironment = regexp.MustCompile("^evm-[a-zA-Z0-9]{1,96}$")

// Render has no stage selector on the deploy call. Verify the current parent
// environment by ID and membership immediately before posting to the service.
func (c Client) checkRender(ctx context.Context) (binding, error) {
	t := c.Target
	path := "/services/" + t.Service
	var s struct {
		ID, Name, Branch, Repo, EnvironmentID, Type, Suspended, ImagePath, BuildSourceID string
		ServiceDetails                                                                   struct{ URL string }
	}
	if err := c.send(ctx, path, nil, &s); err != nil {
		return binding{}, err
	}
	want := "https://" + t.Forge + ".com/" + t.Repository
	// Render's commitId selector is not supported for cron jobs.
	switch s.Type {
	case "web_service", "static_site", "background_worker", "private_service":
	default:
		return binding{}, errSource
	}
	if s.ID != t.Service || s.Branch != t.Branch || !validName(s.Name) || s.Suspended != "not_suspended" ||
		s.ImagePath != "" || s.BuildSourceID != "" ||
		!(strings.EqualFold(s.Repo, want) || strings.EqualFold(s.Repo, want+".git")) {
		return binding{}, errSource
	}
	if !renderEnvironment.MatchString(s.EnvironmentID) {
		return binding{}, errStage
	}
	var env struct {
		ID, Name   string
		ServiceIDs []string
	}
	if err := c.send(ctx, "/environments/"+s.EnvironmentID, nil, &env); err != nil {
		return binding{}, err
	}
	if env.ID != s.EnvironmentID || !slices.Contains(env.ServiceIDs, s.ID) || t.checkStage(env.Name) != nil {
		return binding{}, errStage
	}
	b := binding{Info: Info{Name: s.Name + " · " + env.Name}}
	if s.Type == "web_service" || s.Type == "static_site" {
		if domain, ok := strings.CutPrefix(s.ServiceDetails.URL, "https://"); ok {
			b.addDomain(strings.TrimSuffix(domain, "/"))
		}
		var list []struct{ CustomDomain struct{ Name string } }
		if err := c.send(ctx, path+"/custom-domains", nil, &list); err != nil {
			return binding{}, err
		}
		for _, d := range list {
			b.addDomain(d.CustomDomain.Name)
		}
	}
	return b, nil
}

func (c Client) renderDeployment(ctx context.Context, sha, id string) (Info, error) {
	var result struct {
		ID, Status string
		Commit     struct{ ID string }
	}
	path := "/services/" + c.Target.Service + "/deploys"
	var body any
	if id != "" {
		path += "/" + id
	} else {
		body = map[string]string{"commitId": sha}
	}
	if err := c.send(ctx, path, body, &result); err != nil {
		return Info{}, err
	}
	i := Info{ID: result.ID, SHA: result.Commit.ID, Status: "unknown"}
	switch result.Status {
	case "live":
		i.Status = "ready"
	case "queued", "created":
		i.Status = "queued"
	case "build_in_progress", "pre_deploy_in_progress", "update_in_progress":
		i.Status = "building"
	case "build_failed", "pre_deploy_failed", "update_failed":
		i.Status = "failed"
	case "canceled", "deactivated":
		i.Status = "cancelled"
	}
	return i, nil
}
