// Package hosting prepares provider projects and releases existing Git commits.
// It never accepts a user-provided API URL, hook, or provider script.
package hosting

import (
	"context"
	"errors"
	"net"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"unicode"

	"agentmux/internal/forge"
	"agentmux/internal/plugin"
)

// Target's IDs refer to the provider, not to AgentMux projects or employees.
type Target struct {
	Provider    string `json:"provider"`
	Project     string `json:"project"`
	Service     string `json:"service"`
	Environment string `json:"environment"`
	Team        string `json:"team"`
	Stage       string `json:"stage"`
	Forge       string `json:"forge"`
	Repository  string `json:"repository"`
	Branch      string `json:"branch"`
}

type Client struct {
	Target Target
	Domain string
	Token  string       `json:"-"`
	client *http.Client // package-local protocol tests
	// Recheck revocable credentials after remote preflight and immediately
	// before submitting a Railway deployment.
	BeforeRailwayDeploy func() error `json:"-"`
}

type Info struct {
	URL     string   `json:"url,omitempty"`
	Name    string   `json:"name"`
	ID      string   `json:"id"`
	Status  string   `json:"status"`
	SHA     string   `json:"sha"`
	Domains []string `json:"domains"`
}

var (
	errTarget     = errors.New("invalid hosting provider, target IDs, environment or Git source")
	errResponse   = errors.New("incomplete or unexpected hosting provider response")
	errSource     = errors.New("hosting project, repository or branch does not match the configured target")
	errStage      = errors.New("hosting environment does not match the configured stage")
	errDeploy     = errors.New("deployment outcome uncertain, verify the provider dashboard before retrying")
	vercelProject = regexp.MustCompile("^prj_[a-zA-Z0-9]{1,96}$")
	vercelTeam    = regexp.MustCompile("^team_[a-zA-Z0-9]{1,96}$")
	renderService = regexp.MustCompile("^srv-[a-zA-Z0-9]{1,96}$")
	uuid          = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")
)

func (t Target) Validate() error {
	if t.Stage != "test" && t.Stage != "production" {
		return errTarget
	}
	if err := forge.Validate(t.Forge, t.Repository, t.Branch); err != nil {
		return err
	}
	switch t.Provider {
	case "vercel":
		if vercelProject.MatchString(t.Project) && (t.Team == "" || vercelTeam.MatchString(t.Team)) && t.Service == "" && t.Environment == "" {
			return nil
		}
	case "railway":
		if t.Forge == "github" && t.Team == "" && uuid.MatchString(t.Project) && uuid.MatchString(t.Service) && uuid.MatchString(t.Environment) {
			return nil
		}
	case "render":
		if t.Team == "" && t.Project == "" && t.Environment == "" && renderService.MatchString(t.Service) {
			return nil
		}
	}
	return errTarget
}

func (t Target) checkStage(name string) error {
	switch strings.ToLower(name) {
	case "production", "prod":
		if t.Stage == "production" {
			return nil
		}
	case "test", "staging", "preview", "qa", "development", "dev", "testing":
		if t.Stage == "test" {
			return nil
		}
	}
	return errStage
}

var (
	commitID         = regexp.MustCompile("^[a-f0-9]{40}$")
	vercelDeployment = regexp.MustCompile("^dpl_[a-zA-Z0-9]{1,96}$")
	renderDeployment = regexp.MustCompile("^dep-[a-zA-Z0-9]{1,96}$")
)

func (t Target) validID(id string) bool {
	switch t.Provider {
	case "vercel":
		return vercelDeployment.MatchString(id)
	case "render":
		return renderDeployment.MatchString(id)
	case "railway":
		return uuid.MatchString(id)
	}
	return false
}

func (i *Info) addDomain(name string) {
	name = strings.ToLower(name)
	if len(i.Domains) < 100 && net.ParseIP(name) == nil && !strings.ContainsAny(name, "/:@") && plugin.ValidateURL("https://"+name) == nil && !slices.Contains(i.Domains, name) {
		i.Domains = append(i.Domains, name)
	}
}

type binding struct {
	Info
	projectName, gitID, gitType string
	unlinked                    bool
}

func validName(s string) bool {
	return strings.TrimSpace(s) != "" && len(s) <= 180 && strings.IndexFunc(s, func(r rune) bool { return !unicode.IsPrint(r) || strings.ContainsRune("<>", r) }) < 0
}

func (c Client) inspect(ctx context.Context) (binding, error) {
	var b binding
	var err error
	switch c.Target.Provider {
	case "vercel":
		b, err = c.checkVercel(ctx)
	case "railway":
		b, err = c.checkRailway(ctx)
	case "render":
		b, err = c.checkRender(ctx)
	default:
		return binding{}, errTarget
	}
	if err != nil {
		return binding{}, err
	}
	if !validName(b.Name) || strings.Contains(b.Name, c.Token) {
		return binding{}, errResponse
	}
	for _, name := range b.Domains {
		if strings.Contains(name, strings.ToLower(c.Token)) {
			return binding{}, errResponse
		}
	}
	if c.Domain != "" && !slices.Contains(b.Domains, strings.ToLower(c.Domain)) {
		return binding{}, errors.New("configured domain was not found on this hosting target")
	}
	b.Status = "connected"
	return b, nil
}

// Check verifies the linked project and reports observed domain names. This
// does not verify DNS, TLS, write permissions or the health of a live site.
func (c Client) Check(ctx context.Context) (Info, error) {
	c, err := c.connect()
	if err != nil {
		return Info{}, err
	}
	defer c.client.CloseIdleConnections()
	b, err := c.inspect(ctx)
	return b.Info, err
}

// PreflightError indicates that the client did not issue a deployment.
// All other errors from Deploy must be treated as potentially committed.
type PreflightError struct{ error }

// Deploy repeats preflight on the write path. Never pass an unconfirmed SHA.
// An ID confirms submission only. Verify readiness and the observed SHA via Status.
func (c Client) Deploy(ctx context.Context, sha string) (Info, error) {
	if !commitID.MatchString(sha) {
		return Info{}, PreflightError{errTarget}
	}
	c, err := c.connect()
	if err != nil {
		return Info{}, PreflightError{err}
	}
	defer c.client.CloseIdleConnections()
	b, err := c.inspect(ctx)
	if err != nil {
		return Info{}, PreflightError{err}
	}
	return c.submit(ctx, b, sha)
}

func (c Client) submit(ctx context.Context, b binding, sha string) (Info, error) {
	err := ctx.Err()
	if err != nil {
		return Info{}, PreflightError{err}
	}
	var i Info
	switch c.Target.Provider {
	case "vercel":
		i, err = c.vercelDeployment(ctx, b, sha, "")
	case "railway":
		if c.BeforeRailwayDeploy != nil {
			if err := c.BeforeRailwayDeploy(); err != nil {
				return Info{}, PreflightError{err}
			}
			if err := ctx.Err(); err != nil {
				return Info{}, PreflightError{err}
			}
		}
		i, err = c.deployRailway(ctx, sha)
	case "render":
		i, err = c.renderDeployment(ctx, sha, "")
	}
	if err != nil || !c.validResult(i) || i.SHA != "" && i.SHA != sha {
		return Info{}, errDeploy
	}
	if i.SHA == "" && i.Status == "ready" {
		i.Status = "unknown"
	}
	i.Name, i.Domains = b.Name, b.Domains
	return i, nil
}

func (c Client) validResult(i Info) bool {
	return c.Target.validID(i.ID) && !strings.Contains(i.ID, c.Token) && (i.SHA == "" || commitID.MatchString(i.SHA) && !strings.Contains(i.SHA, c.Token))
}

// Status only polls the exact operation. A missing SHA cannot prove success.
func (c Client) Status(ctx context.Context, id string) (Info, error) {
	if !c.Target.validID(id) {
		return Info{}, errTarget
	}
	c, err := c.connect()
	if err != nil {
		return Info{}, err
	}
	defer c.client.CloseIdleConnections()
	var i Info
	switch c.Target.Provider {
	case "vercel":
		i, err = c.vercelDeployment(ctx, binding{}, "", id)
	case "railway":
		i, err = c.railwayStatus(ctx, id)
	case "render":
		i, err = c.renderDeployment(ctx, "", id)
	}
	if err != nil {
		return Info{}, err
	}
	if i.ID != id || !c.validResult(i) {
		return Info{}, errResponse
	}
	if i.SHA == "" && i.Status == "ready" {
		i.Status = "unknown"
	}
	return i, nil
}
