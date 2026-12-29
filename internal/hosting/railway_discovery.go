package hosting

import (
	"context"
	"errors"
	"strings"
	"time"

	"agentmux/internal/forge"
)

// RailwayTarget describes an existing environment binding, not permission to
// deploy. Only IDs and display names of matching services leave this package.
type RailwayTarget struct {
	Project         string `json:"project"`
	Service         string `json:"service"`
	Environment     string `json:"environment"`
	ProjectName     string `json:"projectName"`
	ServiceName     string `json:"serviceName"`
	EnvironmentName string `json:"environmentName"`
}

// Public schema: railwayapp/cli src/gql/schema.json (3124fb465b30).
// apiToken enumerates workspaces available to the bearer token. Avoid me,
// personal details and project-access-token authentication.
func (c Client) railwayWorkspaces(ctx context.Context) ([]string, error) {
	const query = `query AgentMuxRailwayAccess { apiToken { workspaces { id } } }`
	var data struct {
		APIToken struct{ Workspaces []struct{ ID string } }
	}
	if err := c.railway(ctx, query, map[string]string{}, &data); err != nil {
		return nil, err
	}
	if data.APIToken.Workspaces == nil {
		return nil, errResponse
	}
	ids := make([]string, 0, len(data.APIToken.Workspaces))
	seen := make(map[string]bool)
	for _, w := range data.APIToken.Workspaces {
		if !uuid.MatchString(w.ID) || strings.Contains(w.ID, c.Token) || seen[w.ID] {
			return nil, errResponse
		}
		seen[w.ID] = true
		ids = append(ids, w.ID)
	}
	if len(ids) == 0 {
		return nil, errors.New("Railway API token has no accessible workspaces")
	}
	return ids, nil
}

func (c Client) railwayReader() (Client, error) {
	if c.Target.Provider != "railway" || len(c.Token) < 8 {
		return Client{}, errTarget
	}
	return c.secureClient()
}

// CheckRailwayAccess verifies workspace visibility only, without a project.
func (c Client) CheckRailwayAccess(ctx context.Context) error {
	c, err := c.railwayReader()
	if err != nil {
		return err
	}
	defer c.client.CloseIdleConnections()
	_, err = c.railwayWorkspaces(ctx)
	return err
}

// Request the first nested pages together, as in the official CLI's
// Projects.graphql. Follow cursors only on the connection that supplied them.
const (
	railwayServices = `serviceInstances(first:20,after:$instanceAfter){
 pageInfo {hasNextPage endCursor}
 edges {node {serviceId environmentId deletedAt service {id projectId name deletedAt} source {repo image}}}
 }`
	railwayEnvs = `pageInfo {hasNextPage endCursor}
 edges {node {id name projectId canAccess deletedAt isEphemeral ` + railwayServices + `}}`
	railwayProjectsQuery = `query AgentMuxRailwayProjects($workspaceId:String!, $after:String, $instanceAfter:String) {
 projects(workspaceId:$workspaceId,includeDeleted:false,first:8,after:$after){
 pageInfo {hasNextPage endCursor}
 edges {node {id name workspaceId deletedAt environments(first:10){` + railwayEnvs + `}}}
 }}`
	railwayEnvsQuery = `query AgentMuxRailwayEnvironments($projectId:String!, $after:String, $instanceAfter:String) {
 environments(projectId:$projectId,first:10,after:$after){` + railwayEnvs + `}
 }`
	railwayServicesQuery = `query AgentMuxRailwayServices($id:String!, $instanceAfter:String!) {
 environment(id:$id){id name projectId canAccess deletedAt isEphemeral ` + railwayServices + `}
 }`
)

type railwayPage[T any] struct {
	Edges    []struct{ Node T }
	PageInfo struct {
		HasNextPage *bool
		EndCursor   string
	}
}
type railwayProject struct {
	ID, Name, WorkspaceID string
	DeletedAt             *string
	Environments          railwayPage[railwayEnv]
}
type railwayEnv struct {
	railwayEnvironment
	ServiceInstances railwayPage[railwayInstance]
}

const railwayMaxPages = 32

var errRailwayLimit = errors.New("Railway discovery limit reached, narrow the token scope or select a target by ID")

type railwayScan struct {
	client  Client
	pages   int
	matches []RailwayTarget
	seen    map[[3]string]bool
}

func (s *railwayScan) fetch(ctx context.Context, query string, vars map[string]string, result any) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	for _, value := range vars {
		if strings.Contains(value, s.client.Token) {
			return errResponse
		}
	}
	if s.pages >= railwayMaxPages {
		return errRailwayLimit
	}
	s.pages++
	return s.client.railway(ctx, query, vars, result)
}

func railwayPages[T any](first *railwayPage[T], size int, load func(string) (railwayPage[T], error), visit func(T) error) error {
	seen := make(map[string]bool)
	cursor := ""
	for {
		var p railwayPage[T]
		if first != nil {
			p, first = *first, nil
		} else {
			var err error
			p, err = load(cursor)
			if err != nil {
				return err
			}
		}
		if p.Edges == nil || len(p.Edges) > size || p.PageInfo.HasNextPage == nil {
			return errResponse
		}
		for _, edge := range p.Edges {
			if err := visit(edge.Node); err != nil {
				return err
			}
		}
		if !*p.PageInfo.HasNextPage {
			return nil
		}
		cursor = p.PageInfo.EndCursor
		if len(p.Edges) == 0 || cursor == "" || len(cursor) > 1024 || seen[cursor] {
			return errResponse
		}
		seen[cursor] = true
	}
}

// RailwayTargets lists existing GitHub-backed services visible to this
// account or workspace token. Fail the entire scan on errors or truncation:
// an incomplete list could make an ambiguous repository appear unique.
func (c Client) RailwayTargets(ctx context.Context) ([]RailwayTarget, error) {
	t := c.Target
	if t.Forge != "github" || t.Repository == "" || forge.RepositoryPath(t.Forge, t.Repository) != t.Repository ||
		t.Stage != "test" && t.Stage != "production" {
		return nil, errTarget
	}
	c, err := c.railwayReader()
	if err != nil {
		return nil, err
	}
	defer c.client.CloseIdleConnections()
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	ids, err := c.railwayWorkspaces(ctx)
	if err != nil {
		return nil, err
	}
	if len(ids) > railwayMaxPages {
		return nil, errRailwayLimit
	}
	s := railwayScan{client: c, matches: []RailwayTarget{}, seen: make(map[[3]string]bool)}
	for _, id := range ids {
		if err := s.workspace(ctx, id); err != nil {
			return nil, err
		}
	}
	return s.matches, nil
}

func (s *railwayScan) workspace(ctx context.Context, id string) error {
	return railwayPages(nil, 8, func(cursor string) (railwayPage[railwayProject], error) {
		var data struct{ Projects railwayPage[railwayProject] }
		vars := map[string]string{"workspaceId": id}
		if cursor != "" {
			vars["after"] = cursor
		}
		err := s.fetch(ctx, railwayProjectsQuery, vars, &data)
		return data.Projects, err
	}, func(p railwayProject) error {
		if p.WorkspaceID != id || !uuid.MatchString(p.ID) {
			return errResponse
		}
		if p.DeletedAt != nil {
			return nil
		}
		return s.project(ctx, p)
	})
}

func (s *railwayScan) project(ctx context.Context, p railwayProject) error {
	return railwayPages(&p.Environments, 10, func(cursor string) (railwayPage[railwayEnv], error) {
		var data struct{ Environments railwayPage[railwayEnv] }
		err := s.fetch(ctx, railwayEnvsQuery, map[string]string{"projectId": p.ID, "after": cursor}, &data)
		return data.Environments, err
	}, func(env railwayEnv) error {
		if env.ProjectID != p.ID || !uuid.MatchString(env.ID) {
			return errResponse
		}
		if !env.CanAccess || env.DeletedAt != nil || s.client.Target.checkStage(env.Name) != nil {
			return nil
		}
		return s.services(ctx, p, env)
	})
}

func (s *railwayScan) services(ctx context.Context, p railwayProject, env railwayEnv) error {
	return railwayPages(&env.ServiceInstances, 20, func(cursor string) (railwayPage[railwayInstance], error) {
		var data struct{ Environment railwayEnv }
		err := s.fetch(ctx, railwayServicesQuery, map[string]string{"id": env.ID, "instanceAfter": cursor}, &data)
		next := data.Environment
		if err == nil && (next.ID != env.ID || next.ProjectID != p.ID || next.Name != env.Name || !next.CanAccess || next.DeletedAt != nil) {
			return railwayPage[railwayInstance]{}, errResponse
		}
		env = next
		return next.ServiceInstances, err
	}, func(i railwayInstance) error {
		t := s.client.Target
		t.Project, t.Environment, t.Service = p.ID, env.ID, i.ServiceID
		b, err := railwayBinding(t, env.railwayEnvironment, i)
		if err != nil {
			return nil
		}
		if !uuid.MatchString(i.ServiceID) || !validName(p.Name) || !validName(b.Name) ||
			strings.Contains(p.Name+b.Name+p.ID+env.ID+i.ServiceID, s.client.Token) {
			return errResponse
		}
		key := [3]string{p.ID, env.ID, i.ServiceID}
		if s.seen[key] {
			return nil
		}
		if len(s.matches) >= 100 {
			return errRailwayLimit
		}
		s.seen[key] = true
		s.matches = append(s.matches, RailwayTarget{
			Project: p.ID, Service: i.ServiceID, Environment: env.ID,
			ProjectName: p.Name, ServiceName: i.Service.Name, EnvironmentName: env.Name,
		})
		return nil
	})
}
