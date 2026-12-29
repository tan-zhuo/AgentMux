package app

import (
	"context"
	"errors"
	"net"
	"regexp"
	"slices"
	"strings"
	"time"

	"agentmux/internal/bootstrap"
	"agentmux/internal/forge"
	"agentmux/internal/hosting"
	"agentmux/internal/store"
)

// Private fields are persisted only in the encrypted, per-room plugin book.
// Neither the settings projection nor an employee prompt contains a credential.
type launchConfig struct {
	Project, Goal, Phase string
	Share                bool
	Targets              []launchBinding
}
type launchBinding struct {
	RailwayRoom   string `json:",omitempty"`
	RailwayStamp  string `json:",omitempty"`
	Prepared      *setupIdentity
	View          LaunchEnvironment
	RepoID, Token string
}
type LaunchTargetConfig struct {
	RailwayAccessID string `json:"railwayAccessId,omitempty"`
	Stage           string `json:"stage"`
	Provider        string `json:"provider"`
	Project         string `json:"project"`
	Service         string `json:"service"`
	Environment     string `json:"environment"`
	Team            string `json:"team"`
	Branch          string `json:"branch"`
	Domain          string `json:"domain"`
}
type LaunchRecord struct {
	At     int64  `json:"at"`
	SHA    string `json:"sha"`
	Status string `json:"status"`
	ID     string `json:"id"`
}
type LaunchEnvironment struct {
	LaunchTargetConfig
	RailwayUnavailable bool           `json:"railwayUnavailable,omitempty"`
	Info               *hosting.Info  `json:"info,omitempty"`
	CheckedAt          int64          `json:"checkedAt,omitempty"`
	Head               string         `json:"head,omitempty"`
	Active             bool           `json:"active,omitempty"`
	History            []LaunchRecord `json:"history,omitempty"`
}
type LaunchState struct {
	RailwayAccessID string              `json:"railwayAccessId,omitempty"`
	AutoSetup       *AutoSetup          `json:"autoSetup,omitempty"`
	Setup           *SetupState         `json:"setup,omitempty"`
	Revision        int64               `json:"revision"`
	Repo            *DeliveryRepo       `json:"repo,omitempty"`
	Goal            string              `json:"goal"`
	Phase           string              `json:"phase"`
	Share           bool                `json:"share"`
	Brief           string              `json:"brief"`
	Targets         []LaunchEnvironment `json:"targets"`
}

var (
	errLaunchRepo    = errors.New("请先关联本群的 GitHub 或 GitLab 仓库")
	errLaunchActive  = errors.New("该环境的部署仍在进行或结果未知，请先核对平台记录")
	errLaunchTarget  = errors.New("环境、仓库或项目已变化，请重新绑定部署服务")
	errLaunchReview  = errors.New("请重新检查环境和分支，并核对本次部署的提交与确认信息")
	errLaunchUnknown = errors.New("部署结果未确认，禁止自动重试。请刷新并前往平台核对实际部署记录")
	launchDomain     = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z][a-z0-9-]{0,61}[a-z0-9])$`)
)

func (b pluginBook) hasLaunchCredential(text string) bool {
	if b.account.Keys.contains(text) || b.railway.contains(text) {
		return true
	}
	if b.Factory != nil && b.Factory.Keys.contains(text) {
		return true
	}
	if b.Launch != nil {
		for _, e := range b.Launch.Targets {
			if e.Token != "" && strings.Contains(text, e.Token) {
				return true
			}
		}
	}
	return false
}
func (b pluginBook) launchState() LaunchState {
	result := LaunchState{Revision: b.version(), Targets: []LaunchEnvironment{}, RailwayAccessID: b.railway.idFor(b.room)}
	if b.Repo != nil && b.Repo.Project == b.room.ProjectID {
		result.Repo = &b.Repo.DeliveryRepo
	}
	if x := b.Launch; x != nil && x.Project == b.room.ProjectID {
		result.Goal, result.Phase, result.Share = x.Goal, x.Phase, x.Share
		for _, e := range x.Targets {
			if result.Repo != nil && e.RepoID == b.Repo.ID {
				e.View.RailwayUnavailable = !b.validRailwayBinding(e)
				result.Targets = append(result.Targets, e.View)
			}
		}
	}
	return result
}

// Only the explicitly approved fields enter the model context. Never expose
// provider responses, project/service IDs, domains, account names or tokens.
func (b pluginBook) launchBrief() string {
	st := b.launchState()
	if !st.Share {
		return ""
	}
	lines := []string{"本群项目简报"}
	if st.Goal != "" {
		lines = append(lines, "目标 · "+st.Goal)
	}
	if st.Phase != "" {
		lines = append(lines, "当前阶段 · "+st.Phase)
	}
	if r := st.Repo; r != nil {
		lines = append(lines, "代码仓库 · "+r.Provider+".com/"+r.Repository+" · "+r.Base)
	}
	for _, e := range st.Targets {
		if e.RailwayUnavailable {
			lines = append(lines, "部署授权待更新 · "+e.Stage)
			continue
		}
		lines = append(lines, "已配置环境 · "+e.Stage)
	}
	text := strings.Join(lines, "\n")
	if b.bossSensitive(text) {
		return ""
	}
	return text
}
func (b *pluginBook) resetLaunchTargets() error {
	if b.factoryLocked() {
		return errSetupLocked
	}
	if b.Factory != nil && b.Factory.Project == b.room.ProjectID {
		b.Factory = nil
	}
	if b.Launch == nil {
		return nil
	}
	if b.Launch.Project != b.room.ProjectID {
		b.Launch = nil
		return nil
	}
	for _, e := range b.Launch.Targets {
		if e.View.Active {
			return errLaunchActive
		}
	}
	b.Launch.Targets = nil
	return nil
}
func (b *pluginBook) projectLaunch() *launchConfig {
	if b.Launch == nil || b.Launch.Project != b.room.ProjectID {
		b.Launch = &launchConfig{Project: b.room.ProjectID}
	}
	return b.Launch
}
func (s *CloudService) saveLaunch(b *pluginBook) (LaunchState, error) {
	return s.saveLaunchGuarded(b, store.RoomPluginGuard{})
}
func (s *CloudService) saveLaunchGuarded(b *pluginBook, guard store.RoomPluginGuard) (LaunchState, error) {
	if err := b.persistGuarded(s.core, guard); err != nil {
		return LaunchState{}, err
	}
	if b.Factory != nil {
		s.core.Emit("rooms:changed", b.room.ID)
	}
	return s.setupOptions(*b), nil
}
func launchOptions(b pluginBook) LaunchState {
	st := b.launchState()
	st.Brief = b.launchBrief()
	return st
}
func (s *CloudService) LaunchOptions(room string) (LaunchState, error) {
	b, err := NewOrchService(s.core).readBook(room, true)
	if err != nil {
		return LaunchState{}, err
	}
	return s.setupOptions(b), nil
}
func (s *CloudService) LaunchBrief(room string, revision int64, goal, phase string, share bool) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	goal, phase = strings.TrimSpace(goal), strings.TrimSpace(phase)
	if goal != "" && !deliveryText(goal, 480) || phase != "" && (!deliveryText(phase, 120) || !roomText(phase, 120, false)) || b.bossSensitive(goal+"\n"+phase) {
		return LaunchState{}, errors.New("请检查项目简报长度，并移除密钥、口令等敏感内容")
	}
	x := b.projectLaunch()
	x.Goal, x.Phase, x.Share = goal, phase, share
	if share && b.launchBrief() == "" {
		return LaunchState{}, errors.New("简报可能包含敏感信息，无法共享")
	}
	return s.saveLaunch(&b)
}
func (c LaunchTargetConfig) target(repo DeliveryRepo) hosting.Target {
	return hosting.Target{Provider: c.Provider, Project: c.Project, Service: c.Service, Environment: c.Environment, Team: c.Team, Stage: c.Stage, Forge: repo.Provider, Repository: repo.Repository, Branch: c.Branch}
}
func (b pluginBook) stage(stage string) (*launchBinding, error) {
	if b.Repo == nil || b.Repo.Project != b.room.ProjectID {
		return nil, errLaunchRepo
	}
	if b.Launch != nil && b.Launch.Project == b.room.ProjectID {
		for i := range b.Launch.Targets {
			e := &b.Launch.Targets[i]
			if e.View.Stage == stage && e.RepoID == b.Repo.ID {
				return e, nil
			}
		}
	}
	return nil, errLaunchTarget
}
func (s *CloudService) LaunchTarget(room string, revision int64, c LaunchTargetConfig, token string) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	if b.Repo == nil || b.Repo.Project != b.room.ProjectID {
		return LaunchState{}, errLaunchRepo
	}
	if err = c.target(b.Repo.DeliveryRepo).Validate(); err != nil {
		return LaunchState{}, err
	}
	if c.Stage == "production" && c.Branch != b.Repo.Base || c.Stage == "test" && strings.EqualFold(c.Branch, b.Repo.Base) {
		return LaunchState{}, errors.New("生产环境须使用仓库目标分支，测试环境须使用独立分支")
	}
	c.Domain = strings.ToLower(strings.TrimSpace(c.Domain))
	if c.Domain != "" && (len(c.Domain) > 253 || !launchDomain.MatchString(c.Domain) || net.ParseIP(c.Domain) != nil) {
		return LaunchState{}, errors.New("域名请只填写完整主机名，不含协议、端口和路径")
	}
	x := b.projectLaunch()
	var old *launchBinding
	for i := range x.Targets {
		e := &x.Targets[i]
		v := e.View
		if v.Stage == c.Stage {
			if v.Active {
				return LaunchState{}, errLaunchActive
			}
			old = e
			if token == "" && v.LaunchTargetConfig == c && e.RepoID == b.Repo.ID {
				token = e.Token
			}
		} else if c.Domain != "" && c.Domain == v.Domain || c.Provider == v.Provider && (c.Provider == "render" && c.Service == v.Service || c.Provider == "railway" && c.Environment == v.Environment) {
			return LaunchState{}, errors.New("测试与生产必须使用独立的服务环境和域名")
		}
	}
	meta := strings.Join([]string{c.Provider, c.Project, c.Team, c.Service, c.Environment, c.Branch, c.Domain}, "\n")
	entry := launchBinding{RepoID: b.Repo.ID, Token: token, View: LaunchEnvironment{LaunchTargetConfig: c}}
	if c.RailwayAccessID != "" {
		entry.RailwayRoom, entry.RailwayStamp = b.room.ID, b.room.ScopeStamp
		if !b.validRailwayBinding(entry) {
			return LaunchState{}, errRailwayAccess
		}
	} else if len(token) < 8 || !bossAPIKeyOK(token) || b.railway.contains(token) || strings.Contains(meta, token) || token == b.Repo.Token || strings.Contains(x.Goal+"\n"+x.Phase+"\n"+b.Repo.Repository, token) {
		return LaunchState{}, errors.New("请使用独立的部署令牌，变更绑定时必须重新输入，不能将凭据填入其他字段")
	}
	if !deliveryText(meta, 1500) || b.bossSensitive(meta) {
		return LaunchState{}, errors.New("请检查部署配置并移除敏感信息")
	}
	if old != nil {
		entry.View.History = old.View.History
		if old.Prepared != nil && old.View.Project == c.Project && c.Provider == "vercel" {
			if old.View.Team != c.Team {
				return LaunchState{}, errLaunchTarget
			}
			entry.Prepared = old.Prepared
		}
		*old = entry
	} else {
		x.Targets = append(x.Targets, entry)
	}
	return s.saveLaunchGuarded(&b, b.launchGuard(entry))
}
func (s *CloudService) LaunchForget(room string, revision int64, stage string) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	e, err := b.stage(stage)
	if err != nil {
		return LaunchState{}, err
	}
	if e.View.Active {
		return LaunchState{}, errLaunchActive
	}
	b.Launch.Targets = slices.DeleteFunc(b.Launch.Targets, func(x launchBinding) bool { return x.View.Stage == stage })
	return s.saveLaunch(&b)
}

type launchProvider interface {
	Check(context.Context) (hosting.Info, error)
	Deploy(context.Context, string) (hosting.Info, error)
	Status(context.Context, string) (hosting.Info, error)
}

func (s *CloudService) launchClient(b pluginBook, e launchBinding, write bool) (launchProvider, error) {
	var beforeWrite func() error
	if e.View.RailwayAccessID != "" {
		beforeWrite = func() error {
			if !b.validRailwayBinding(e) || !s.railwayCurrent(b) {
				return errRailwayAccess
			}
			return nil
		}
		if err := beforeWrite(); err != nil {
			return nil, err
		}
	}
	// Resolve the token only into the transient client, never the room entry.
	clientBinding := e
	if e.View.RailwayAccessID != "" {
		clientBinding.Token = b.railway.Token
	}
	if s.hosting != nil {
		return s.hosting(clientBinding, b.Repo.DeliveryRepo), nil
	}
	c := hosting.Client{Target: e.View.target(b.Repo.DeliveryRepo), Token: clientBinding.Token, BeforeRailwayDeploy: beforeWrite}
	if write || e.Prepared != nil {
		c.Domain = e.View.Domain
	}
	if e.Prepared != nil {
		return e.Prepared.client(c), nil
	}
	return c, nil
}
func (s *CloudService) launchHead(ctx context.Context, b pluginBook, branch string) (string, error) {
	if b.Repo == nil || b.Repo.Project != b.room.ProjectID {
		return "", errLaunchRepo
	}
	if s.forge != nil {
		return s.forge(*b.Repo).Head(ctx, branch)
	}
	return (forge.Client{Provider: b.Repo.Provider, Repository: b.Repo.Repository, Token: b.Repo.Token}).Head(ctx, branch)
}
func (s *CloudService) targetHead(ctx context.Context, b pluginBook, e *launchBinding) (string, error) {
	if e.Prepared == nil || s.forge != nil {
		return s.launchHead(ctx, b, e.View.Branch)
	}
	git := bootstrap.Git{Provider: b.Repo.Provider, Repository: b.Repo.Repository, Token: b.Repo.Token}
	r, err := git.Read(ctx, bootstrap.GitRepo{ID: e.Prepared.RepoID, Base: b.Repo.Base})
	if err != nil {
		return "", err
	}
	if e.View.Stage == "test" && e.View.Branch == "staging" {
		return r.Staging, nil
	}
	if e.View.Stage == "production" && e.View.Branch == r.Base {
		return r.Head, nil
	}
	return "", errLaunchTarget
}
func (s *CloudService) LaunchRepository(room string, revision int64) (string, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return "", err
	}
	defer release()
	if b.Repo == nil {
		return "", errLaunchRepo
	}
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	return s.launchHead(ctx, b, b.Repo.Base)
}

// Check resolution from the server. The domain is not used as an HTTP endpoint.
// An absolute name avoids consulting the machine's DNS search suffixes.
func (s *CloudService) LaunchDNS(room string, revision int64, stage string) (bool, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return false, err
	}
	defer release()
	e, err := b.stage(stage)
	if err != nil {
		return false, err
	}
	if e.View.Domain == "" {
		return false, errors.New("请先设置域名")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return resolveLaunchDomain(ctx, e.View.Domain, net.DefaultResolver.LookupHost)
}
func resolveLaunchDomain(ctx context.Context, domain string, lookup func(context.Context, string) ([]string, error)) (bool, error) {
	ips, err := lookup(ctx, domain+".")
	var dns *net.DNSError
	if errors.As(err, &dns) && dns.IsNotFound {
		return false, nil
	}
	if err != nil {
		return false, errors.New("DNS 查询失败，请检查服务端网络后重试")
	}
	return len(ips) > 0, nil
}
func (s *CloudService) LaunchCheck(room string, revision int64, stage string) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	e, err := b.authorizedStage(stage)
	if err != nil {
		return LaunchState{}, err
	}
	if e.View.Active {
		return LaunchState{}, errLaunchActive
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	head, err := s.targetHead(ctx, b, e)
	if err != nil {
		return LaunchState{}, err
	}
	client, err := s.launchClient(b, *e, false)
	if err != nil {
		return LaunchState{}, err
	}
	info, err := client.Check(ctx)
	if err != nil {
		return LaunchState{}, b.launchError(err)
	}
	if e.Prepared != nil && stage == "production" && head == e.Prepared.InitialSHA {
		return LaunchState{}, errors.New("生产分支仍是初始化版本，请先完成代码交付与合并")
	}
	if info.Status != "connected" || info.ID != "" || info.SHA != "" || b.bossSensitive(strings.Join(append([]string{info.Name, info.URL, head}, info.Domains...), "\n")) {
		return LaunchState{}, errLaunchTarget
	}
	v := &e.View
	v.Info, v.Head, v.CheckedAt = &info, head, time.Now().UnixMilli()
	return s.saveLaunchGuarded(&b, b.launchGuard(*e))
}

// Store a durable pending receipt before the first request capable of writing.
// Lost responses, crashes and stale snapshots cannot trigger a second release.
func (s *CloudService) LaunchDeploy(room string, revision int64, stage, head, confirmation string) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	e, err := b.authorizedStage(stage)
	if err != nil {
		return LaunchState{}, err
	}
	v := &e.View
	if v.Active {
		return LaunchState{}, errLaunchActive
	}
	want := "test"
	if stage == "production" {
		want = b.Repo.Repository
	}
	age := time.Since(time.UnixMilli(v.CheckedAt))
	if head == "" || v.Head != head || confirmation != want || age < 0 || age > 10*time.Minute || v.Info == nil || v.Info.Status != "connected" || v.Domain != "" && !slices.Contains(v.Info.Domains, v.Domain) {
		return LaunchState{}, errLaunchReview
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	latest, err := s.targetHead(ctx, b, e)
	if err != nil {
		return LaunchState{}, err
	}
	if latest != head || v.Stage == "production" && e.Prepared != nil && e.Prepared.InitialSHA == head {
		return LaunchState{}, errLaunchReview
	}
	v.Active, v.Head, v.CheckedAt = true, "", time.Now().UnixMilli()
	v.Info.Status = "unknown"
	prior := v.History
	v.History = append([]LaunchRecord{{At: v.CheckedAt, SHA: head, Status: "unknown"}}, v.History[:min(19, len(v.History))]...)
	if err = b.persistGuarded(s.core, b.launchGuard(*e)); err != nil {
		return LaunchState{}, err
	}
	if b.Factory != nil {
		defer s.core.Emit("rooms:changed", room)
	}
	client, err := s.launchClient(b, *e, true)
	var info hosting.Info
	if err == nil {
		info, err = client.Deploy(ctx, head)
	}
	// Only a failed check before a write may clear our durable lock.
	// A timeout on the deployment request itself must stay locked.
	var preflight hosting.PreflightError
	if client == nil || errors.As(err, &preflight) {
		v.Active, v.History, v.Info, v.CheckedAt = false, prior, nil, 0
		if saveErr := b.persist(s.core); saveErr != nil {
			return LaunchState{}, errLaunchUnknown
		}
		return LaunchState{}, errors.New("未发起部署，请重新检查环境 · " + b.launchError(err).Error())
	}
	if err != nil || info.ID == "" || b.bossSensitive(info.ID) || info.SHA != "" && info.SHA != head {
		return LaunchState{}, errLaunchUnknown
	}
	// Acknowledgement of submission is not evidence the commit is serving.
	v.Info.ID, v.Info.Status, v.Info.SHA = info.ID, "queued", info.SHA
	v.History[0].ID, v.History[0].Status = info.ID, "queued"
	if err = b.persist(s.core); err != nil {
		return LaunchState{}, errLaunchUnknown
	}
	// The submission may already be in flight when the grant is revoked.
	// Keep its receipt, but never return the old authorization as active.
	if v.RailwayAccessID != "" {
		return s.LaunchOptions(room)
	}
	return s.setupOptions(b), nil
}
func (s *CloudService) LaunchStatus(room string, revision int64, stage string) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	e, err := b.authorizedStage(stage)
	if err != nil {
		return LaunchState{}, err
	}
	v := &e.View
	if !v.Active || v.Info == nil || v.Info.ID == "" || len(v.History) == 0 {
		return LaunchState{}, errLaunchReview
	}
	ctx, cancel := context.WithTimeout(context.Background(), 14*time.Second)
	defer cancel()
	client, err := s.launchClient(b, *e, false)
	if err != nil {
		return LaunchState{}, err
	}
	info, err := client.Status(ctx, v.Info.ID)
	if err != nil {
		return LaunchState{}, b.launchError(err)
	}
	if info.ID != v.Info.ID || info.SHA != "" && info.SHA != v.History[0].SHA {
		return LaunchState{}, errors.New("部署记录与已确认版本不符，请在平台核对")
	}
	switch info.Status {
	case "ready":
		if info.SHA == "" {
			info.Status = "unknown"
		} else {
			v.Active = false
		}
	case "cancelled", "failed":
		v.Active = false
	case "building", "queued", "unknown":
	default:
		info.Status = "unknown"
	}
	if info.Status == "ready" && !b.bossSensitive(info.URL) {
		v.Info.URL = info.URL
	}
	v.Info.Status, v.Info.SHA, v.CheckedAt = info.Status, info.SHA, time.Now().UnixMilli()
	v.History[0].Status = info.Status
	return s.saveLaunchGuarded(&b, b.launchGuard(*e))
}

// This only unlocks local operations after a manual provider-side check. It
// never cancels, redeploys, or marks a remote operation as succeeded.
func (s *CloudService) LaunchResolve(room string, revision int64, stage, confirmation string) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	e, err := b.stage(stage)
	if err != nil {
		return LaunchState{}, err
	}
	v := &e.View
	if !v.Active || confirmation != b.Repo.Repository || time.Since(time.UnixMilli(v.CheckedAt)) < time.Minute || len(v.History) == 0 {
		return LaunchState{}, errLaunchActive
	}
	v.Active, v.Info, v.CheckedAt = false, nil, 0
	v.History[0].Status = "unknown"
	return s.saveLaunch(&b)
}
