package bootstrap

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"unicode"
)

// Neon API v2 (public-v2-for-users.gen.yaml in @neondatabase/api-client).
// Stages get independent projects, not branches cloned from production.
const (
	neonRoot           = "https://console.neon.tech/api/v2"
	neonMaxCU          = 0.25
	neonSuspendSeconds = 300
)

var (
	neonID           = regexp.MustCompile("^[a-z0-9][a-z0-9-]{0,59}$")
	neonName         = regexp.MustCompile("^[a-z0-9][a-z0-9-]{0,127}$")
	neonRegion       = regexp.MustCompile("^(aws|azure)-[a-z0-9][a-z0-9-]{0,53}$")
	errNeonScope     = errors.New("请核对 Neon 组织、区域和项目权限")
	errNeonCollision = errors.New("Neon 已有同名项目，不会接管已有数据库")
	errNeonMissing   = errors.New("无法确认 Neon 项目的归属或创建标识，请在平台核对")
	errNeonDB        = errors.New("无法验证 Neon 数据库、连接角色或计算端点，请核对平台配置")
)

func (n Neon) Validate() error {
	if !validDataToken(n.Token) || !validDataMarker(n.Marker) || !strings.HasSuffix(n.Name, "-"+n.Stage+"-"+n.Marker[:12]) || !neonID.MatchString(n.Org) || !neonName.MatchString(n.Name) || !neonRegion.MatchString(n.Region) ||
		n.Stage != "test" && n.Stage != "production" || strings.Contains(n.Org+n.Name+n.Region+n.Marker, n.Token) {
		return errDataTarget
	}
	return nil
}

type neonProject struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Org       string `json:"org_id"`
	Region    string `json:"region_id"`
	Passwords bool   `json:"store_passwords"`
	Deleted   string `json:"deleted_at"`
}

func (n Neon) owns(p neonProject) bool {
	return neonID.MatchString(p.ID) && !strings.Contains(p.ID, n.Token) && p.Name == n.Name && p.Org == n.Org && p.Region == n.Region && p.Passwords && p.Deleted == ""
}

// A search result with omitted projects or a continuation does not establish
// absence. Fail closed. Creation names include a random per-request suffix.
func (n Neon) find(ctx context.Context, client *http.Client) (string, error) {
	var list struct {
		Projects   []neonProject
		Missing    []string `json:"unavailable_project_ids"`
		Pagination struct{ Cursor string }
	}
	if err := sendData(ctx, client, n.Token, neonRoot+"/projects?limit=100&org_id="+n.Org+"&search="+n.Name, nil, &list); err != nil {
		return "", err
	}
	if list.Projects == nil || len(list.Missing) != 0 || len(list.Projects) >= 100 || list.Pagination.Cursor != "" {
		return "", errDataResponse
	}
	id := ""
	for _, p := range list.Projects {
		if p.Org != n.Org || !neonID.MatchString(p.ID) || p.Name == "" {
			return "", errNeonScope
		}
		if strings.EqualFold(n.Name, p.Name) {
			if id != "" || !n.owns(p) {
				return "", errNeonCollision
			}
			id = p.ID
		}
	}
	return id, nil
}

func (n Neon) check(ctx context.Context, client *http.Client) error {
	var org struct{ ID string }
	if err := sendData(ctx, client, n.Token, neonRoot+"/organizations/"+n.Org, nil, &org); err != nil {
		return err
	}
	if org.ID != n.Org {
		return errNeonScope
	}
	var options struct {
		Regions []struct {
			Region string `json:"region_id"`
		}
	}
	if err := sendData(ctx, client, n.Token, neonRoot+"/regions?org_id="+n.Org, nil, &options); err != nil {
		return err
	}
	for _, loc := range options.Regions {
		if loc.Region == n.Region {
			id, err := n.find(ctx, client)
			if err != nil {
				return err
			}
			if id != "" {
				return errNeonCollision
			}
			return nil
		}
	}
	return errNeonScope
}
func (n Neon) Check(ctx context.Context) error {
	if err := n.Validate(); err != nil {
		return err
	}
	client := dataClient(n.client)
	defer client.CloseIdleConnections()
	return n.check(ctx, client)
}

// Create intentionally returns only the receipt. The application checkpoints
// this ID before polling Inspect for readiness and a fresh secret. Creation
// responses may include passwords, which are never copied into Database.
func (n Neon) Create(ctx context.Context) (Database, error) {
	if err := n.Validate(); err != nil {
		return Database{}, err
	}
	client := dataClient(n.client)
	defer client.CloseIdleConnections()
	if err := n.check(ctx, client); err != nil {
		return Database{}, err
	}
	project := map[string]any{
		"org_id": n.Org, "region_id": n.Region, "name": n.Name, "store_passwords": true,
		"branch": map[string]any{
			"name": n.Stage, "database_name": "app", "role_name": "app_owner",
			"annotations": map[string]string{"agentmux-project": n.Name, "agentmux-stage": n.Stage, "agentmux-request": n.Marker},
		},
		"default_endpoint_settings": map[string]any{"autoscaling_limit_min_cu": neonMaxCU, "autoscaling_limit_max_cu": neonMaxCU, "suspend_timeout_seconds": neonSuspendSeconds},
	}
	var reply struct{ Project neonProject }
	if err := sendData(ctx, client, n.Token, neonRoot+"/projects", map[string]any{"project": project}, &reply); err != nil {
		return Database{}, err
	}
	if !n.owns(reply.Project) {
		return Database{}, ErrDataUnknown
	}
	return Database{ID: reply.Project.ID, Name: n.Name}, nil
}

type neonBranch struct {
	ID, Name string
	Project  string `json:"project_id"`
	State    string `json:"current_state"`
	Default  bool   `json:"default"`
	Parent   string `json:"parent_id"`
}
type neonAnnotation struct {
	Object struct{ ID, Type string }
	Value  map[string]string
}
type neonEndpoint struct {
	ID, Host, Type string
	Project        string  `json:"project_id"`
	Branch         string  `json:"branch_id"`
	Region         string  `json:"region_id"`
	State          string  `json:"current_state"`
	Disabled       *bool   `json:"disabled"`
	MaxCU          float64 `json:"autoscaling_limit_max_cu"`
	Suspend        *int    `json:"suspend_timeout_seconds"`
}

func (n Neon) resource(ctx context.Context, client *http.Client, id string) (Database, neonBranch, error) {
	var item struct{ Project neonProject }
	path := neonRoot + "/projects/" + id
	if err := sendData(ctx, client, n.Token, path, nil, &item); err != nil {
		return Database{}, neonBranch{}, err
	}
	if item.Project.ID != id || !n.owns(item.Project) {
		return Database{}, neonBranch{}, errNeonMissing
	}
	var list struct {
		Branches    []neonBranch
		Annotations map[string]neonAnnotation
	}
	if err := sendData(ctx, client, n.Token, path+"/branches", nil, &list); err != nil {
		return Database{}, neonBranch{}, err
	}
	var found neonBranch
	for _, b := range list.Branches {
		if !b.Default {
			continue
		}
		a := list.Annotations[b.ID]
		if found.ID != "" || !strings.HasPrefix(b.ID, "br-") || !neonID.MatchString(b.ID) || b.Project != id || b.Name != n.Stage || b.Parent != "" ||
			a.Object.Type != "console/branch" || a.Object.ID != b.ID || a.Value["agentmux-project"] != n.Name || a.Value["agentmux-stage"] != n.Stage || a.Value["agentmux-request"] != n.Marker {
			return Database{}, neonBranch{}, errNeonMissing
		}
		found = b
	}
	if found.ID != "" {
		return Database{ID: id, Name: n.Name}, found, nil
	}
	return Database{}, neonBranch{}, errNeonMissing
}

// Inspect is read-only even when no ID was checkpointed after a timeout.
// Never derive a password from a partial response or guess another branch.
func (n Neon) Inspect(ctx context.Context, id string) (Database, error) {
	if err := n.Validate(); err != nil {
		return Database{}, err
	}
	client := dataClient(n.client)
	defer client.CloseIdleConnections()
	if id == "" {
		found, err := n.find(ctx, client)
		if err != nil {
			return Database{}, err
		}
		id = found
	}
	if !neonID.MatchString(id) || strings.Contains(id, n.Token) {
		return Database{}, errNeonMissing
	}
	db, branch, err := n.resource(ctx, client, id)
	if err != nil {
		return Database{}, err
	}
	if branch.State == "init" || branch.State == "resetting" {
		return db, nil
	}
	if branch.State != "ready" {
		return Database{}, errNeonDB
	}
	root := neonRoot + "/projects/" + id
	var status struct {
		Operations []struct {
			Project string `json:"project_id"`
			Status  string
		}
	}
	if err := sendData(ctx, client, n.Token, root+"/operations", nil, &status); err != nil {
		return Database{}, err
	}
	if status.Operations == nil {
		return Database{}, errDataResponse
	}
	for _, op := range status.Operations {
		if op.Project != id {
			return Database{}, errNeonDB
		}
		switch op.Status {
		case "running", "scheduling", "cancelling":
			return db, nil
		case "finished", "skipped":
		default:
			return Database{}, errNeonDB
		}
	}
	var endpoints struct{ Endpoints []neonEndpoint }
	if err := sendData(ctx, client, n.Token, root+"/endpoints", nil, &endpoints); err != nil {
		return Database{}, err
	}
	var ep neonEndpoint
	for _, e := range endpoints.Endpoints {
		if e.Branch == branch.ID && e.Type == "read_write" {
			if ep.ID != "" || e.Project != id || !strings.HasPrefix(e.ID, "ep-") || !neonID.MatchString(e.ID) || e.Region != n.Region || e.Disabled == nil || *e.Disabled ||
				!strings.HasPrefix(e.Host, e.ID+".") || !strings.HasSuffix(e.Host, ".neon.tech") || !dnsHost(e.Host) {
				return Database{}, errNeonDB
			}
			// The API permits zero for the default (five minutes) and
			// -1 for never. Reject a larger compute or disabled suspension.
			if e.MaxCU != neonMaxCU || e.Suspend == nil || *e.Suspend < 0 || *e.Suspend > neonSuspendSeconds {
				return Database{}, errors.New("Neon 计算规格或自动休眠时间超出初始化范围，请在平台核对用量")
			}
			ep = e
		}
	}
	switch ep.State {
	case "init":
		return db, nil
	case "idle", "active":
	default:
		return Database{}, errNeonDB
	}
	var record struct {
		Database struct {
			Branch string `json:"branch_id"`
			Name   string `json:"name"`
			Owner  string `json:"owner_name"`
		}
	}
	if err = sendData(ctx, client, n.Token, root+"/branches/"+branch.ID+"/databases/app", nil, &record); err != nil {
		return Database{}, err
	}
	if record.Database.Branch != branch.ID || record.Database.Name != "app" || record.Database.Owner != "app_owner" {
		return Database{}, errNeonDB
	}
	var reply struct{ URI string }
	path := root + "/connection_uri?branch_id=" + branch.ID + "&database_name=app&endpoint_id=" + ep.ID + "&pooled=true&role_name=app_owner"
	if err = sendData(ctx, client, n.Token, path, nil, &reply); err != nil {
		return Database{}, err
	}
	if !validNeonURI(reply.URI, ep) || strings.Contains(reply.URI, n.Token) {
		return Database{}, errNeonDB
	}
	db.URI, db.Ready = reply.URI, true
	return db, nil
}

func validNeonURI(raw string, ep neonEndpoint) bool {
	if len(raw) > 4096 || strings.ContainsAny(raw, "#\\") {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "postgresql" && u.Scheme != "postgres" || u.User == nil || u.User.Username() != "app_owner" || u.EscapedPath() != "/app" {
		return false
	}
	host := ep.ID + "-pooler" + strings.TrimPrefix(ep.Host, ep.ID)
	if !dnsHost(host) || u.Host != host && u.Host != host+":5432" {
		return false
	}
	if pwd, ok := u.User.Password(); !ok || pwd == "" || strings.IndexFunc(pwd, unicode.IsControl) >= 0 {
		return false
	}
	q, err := url.ParseQuery(u.RawQuery)
	if err != nil || q.Get("sslmode") != "require" {
		return false
	}
	for k, v := range q {
		if len(v) != 1 || k != "sslmode" && (k != "channel_binding" || v[0] != "require") {
			return false
		}
	}
	return true
}
