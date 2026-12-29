package hosting

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"unicode"
)

var (
	ErrSetupUnknown = errors.New("Vercel write outcome unknown, inspect the project before continuing")
	setupName       = regexp.MustCompile("^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]$")
	setupMarker     = regexp.MustCompile("^[a-zA-Z0-9_-]{16,80}$")
)

// VercelSetup creates new, initially empty projects only. Marker is a
// persistent, random, non-secret identifier generated for this workflow.
type VercelSetup struct {
	Team, Name, Marker string
	Token              string `json:"-"`
	client             *http.Client
}

// PreparedVercel deploys explicitly from the forge ID recorded when creating
// the repository. Never connect the project to push-triggered Git deployments.
type PreparedVercel struct {
	Client
	Name, RepoID, Marker string
	NeedDatabase         bool
}

func (s VercelSetup) Validate() error {
	if !vercelTeam.MatchString(s.Team) || !setupName.MatchString(s.Name) ||
		strings.Contains(s.Name, "---") || !setupMarker.MatchString(s.Marker) ||
		len(s.Token) < 8 || len(s.Token) > 4096 || strings.Contains(s.Name+s.Team+s.Marker, s.Token) ||
		strings.IndexFunc(s.Token, func(r rune) bool { return r < '!' || r > '~' }) >= 0 {
		return errTarget
	}
	return nil
}

func (s VercelSetup) connect() (Client, error) {
	if err := s.Validate(); err != nil {
		return Client{}, err
	}
	return (Client{Target: Target{Provider: "vercel", Team: s.Team}, Token: s.Token, client: s.client}).secureClient()
}

func (s VercelSetup) Check(ctx context.Context) error {
	c, err := s.connect()
	if err != nil {
		return err
	}
	defer c.client.CloseIdleConnections()
	var team struct {
		ID        string
		Suspended bool
	}
	if err = c.send(ctx, "/v2/teams/"+s.Team, nil, &team); err != nil {
		return err
	}
	if team.ID != s.Team || team.Suspended {
		return errSource
	}
	return requireUnused(ctx, c, "/v9/projects/"+s.Name)
}

func setupWrite(ctx context.Context, c Client, path string, body, out any) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := c.send(ctx, path, body, out); err != nil {
		var e providerHTTPError
		if errors.As(err, &e) {
			switch e.status {
			case 400, 401, 403, 404, 405, 409, 413, 422:
				return err
			}
		}
		return ErrSetupUnknown
	}
	return nil
}

func requireUnused(ctx context.Context, c Client, path string) error {
	err := c.send(ctx, path, nil, &json.RawMessage{})
	if errors.Is(err, providerHTTPError{"vercel", 404}) {
		return nil
	}
	if err != nil {
		return err
	}
	return errors.New("Vercel resource already exists, refusing to take it over")
}

type setupProject struct {
	ID, Name, AccountID                   string
	Link                                  *json.RawMessage
	DisabledAt                            int64
	Paused                                bool
	CustomEnvironments, LatestDeployments []json.RawMessage
	Targets                               map[string]json.RawMessage
}

func (s VercelSetup) matches(p setupProject, id string, empty bool) bool {
	if !vercelProject.MatchString(p.ID) || strings.Contains(p.ID, s.Token) ||
		(id != "" && p.ID != id) || p.Name != s.Name || p.AccountID != s.Team ||
		p.Link != nil || len(p.CustomEnvironments) > 0 || p.Paused || p.DisabledAt != 0 {
		return false
	}
	return !empty || len(p.LatestDeployments) == 0 && len(p.Targets) == 0
}

// A marker in the key allows reconciliation without decrypting or reading
// environment values. Never adopt a same-name project solely by its name.
func (s VercelSetup) markerKey() string {
	return "AGENTMUX_ORIGIN_" + hex.EncodeToString([]byte(s.Marker))
}

func (s VercelSetup) Create(ctx context.Context) (string, error) {
	c, err := s.connect()
	if err != nil {
		return "", err
	}
	defer c.client.CloseIdleConnections()
	if err = requireUnused(ctx, c, "/v9/projects/"+s.Name); err != nil {
		return "", err
	}
	var p setupProject
	body := map[string]any{
		"name":                 s.Name,
		"environmentVariables": []any{map[string]any{"key": s.markerKey(), "type": "plain", "target": []string{"development"}, "value": "1"}},
	}
	if err = setupWrite(ctx, c, "/v11/projects", body, &p); err != nil {
		return "", err
	}
	if !s.matches(p, "", true) {
		return "", ErrSetupUnknown
	}
	if _, _, err = s.inspect(ctx, c, p.ID, true); err != nil {
		return "", ErrSetupUnknown
	}
	return p.ID, nil
}

type setupEnv struct {
	Key, Type, Comment, GitBranch string
	Target                        json.RawMessage
	CustomEnvironmentIDs          []string
}

func (e setupEnv) scoped(target string) bool {
	if e.GitBranch != "" || len(e.CustomEnvironmentIDs) > 0 {
		return false
	}
	var targets []string
	var single string
	return (json.Unmarshal(e.Target, &targets) == nil && len(targets) == 1 && targets[0] == target) ||
		(json.Unmarshal(e.Target, &single) == nil && single == target)
}

type setupInventory struct {
	Envs                     []setupEnv
	HiddenProductionEnvCount int
	Pagination               struct{ Next *json.RawMessage }
}

func (s VercelSetup) inspect(ctx context.Context, c Client, id string, empty bool) (string, map[string]bool, error) {
	key := id
	if id == "" {
		key = s.Name
	} else if !vercelProject.MatchString(id) || strings.Contains(id, s.Token) {
		return "", nil, errTarget
	}
	var p setupProject
	if err := c.send(ctx, "/v9/projects/"+key, nil, &p); err != nil {
		return "", nil, err
	}
	if !s.matches(p, id, empty) {
		return "", nil, errSource
	}
	var raw json.RawMessage
	if err := c.send(ctx, "/v10/projects/"+p.ID+"/env", nil, &raw); err != nil {
		return "", nil, err
	}
	var inv setupInventory
	// Vercel returns either an array or an envelope with a pagination cursor.
	if json.Unmarshal(raw, &inv) != nil && json.Unmarshal(raw, &inv.Envs) != nil {
		return "", nil, errResponse
	}
	if inv.Pagination.Next != nil || inv.HiddenProductionEnvCount != 0 {
		return "", nil, errResponse
	}
	owned := false
	db := map[string]bool{}
	for _, e := range inv.Envs {
		switch e.Key {
		case s.markerKey():
			if owned || !e.scoped("development") {
				return "", nil, errResponse
			}
			owned = true
		case "DATABASE_URL":
			stage := ""
			if e.scoped("preview") {
				stage = "test"
			}
			if e.scoped("production") {
				stage = "production"
			}
			if stage == "" || db[stage] || e.Type != "sensitive" || e.Comment != s.dbComment(stage) {
				return "", nil, errors.New("unexpected DATABASE_URL owner or environment scope, inspect Vercel settings")
			}
			db[stage] = true
		}
	}
	if !owned {
		return "", nil, errors.New("Vercel project ownership marker missing")
	}
	return p.ID, db, nil
}

func (s VercelSetup) InspectProject(ctx context.Context, projectID string) (string, error) {
	c, err := s.connect()
	if err != nil {
		return "", err
	}
	defer c.client.CloseIdleConnections()
	id, _, err := s.inspect(ctx, c, projectID, true)
	return id, err
}

func (s VercelSetup) dbComment(stage string) string { return "AgentMux " + s.Marker + " " + stage }

var neonHost = regexp.MustCompile(`^ep-[a-z0-9-]+-pooler(\.[a-z0-9-]+)+\.neon\.tech(:5432)?$`)

func validDatabase(uri string) bool {
	if len(uri) > 4096 || strings.ContainsAny(uri, "#\\") {
		return false
	}
	u, err := url.Parse(uri)
	if err != nil || (u.Scheme != "postgresql" && u.Scheme != "postgres") ||
		u.User.Username() != "app_owner" || u.EscapedPath() != "/app" || !neonHost.MatchString(u.Host) {
		return false
	}
	if pass, _ := u.User.Password(); pass == "" || strings.IndexFunc(pass, unicode.IsControl) >= 0 {
		return false
	}
	q, err := url.ParseQuery(u.RawQuery)
	if err != nil || len(q["sslmode"]) != 1 || q.Get("sslmode") != "require" {
		return false
	}
	return len(q) == 1 || len(q) == 2 && len(q["channel_binding"]) == 1 && q.Get("channel_binding") == "require"
}

// Database never upserts. Sensitive values may not be read back. Confirm
// ownership and exact environment scope by metadata after every write.
func (s VercelSetup) Database(ctx context.Context, projectID, stage, uri string) error {
	if projectID == "" || (stage != "test" && stage != "production") || !validDatabase(uri) || strings.Contains(uri, s.Token) {
		return errTarget
	}
	c, err := s.connect()
	if err != nil {
		return err
	}
	defer c.client.CloseIdleConnections()
	_, db, err := s.inspect(ctx, c, projectID, true)
	if err != nil {
		return err
	}
	if db[stage] {
		return errors.New("Vercel DATABASE_URL already exists for this stage")
	}
	body := map[string]any{"key": "DATABASE_URL", "type": "sensitive", "comment": s.dbComment(stage), "target": []string{"production"}, "value": uri}
	if stage == "test" {
		body["target"] = []string{"preview"}
	}
	var res struct{ Failed []json.RawMessage }
	if err = setupWrite(ctx, c, "/v10/projects/"+projectID+"/env", body, &res); err != nil {
		return err
	}
	if len(res.Failed) != 0 {
		return ErrSetupUnknown
	}
	_, db, err = s.inspect(ctx, c, projectID, true)
	if err != nil || !db[stage] {
		return ErrSetupUnknown
	}
	return nil
}

func (s VercelSetup) HasDatabase(ctx context.Context, projectID, stage string) error {
	if projectID == "" || stage != "test" && stage != "production" {
		return errTarget
	}
	c, err := s.connect()
	if err != nil {
		return err
	}
	defer c.client.CloseIdleConnections()
	_, db, err := s.inspect(ctx, c, projectID, true)
	if err != nil {
		return err
	}
	if !db[stage] {
		return errors.New("sensitive DATABASE_URL was not found for this environment")
	}
	return nil
}

// preflight verifies the provisioned project before every release. The
// caller has checked that RepoID belongs to the selected repository, and
// a production SHA belongs to its reviewed base branch.
func (p PreparedVercel) preflight(ctx context.Context, c Client) (binding, error) {
	t := c.Target
	s := VercelSetup{Name: p.Name, Marker: p.Marker, Token: c.Token, Team: t.Team}
	if t.Provider != "vercel" || s.Validate() != nil || !gitID.MatchString(p.RepoID) || strings.Contains(p.RepoID, c.Token) {
		return binding{}, errTarget
	}
	if (t.Stage == "test") != (t.Branch == "staging") {
		return binding{}, errStage
	}
	_, db, err := s.inspect(ctx, c, t.Project, false)
	if err != nil {
		return binding{}, err
	}
	if p.NeedDatabase != db[t.Stage] {
		return binding{}, errors.New("Vercel DATABASE_URL configuration does not match the selected environment")
	}
	b := binding{projectName: p.Name, gitType: t.Forge, gitID: p.RepoID, unlinked: true}
	b.Status = "connected"
	b.Name = p.Name + " · preview"
	if t.Stage == "production" {
		b.Name = p.Name + " · production"
	}
	if p.Domain != "" {
		if _, err = s.apex(p.Domain); err != nil || t.Stage != "production" {
			return binding{}, errTarget
		}
	}
	if err = checkReleaseDomains(ctx, c); err != nil {
		return binding{}, err
	}
	if p.Domain != "" {
		b.addDomain(p.Domain)
	}
	return b, nil
}

func (p PreparedVercel) Check(ctx context.Context) (Info, error) {
	c, err := p.Client.connect()
	if err != nil {
		return Info{}, err
	}
	defer c.client.CloseIdleConnections()
	b, err := p.preflight(ctx, c)
	return b.Info, err
}

func (p PreparedVercel) Deploy(ctx context.Context, sha string) (Info, error) {
	if !commitID.MatchString(sha) {
		return Info{}, PreflightError{errTarget}
	}
	c, err := p.Client.connect()
	if err != nil {
		return Info{}, PreflightError{err}
	}
	defer c.client.CloseIdleConnections()
	b, err := p.preflight(ctx, c)
	if err != nil {
		return Info{}, PreflightError{err}
	}
	return c.submit(ctx, b, sha)
}
