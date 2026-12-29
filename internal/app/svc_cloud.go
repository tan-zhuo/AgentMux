package app

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"agentmux/internal/cloudlogin"
	"agentmux/internal/hosting"
	"agentmux/internal/memory"
	"agentmux/internal/plugin"

	"github.com/google/uuid"
)

// Only the Wails instance on the local desktop may use the OS user's
// authenticated CLIs. The web registry always has a separate restricted instance.
type CloudService struct {
	provision       setupOperation
	hosting         func(launchBinding, DeliveryRepo) launchProvider
	railwayCheck    func(context.Context, hosting.Client) error
	railwayDiscover func(context.Context, hosting.Client) ([]hosting.RailwayTarget, error)
	bossTurn        func(context.Context, pluginBook, string, string, string, string) (string, error)
	forge           func(deliveryRepoSecret) deliveryForge
	turn            deliveryTurn
	core            *Core
	desktop         bool
	inspect         func(context.Context, string) (cloudlogin.Status, error)
	run             func(context.Context, ...string) (string, error)
	hosted          func(string, string) hostedClient
}

type hostedClient interface {
	Get(context.Context, string) (plugin.HostedEnvironment, error)
	List(context.Context) (plugin.HostedList, error)
	Create(context.Context, plugin.HostedSpec, string) (plugin.HostedEnvironment, error)
	Validate(plugin.HostedSpec) error
}

func NewCloudService(core *Core, desktop bool) *CloudService {
	return &CloudService{core: core, desktop: desktop, inspect: cloudlogin.Inspect, run: codexCloud,
		hosted: func(provider, key string) hostedClient { return plugin.Hosted{Provider: provider, Key: key} }}
}
func (s *CloudService) ServiceName() string { return "CloudService" }

type CloudInput struct {
	Name          string `json:"name"`
	Provider      string `json:"provider"`
	AgentID       string `json:"agentId"`
	EnvironmentID string `json:"environmentId"`
	Repository    string `json:"repository"`
	Branch        string `json:"branch"`
	Identity      string `json:"identity"`
}

type CloudAccount struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Provider        string `json:"provider"`
	AgentID         string `json:"agentId"`
	EnvironmentID   string `json:"environmentId"`
	Repository      string `json:"repository"`
	Branch          string `json:"branch"`
	Label           string `json:"label"`
	Status          string `json:"status"`
	Mode            string `json:"mode"`
	CheckedAt       int64  `json:"checkedAt"`
	TaskID          string `json:"taskId"`
	ProjectMismatch bool   `json:"projectMismatch"`
}
type CloudState struct {
	Revision int64          `json:"revision"`
	Desktop  bool           `json:"desktop"`
	Accounts []CloudAccount `json:"accounts"`
}

// The encrypted plugin book is shared for atomic group deletion and backup.
// Its public plugin and cloud projections are disjoint and contain no key.
type cloudBinding struct {
	Account                CloudAccount
	Project, Identity, Key string
	BootAttempted          bool
	ScopeStamp             string `json:",omitempty"`
}

// Old groups keep their empty generation until the project changes.
// A -> B -> A must not make previously detached accounts current again.
func (e cloudBinding) matches(g RoomGroup) bool {
	return e.Project == g.ProjectID && e.ScopeStamp == g.ScopeStamp
}

func personal(p string) bool       { return p == "codex" || p == "claude" }
func hostedProvider(p string) bool { return p == "openai" || p == "anthropic" }

var (
	errDesktopLogin = errors.New("personal accounts require the local AgentMux desktop")
	errCloudScope   = errors.New("cloud account scope changed, check the project and employee")
	errCloudUnknown = errors.New("request outcome unknown, check the provider before creating another environment or task")
	envIDPattern    = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,191}$`)
	repoPattern     = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_.-]{1,100}$`)
	branchPattern   = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,179}$`)
)

func (s *CloudService) state(b pluginBook) CloudState {
	result := CloudState{Revision: b.version(), Desktop: s.desktop, Accounts: []CloudAccount{}}
	for _, e := range b.Cloud {
		a := e.Account
		a.ProjectMismatch = !e.matches(b.room) || a.AgentID != "" && b.room.ID != "all" && !slices.Contains(b.room.MemberIDs, a.AgentID)
		result.Accounts = append(result.Accounts, a)
	}
	return result
}
func (s *CloudService) List(room string) (CloudState, error) {
	b, err := NewOrchService(s.core).readBook(room, true)
	if err != nil {
		return CloudState{}, err
	}
	return s.state(b), nil
}
func (s *CloudService) edit(room string, rev int64) (pluginBook, func(), error) {
	return NewOrchService(s.core).editBook(room, rev, true)
}
func (s *CloudService) save(b *pluginBook) (CloudState, error) {
	if err := b.persist(s.core); err != nil {
		return CloudState{}, err
	}
	return s.state(*b), nil
}
func (s *CloudService) Inspect(provider string) (cloudlogin.Status, error) {
	if !s.desktop || !personal(provider) {
		return cloudlogin.Status{}, errDesktopLogin
	}
	return s.inspect(context.Background(), provider)
}
func (s *CloudService) Login(provider string) (cloudlogin.Status, error) {
	if !s.desktop || !personal(provider) {
		return cloudlogin.Status{}, errDesktopLogin
	}
	if !s.core.cloudAuth.TryLock() {
		return cloudlogin.Status{}, errors.New("a login or cloud operation is already in progress")
	}
	defer s.core.cloudAuth.Unlock()
	if err := cloudlogin.Login(context.Background(), provider); err != nil {
		return cloudlogin.Status{}, err
	}
	return s.Inspect(provider)
}
func (s *CloudService) Discover(provider, key string) (plugin.HostedList, error) {
	if !hostedProvider(provider) || key == "" || !validToken.MatchString(key) || len(key) > 4096 {
		return plugin.HostedList{}, errors.New("choose a developer platform and enter its API key")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return s.hosted(provider, key).List(ctx)
}
func (s *CloudService) checkAgent(g RoomGroup, id string) error {
	if id == "" {
		return nil
	}
	if g.ID != "all" && !slices.Contains(g.MemberIDs, id) {
		return errCloudScope
	}
	a, err := s.core.Store.GetAgent(id)
	if err != nil || a.Archived {
		return errCloudScope
	}
	ws, err := s.core.Store.GetWorkspace(a.WorkspaceID)
	if err != nil || g.ProjectID != "" && ws.ProjectID != g.ProjectID {
		return errCloudScope
	}
	return nil
}
func (s *CloudService) binding(b pluginBook, in CloudInput, key string) (cloudBinding, error) {
	var e cloudBinding
	if len(b.Cloud) >= 32 {
		return e, errors.New("up to 32 cloud accounts per group")
	}
	if !personal(in.Provider) && !hostedProvider(in.Provider) {
		return e, errors.New("unknown cloud provider")
	}
	if personal(in.Provider) {
		if !s.desktop {
			return e, errDesktopLogin
		}
		if key != "" || in.Identity == "" {
			return e, errors.New("check the official CLI account again")
		}
	} else if in.Identity != "" || key == "" || len(key) > 4096 || !validToken.MatchString(key) || b.railway.contains(key) {
		return e, errors.New("a separate developer key is required")
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" || !roomText(in.Name, 64, false) || strings.IndexFunc(in.Name, func(r rune) bool { return unicode.Is(unicode.Cf, r) }) >= 0 {
		return e, errors.New("enter a valid name of 1–64 characters")
	}
	if in.EnvironmentID != "" && !envIDPattern.MatchString(in.EnvironmentID) || in.Repository != "" && (!repoPattern.MatchString(in.Repository) || strings.HasSuffix(in.Repository, "/.") || strings.HasSuffix(in.Repository, "/..")) {
		return e, errors.New("check the environment ID and GitHub owner/repository")
	}
	if b := in.Branch; b != "" && (!branchPattern.MatchString(b) || strings.Contains(b, "..") || strings.Contains(b, "//") || strings.Contains(b, "/.") || strings.HasSuffix(b, "/") || strings.HasSuffix(b, ".") || strings.HasSuffix(b, ".lock")) {
		return e, errors.New("invalid Git branch")
	}
	meta := strings.Join([]string{in.Name, in.Repository, in.Branch, in.EnvironmentID}, "\n")
	if _, secret := memory.Redact(meta); secret || key != "" && strings.Contains(meta, key) || b.railway.contains(meta) {
		return e, errors.New("do not put credentials in connection details")
	}
	if err := s.checkAgent(b.room, in.AgentID); err != nil {
		return e, err
	}
	for _, row := range b.Cloud {
		if strings.EqualFold(in.Name, row.Account.Name) {
			return e, errors.New("this cloud account name is already in use")
		}
	}
	e.Project = b.room.ProjectID
	e.ScopeStamp = b.room.ScopeStamp
	e.Account = CloudAccount{ID: uuid.NewString(), Name: in.Name, Provider: in.Provider, AgentID: in.AgentID, Repository: in.Repository, Branch: in.Branch, EnvironmentID: in.EnvironmentID, CheckedAt: time.Now().Unix()}
	return e, nil
}
func (s *CloudService) Connect(room string, rev int64, in CloudInput, key string) (CloudState, error) {
	b, release, err := s.edit(room, rev)
	if err != nil {
		return CloudState{}, err
	}
	defer release()
	e, err := s.binding(b, in, key)
	if err != nil {
		return CloudState{}, err
	}
	a := &e.Account
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	if personal(a.Provider) {
		if !s.core.cloudAuth.TryLock() {
			return CloudState{}, errors.New("another login is in progress")
		}
		defer s.core.cloudAuth.Unlock()
		info, err := s.inspect(ctx, a.Provider)
		if err != nil {
			return CloudState{}, err
		}
		if !info.SignedIn || info.Identity != in.Identity {
			return CloudState{}, errors.New("account changed, check the login again")
		}
		if a.Provider == "codex" && info.CloudMode == "codex-env" && a.EnvironmentID != "" {
			if _, err = s.run(ctx, "cloud", "list", "--env", a.EnvironmentID, "--limit", "1", "--json"); err != nil {
				return CloudState{}, errors.New("cannot verify this Codex cloud environment, check its ID and access")
			}
		}
		e.Identity = info.Identity
		a.Label, a.Mode, a.Status = info.Label, info.CloudMode, "linked"
	} else {
		if a.EnvironmentID == "" {
			return CloudState{}, errors.New("select an existing environment")
		}
		env, err := s.hosted(a.Provider, key).Get(ctx, a.EnvironmentID)
		if err != nil {
			return CloudState{}, err
		}
		if env.ID != a.EnvironmentID || env.Status == "archived" || env.Status == "expired" {
			return CloudState{}, errors.New("selected environment is no longer available")
		}
		e.Key = key
		a.Label, a.Status = env.Name, env.Status
	}
	b.Cloud = append(b.Cloud, e)
	return s.save(&b)
}

// Provision consumes the displayed revision before sending a potentially
// billable POST. An interrupted response cannot silently replay the request.
func (s *CloudService) Provision(room string, rev int64, in CloudInput, key string, spec plugin.HostedSpec) (CloudState, error) {
	if !hostedProvider(in.Provider) || in.EnvironmentID != "" {
		return CloudState{}, errors.New("choose a developer platform to create an environment")
	}
	b, release, err := s.edit(room, rev)
	if err != nil {
		return CloudState{}, err
	}
	defer release()
	e, err := s.binding(b, in, key)
	if err != nil {
		return CloudState{}, err
	}
	client := s.hosted(in.Provider, key)
	if err = client.Validate(spec); err != nil {
		return CloudState{}, err
	}
	e.Account.Status = "unknown"
	b.Cloud = append(b.Cloud, e)
	if err = b.persist(s.core); err != nil {
		return CloudState{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	env, err := client.Create(ctx, spec, e.Account.ID)
	if err != nil {
		return CloudState{}, fmt.Errorf("%w (%v)", errCloudUnknown, err)
	}
	if !envIDPattern.MatchString(env.ID) {
		return CloudState{}, errCloudUnknown
	}
	e.Key = key
	e.Account.EnvironmentID, e.Account.Status, e.Account.Label = env.ID, env.Status, env.Name
	b.Cloud[len(b.Cloud)-1] = e
	if err = b.persist(s.core); err != nil {
		return CloudState{}, fmt.Errorf("environment %s created, reconnect by ID before retrying", env.ID)
	}
	return s.state(b), nil
}

func (s *CloudService) find(b pluginBook, id string) (int, error) {
	n := slices.IndexFunc(b.Cloud, func(x cloudBinding) bool { return x.Account.ID == id })
	if n < 0 {
		return -1, errors.New("cloud account no longer exists")
	}
	if personal(b.Cloud[n].Account.Provider) && !s.desktop {
		return -1, errDesktopLogin
	}
	return n, nil
}
func (s *CloudService) target(b pluginBook, id string) (*cloudBinding, error) {
	n, err := s.find(b, id)
	if err != nil {
		return nil, err
	}
	e := &b.Cloud[n]
	if !e.matches(b.room) || s.checkAgent(b.room, e.Account.AgentID) != nil {
		return nil, errCloudScope
	}
	return e, nil
}
func (s *CloudService) Disconnect(room string, rev int64, id string) (CloudState, error) {
	b, release, err := s.edit(room, rev)
	if err != nil {
		return CloudState{}, err
	}
	defer release()
	n, err := s.find(b, id)
	if err != nil {
		return CloudState{}, err
	}
	b.Cloud = slices.Delete(b.Cloud, n, n+1)
	state, err := s.save(&b)
	if err == nil && b.Boss != nil && b.Boss.SourceID == id {
		s.stopBossTurn(room, rev, errBossChanged)
		s.core.Emit("rooms:changed", room)
	}
	return state, err
}
func (s *CloudService) Refresh(room string, rev int64, id string) (CloudState, error) {
	b, release, err := s.edit(room, rev)
	if err != nil {
		return CloudState{}, err
	}
	defer release()
	e, err := s.target(b, id)
	if err != nil {
		return CloudState{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	a := &e.Account
	if personal(a.Provider) {
		if !s.core.cloudAuth.TryLock() {
			return CloudState{}, errors.New("another login is in progress")
		}
		defer s.core.cloudAuth.Unlock()
		info, err := s.inspect(ctx, a.Provider)
		a.Mode = info.CloudMode
		switch {
		case err != nil || !info.Installed:
			a.Status = "unavailable"
		case !info.SignedIn:
			a.Status = "signed-out"
		case info.Identity != e.Identity:
			a.Status = "switched"
		case a.TaskID != "":
			if a.Provider != "codex" || info.CloudMode != "codex-env" || !envIDPattern.MatchString(a.TaskID) {
				return CloudState{}, errors.New("check the cloud task on the provider website")
			}
			a.Status, err = s.run(ctx, "cloud", "status", a.TaskID)
			if err != nil {
				return CloudState{}, err
			}
		case e.BootAttempted:
			a.Status = "unknown"
		default:
			a.Status = "linked"
		}
	} else {
		if e.Key == "" || a.EnvironmentID == "" {
			return CloudState{}, errCloudUnknown
		}
		env, err := s.hosted(a.Provider, e.Key).Get(ctx, a.EnvironmentID)
		if err != nil {
			return CloudState{}, err
		}
		if env.ID != a.EnvironmentID {
			return CloudState{}, errors.New("environment identity changed")
		}
		a.Status, a.Label = env.Status, env.Name
	}
	a.CheckedAt = time.Now().Unix()
	return s.save(&b)
}
