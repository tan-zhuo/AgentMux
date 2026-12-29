package hosting

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"regexp"
	"strings"

	"agentmux/internal/plugin"
	"golang.org/x/net/publicsuffix"
)

var (
	vercelCNAME     = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.vercel-dns(-[0-9]{1,4})?\.com$`)
	errDomainInUse  = errors.New("Vercel domain or wildcard is already assigned, select an unused subdomain")
	errVerification = errors.New("complete domain ownership verification in Vercel before continuing")
)

type projectDomain struct {
	Name, ProjectID, GitBranch, CustomEnvironmentID, Redirect string
	Verified                                                  bool
}

func (d projectDomain) matches(id, name string) bool {
	return d.Name == name && d.ProjectID == id && d.GitBranch == "" && d.CustomEnvironmentID == "" && d.Redirect == ""
}

func (s VercelSetup) apex(domain string) (string, error) {
	apex, err := publicsuffix.EffectiveTLDPlusOne(domain)
	if err != nil || apex == domain || net.ParseIP(domain) != nil ||
		strings.ContainsAny(domain, "/@:%#?*") || domain != strings.ToLower(domain) ||
		strings.Contains(domain, strings.ToLower(s.Token)) || plugin.ValidateURL("https://"+domain) != nil {
		return "", errTarget
	}
	return apex, nil
}

func checkUnassigned(ctx context.Context, c Client, domain, apex string) error {
	if err := requireUnused(ctx, c, "/v4/aliases/"+domain); err != nil {
		return err
	}
	var list struct {
		ProjectDomains []projectDomain
		Pagination     struct{ Next *json.RawMessage }
	}
	err := c.send(ctx, "/v1/domains/"+apex+"/project-domains", nil, &list)
	// An externally managed apex may have no entry at Vercel. The create
	// operation itself must still reject conflicts; never force or transfer.
	if errors.Is(err, providerHTTPError{"vercel", 404}) {
		return nil
	}
	if err != nil {
		return err
	}
	if list.ProjectDomains == nil || list.Pagination.Next != nil {
		return errResponse
	}
	for _, d := range list.ProjectDomains {
		name := strings.ToLower(d.Name)
		if name == "" || name == domain || strings.HasPrefix(name, "*.") && strings.HasSuffix(domain, name[1:]) {
			return errDomainInUse
		}
	}
	return nil
}

// CheckDomain catches conflicts before provisioning the repository or DBs.
func (s VercelSetup) CheckDomain(ctx context.Context, domain string) error {
	apex, err := s.apex(domain)
	if err != nil {
		return err
	}
	c, err := s.connect()
	if err != nil {
		return err
	}
	defer c.client.CloseIdleConnections()
	return checkUnassigned(ctx, c, domain, apex)
}

// Project summaries can omit latestDeployments and targets. Before
// assigning a production alias or allowing the DNS write, require a
// separate, explicitly empty inventory scoped to the same project.
func (s VercelSetup) requireVacant(ctx context.Context, c Client, id string) error {
	if _, _, err := s.inspect(ctx, c, id, true); err != nil {
		return err
	}
	var list struct {
		Deployments []json.RawMessage
		Pagination  struct {
			Count *int
			Next  *json.RawMessage
		}
	}
	if err := c.send(ctx, "/v7/deployments?projectId="+id, nil, &list); err != nil {
		return err
	}
	if list.Deployments == nil || list.Pagination.Count == nil || list.Pagination.Next != nil {
		return errResponse
	}
	if len(list.Deployments) != 0 || *list.Pagination.Count != 0 {
		return errors.New("refusing to assign a production hostname to a project with deployments")
	}
	return nil
}

// Bind adds only a production domain to a pristine project. It neither
// assigns an existing deployment nor changes any DNS record.
func (s VercelSetup) Bind(ctx context.Context, projectID, stage, domain string) error {
	apex, err := s.apex(domain)
	if err != nil || stage != "production" || projectID == "" {
		return errTarget
	}
	c, err := s.connect()
	if err != nil {
		return err
	}
	defer c.client.CloseIdleConnections()
	if err = checkUnassigned(ctx, c, domain, apex); err != nil {
		return err
	}
	if err = s.requireVacant(ctx, c, projectID); err != nil {
		return err
	}
	var d projectDomain
	if err = setupWrite(ctx, c, "/v10/projects/"+projectID+"/domains", map[string]string{"name": domain}, &d); err != nil {
		return err
	}
	if !d.matches(projectID, domain) {
		return ErrSetupUnknown
	}
	// An unverified binding may need a TXT challenge. The next read-only
	// step handles it without ever replaying this create operation.
	return nil
}

func verifyDomain(ctx context.Context, c Client, id, domain string) error {
	var d projectDomain
	if err := c.send(ctx, "/v9/projects/"+id+"/domains/"+domain, nil, &d); err != nil {
		return err
	}
	if !d.matches(id, domain) {
		return errSource
	}
	if !d.Verified {
		return errVerification
	}
	return nil
}

// HasDomain reconciles a previous write and returns the unique provider-
// recommended CNAME. The DNS endpoint never comes from a chat message.
func (s VercelSetup) HasDomain(ctx context.Context, projectID, domain string) (string, error) {
	if _, err := s.apex(domain); err != nil || projectID == "" {
		return "", errTarget
	}
	c, err := s.connect()
	if err != nil {
		return "", err
	}
	defer c.client.CloseIdleConnections()
	if err = s.requireVacant(ctx, c, projectID); err != nil {
		return "", err
	}
	if err = verifyDomain(ctx, c, projectID, domain); err != nil {
		return "", err
	}
	var cfg struct {
		RecommendedCNAME []struct {
			Rank  int
			Value string
		}
	}
	if err = c.send(ctx, "/v6/domains/"+domain+"/config", nil, &cfg); err != nil {
		return "", err
	}
	target := ""
	for _, r := range cfg.RecommendedCNAME {
		if r.Rank != 1 {
			continue
		}
		v := strings.TrimSuffix(strings.ToLower(r.Value), ".")
		if target != "" || !vercelCNAME.MatchString(v) || v == domain || strings.Contains(v, strings.ToLower(s.Token)) {
			return "", errResponse
		}
		target = v
	}
	if target == "" {
		return "", errResponse
	}
	return target, nil
}

// A production build is automatically assigned to project aliases. Do not
// publish to a custom domain added outside this workflow. A preview may
// coexist with production domains but must never claim a branch alias.
func checkReleaseDomains(ctx context.Context, c Client) error {
	var list struct {
		Domains    []projectDomain
		Pagination struct{ Next *json.RawMessage }
	}
	id := c.Target.Project
	if err := c.send(ctx, "/v9/projects/"+id+"/domains", nil, &list); err != nil {
		return err
	}
	if list.Domains == nil || list.Pagination.Next != nil {
		return errResponse
	}
	found := c.Domain == ""
	for _, d := range list.Domains {
		if d.Name == "" || !d.matches(id, d.Name) {
			return errSource
		}
		if c.Target.Stage == "test" {
			continue
		}
		if d.Name == c.Domain {
			if !d.Verified {
				return errVerification
			}
			found = true
		} else if !deploymentHost.MatchString(d.Name) {
			return errors.New("Vercel project has an unapproved custom domain")
		}
	}
	if !found {
		return errSource
	}
	return nil
}
