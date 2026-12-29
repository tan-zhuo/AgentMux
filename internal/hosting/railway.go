package hosting

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
)

// Reference: railwayapp/cli src/gql/schema.json and
// src/gql/mutations/strings/ServiceInstanceDeployCommit.graphql.
// No user values are interpolated into GraphQL source.
func (c Client) railway(ctx context.Context, query string, vars map[string]string, result any) error {
	var envelope struct {
		Data   json.RawMessage
		Errors []json.RawMessage
	}
	if err := c.send(ctx, "/graphql/v2", map[string]any{"query": query, "variables": vars}, &envelope); err != nil {
		return err
	}
	if len(envelope.Errors) > 0 {
		return errors.New("Railway rejected the request, check account permissions and service configuration")
	}
	if json.Unmarshal(envelope.Data, result) != nil {
		return errResponse
	}
	return nil
}

type railwayEnvironment struct {
	ID, Name, ProjectID string
	CanAccess           bool
	IsEphemeral         *bool
	DeletedAt           *string
}

type railwayInstance struct {
	ServiceID, EnvironmentID string
	DeletedAt                *string
	Service                  struct {
		ID, ProjectID, Name string
		DeletedAt           *string
	}
	Source  struct{ Repo, Image string }
	Domains struct{ CustomDomains, ServiceDomains []struct{ Domain string } }
}

func (c Client) checkRailway(ctx context.Context) (binding, error) {
	t := c.Target
	const query = `query AgentMuxBinding($environmentId:String!, $serviceId:String!) {
 environment(id:$environmentId){ id name projectId canAccess deletedAt isEphemeral }
 serviceInstance(environmentId:$environmentId,serviceId:$serviceId){
 serviceId environmentId deletedAt
 service { id projectId name deletedAt }
 source { repo image }
 domains {customDomains {domain} serviceDomains {domain}}
 }
 }`
	var d struct {
		Environment     railwayEnvironment
		ServiceInstance railwayInstance
	}
	err := c.railway(ctx, query, map[string]string{"environmentId": t.Environment, "serviceId": t.Service}, &d)
	if err != nil {
		return binding{}, err
	}
	return railwayBinding(t, d.Environment, d.ServiceInstance)
}

// Discovery and the final read before deployment enforce the same source,
// service and stage constraints. A candidate never replaces that final read.
func railwayBinding(t Target, env railwayEnvironment, s railwayInstance) (binding, error) {
	if env.ID != t.Environment || env.ProjectID != t.Project || !env.CanAccess || env.DeletedAt != nil || s.EnvironmentID != env.ID || s.ServiceID != t.Service || s.DeletedAt != nil || s.Service.ID != t.Service || s.Service.ProjectID != t.Project || s.Service.DeletedAt != nil || !validName(s.Service.Name) || !strings.EqualFold(s.Source.Repo, t.Repository) || s.Source.Image != "" {
		return binding{}, errSource
	}
	if t.checkStage(env.Name) != nil || t.Stage == "production" && (env.IsEphemeral == nil || *env.IsEphemeral) {
		return binding{}, errStage
	}
	b := binding{Info: Info{Name: s.Service.Name + " · " + env.Name}}
	for _, v := range append(s.Domains.ServiceDomains, s.Domains.CustomDomains...) {
		b.addDomain(v.Domain)
	}
	return b, nil
}

func (c Client) deployRailway(ctx context.Context, sha string) (Info, error) {
	const query = `mutation AgentMuxRelease($environmentId:String!, $serviceId:String!, $commitSha:String!) {
 serviceInstanceDeployV2(environmentId:$environmentId, serviceId:$serviceId, commitSha:$commitSha)
 }`
	var result struct{ ServiceInstanceDeployV2 string }
	err := c.railway(ctx, query, map[string]string{"environmentId": c.Target.Environment, "serviceId": c.Target.Service, "commitSha": sha}, &result)
	return Info{ID: result.ServiceInstanceDeployV2, Status: "queued"}, err
}

func (c Client) railwayStatus(ctx context.Context, id string) (Info, error) {
	const query = `query AgentMuxStatus($id:String!){deployment(id:$id){id projectId environmentId serviceId status meta}}`
	var result struct {
		Deployment struct {
			ID, ProjectID, EnvironmentID, ServiceID, Status string
			Meta                                            struct{ CommitHash string }
		}
	}
	if err := c.railway(ctx, query, map[string]string{"id": id}, &result); err != nil {
		return Info{}, err
	}
	d := result.Deployment
	if d.ProjectID != c.Target.Project || d.EnvironmentID != c.Target.Environment || d.ServiceID != c.Target.Service {
		return Info{}, errSource
	}
	i := Info{ID: d.ID, SHA: d.Meta.CommitHash, Status: "unknown"}
	switch d.Status {
	case "SUCCESS":
		i.Status = "ready"
	case "QUEUED", "INITIALIZING", "WAITING":
		i.Status = "queued"
	case "BUILDING", "DEPLOYING":
		i.Status = "building"
	case "FAILED", "CRASHED":
		i.Status = "failed"
	case "REMOVING", "REMOVED", "SKIPPED":
		i.Status = "cancelled"
	}
	return i, nil
}
