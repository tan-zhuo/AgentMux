package app

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"

	"agentmux/internal/bootstrap"
	"agentmux/internal/hosting"
	"github.com/google/uuid"
)

// The human approves a single destination before a chat message can start
// anything. No provider account, name, domain, or tool is selected by a model.
type SetupSpec struct {
	Provider   string `json:"provider"`
	Repository string `json:"repository"`
	Team       string `json:"team"`
	Org        string `json:"org"`
	Region     string `json:"region"`
	Zone       string `json:"zone"`
	Domain     string `json:"domain"`
	Preview    bool   `json:"preview"`
}
type SetupKeys struct {
	Git        string `json:"git"`
	Vercel     string `json:"vercel"`
	Neon       string `json:"neon"`
	Cloudflare string `json:"cloudflare"`
}

func (k SetupKeys) list() []string { return []string{k.Git, k.Vercel, k.Neon, k.Cloudflare} }
func (k SetupKeys) contains(text string) bool {
	c := protectedCredentials{}
	for _, v := range k.list() {
		c.add(v)
	}
	return c.contains(text)
}

// SetupState is also the persisted, public progress card. Credentials, request
// markers, DB URLs, and provider response bodies must never appear here.
type SetupState struct {
	Auto         bool          `json:"auto,omitempty"`
	Title        string        `json:"title,omitempty"`
	Reason       string        `json:"reason,omitempty"`
	RoomID       string        `json:"roomId,omitempty"`
	Test         *SetupRelease `json:"test,omitempty"`
	Production   *SetupRelease `json:"production,omitempty"`
	ID           string        `json:"id"`
	Spec         SetupSpec     `json:"spec"`
	Status       string        `json:"status"`
	Steps        []string      `json:"steps"`
	Done         int           `json:"done"`
	Updated      int64         `json:"updated"`
	Expires      int64         `json:"expires"`
	Error        string        `json:"error,omitempty"`
	Base         string        `json:"base,omitempty"`
	ProjectID    string        `json:"projectId,omitempty"`
	TestDB       string        `json:"testDb,omitempty"`
	ProductionDB string        `json:"productionDb,omitempty"`
	Record       string        `json:"record,omitempty"`
}

// Release status is derived from the current bindings on every read. A group
// message cannot supply or authorize a deployment, even with a valid SHA.
type SetupRelease struct {
	Status    string `json:"status"`
	SHA       string `json:"sha,omitempty"`
	CheckedAt int64  `json:"checkedAt,omitempty"`
}

func (f *setupGrant) release(b pluginBook, stage string) *SetupRelease {
	e, err := b.stage(stage)
	if err != nil || e.Prepared == nil || e.Prepared.Marker != f.Marker || e.View.Project != f.State.ProjectID {
		return nil
	}
	v := e.View
	if v.Info == nil {
		if len(v.History) > 0 {
			return &SetupRelease{Status: v.History[0].Status, SHA: v.History[0].SHA, CheckedAt: v.History[0].At}
		}
		return &SetupRelease{Status: "unverified"}
	}
	r := &SetupRelease{Status: v.Info.Status, SHA: v.Info.SHA, CheckedAt: v.CheckedAt}
	if v.Info.Status == "connected" {
		r.Status = "unverified"
		age := time.Since(time.UnixMilli(v.CheckedAt))
		if !v.Active && v.Head != "" && age >= 0 && age < 10*time.Minute && (v.Domain == "" || slices.Contains(v.Info.Domains, v.Domain)) {
			r.Status = "approval"
			r.SHA = v.Head
		}
	}
	return r
}

type setupGrant struct {
	AccountID     string        `json:",omitempty"`
	Origin        string        `json:",omitempty"`
	OriginProject string        `json:",omitempty"`
	OriginStamp   string        `json:",omitempty"`
	Preview       *hosting.Info `json:",omitempty"`
	Project       string
	Keys          SetupKeys
	State         SetupState
	Repo          bootstrap.GitRepo
	Marker        string
	Pending       bool
}
type setupIdentity struct {
	Name, RepoID, Marker, InitialSHA string
	NeedDatabase                     bool
}

var (
	setupFollowup   = regexp.MustCompile(`(?i)立项进度|立項進度|项目进度|專案進度|初始化|建仓|建庫|建库|部署|上线|上線|发布进度|环境进度|project status|setup status|deploy|release status`)
	errSetupScope   = errors.New("项目、群助理或初始化授权已变更，请重新打开项目设置")
	errSetupLocked  = errors.New("此群有自动初始化授权，请先在项目设置中完成或解除授权")
	errSetupIntent  = errors.New("请在本群直接说明要创建的项目，或使用 /立项 加项目目标")
	errSetupPending = errors.New("上次请求结果待核对，仅允许查询平台记录，不会重复创建")
	setupName       = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$`)
	// The browser also displays a notice on matching drafts. Ordinary BossSpeak
	// and model-created messages can never enter this path, even with matching text.
	setupIntent  = regexp.MustCompile(`(?i)^(?:/(?:立项|立項|project)[ \t]+|(?:我(?:们|們)?(?:现在|現在)?(?:想要|要|想)|(?:请|請)?[帮幫]我|请|請|开始|開始)(?:创建|創建|做|开发|開發|新建|搭建|启动|啟動|立项|立項)(?:一个新的|一?[个個款套家])?|(?:let['’]s |i (?:want|need) to |please )(?:build|create|start|develop|launch) )`)
	setupUnclear = regexp.MustCompile(`(?i)[?？\r\n@＠]|不[要用是行做建需會会想开动启]|[别別][做建开立创动启]|暂缓|暂时|暂且|等我|暂不|暫不|先别|先不|再说|禁止|无需|无须|取消|只[想是要]|` +
		`总结|报告|文档|表格|会议|头脑风暴|聊聊|调研|研究一下|试想|打算|以后|将来|假如|讨论|討論|计划一下|方案|假设|如果|举例|比如|可[以能]吗|能否|建议|评估|先聊|测试一下|怎么|如何|什么|什麼|[吗嗎呢][。！! ]*$|` +
		`(?:招聘|招募|创建|創建|新建|建立|添加)(?:一?[个位名個])?(?:员工|員工|组员|組員|同事|团队|團隊|群聊?|角色|部门|部門|任务|工单)|\b(?:team|employee|role|report|spreadsheet|document|maybe|later|idea|draft|not|never|don['’]t|just|only|discuss|example|plan|if|without|simulate|dry.run)\b`)
	setupGoal = regexp.MustCompile(`[\pL\pN]`)
)

func setupRequest(text string) bool {
	t := strings.TrimSpace(text)
	prefix := setupIntent.FindString(t)
	return prefix != "" && !setupUnclear.MatchString(t) && setupGoal.MatchString(t[len(prefix):])
}
func (b pluginBook) factoryLocked() bool {
	return b.Factory != nil && b.Factory.Project == b.room.ProjectID && b.Factory.State.Status != "ready"
}
func (s *CloudService) setupState(b pluginBook) *SetupState {
	f := b.Factory
	if f == nil || f.Project != b.room.ProjectID {
		return nil
	}
	v := f.State
	if v.Status == "ready" {
		v.Test = f.release(b, "test")
		v.Production = f.release(b, "production")
	}
	if v.Status == "running" && !s.core.setups.live(b.room.ID, v.ID) {
		v.Status = "paused"
		v.Error = "服务中断，未自动重放。请核对后继续。"
		if f.Pending {
			v.Status = "unknown"
			v.Error = errSetupPending.Error()
		}
	}
	if v.Auto && v.Status == "paused" {
		if _, err := s.setupOrigin(b); err != nil || b.account.Scope.ID != f.AccountID {
			v.Error = errAutoAccount.Error()
		}
	}
	if v.Status == "armed" && time.Now().UnixMilli() >= v.Expires {
		v.Status = "expired"
	}
	return &v
}
func (s *CloudService) setupOptions(b pluginBook) LaunchState {
	st := launchOptions(b)
	st.AutoSetup = b.account.public()
	st.Setup = s.setupState(b)
	return st
}
func (f *setupGrant) slug() string {
	r := f.State.Spec.Repository
	return r[strings.LastIndex(r, "/")+1:]
}
func (f *setupGrant) git() bootstrap.Git {
	return bootstrap.Git{Provider: f.State.Spec.Provider, Repository: f.State.Spec.Repository, Token: f.Keys.Git}
}
func (f *setupGrant) host() hosting.VercelSetup {
	return hosting.VercelSetup{Team: f.State.Spec.Team, Name: f.slug(), Marker: f.Marker, Token: f.Keys.Vercel}
}
func (f *setupGrant) db(stage string) bootstrap.Neon {
	return bootstrap.Neon{Marker: f.Marker, Org: f.State.Spec.Org, Region: f.State.Spec.Region, Stage: stage, Token: f.Keys.Neon, Name: f.slug() + "-" + stage + "-" + f.Marker[:min(12, len(f.Marker))]}
}
func (f *setupGrant) dns(target string) bootstrap.Cloudflare {
	return bootstrap.Cloudflare{Marker: f.Marker, ZoneID: f.State.Spec.Zone, Domain: f.State.Spec.Domain, Target: target, Token: f.Keys.Cloudflare}
}
func (f *setupGrant) validate(b pluginBook) error {
	c, k := f.State.Spec, f.Keys
	if err := f.git().Validate(); err != nil {
		return err
	}
	if !setupName.MatchString(f.slug()) || strings.Contains(f.slug(), "---") {
		return errors.New("仓库名称请用 2 到 48 位小写字母、数字或短横线")
	}
	meta := strings.Join([]string{c.Repository, c.Provider, c.Team, c.Domain, c.Org, c.Region, c.Zone}, "\n")
	invalid := errors.New("请检查初始化范围，并将每个平台的专用令牌单独填写")
	if !deliveryText(meta, 1100) || b.bossSensitive(meta) || k.contains(meta) || k.contains(b.launchBrief()) {
		return invalid
	}
	seen := map[string]bool{}
	for _, token := range k.list() {
		if token == "" {
			continue
		}
		if len(token) < 8 || !bossAPIKeyOK(token) || seen[token] || b.bossSensitive(token) {
			return invalid
		}
		seen[token] = true
	}
	f.State.Steps = []string{"repository", "staging"}
	if c.Team == "" {
		if c.Org != "" || c.Region != "" || c.Zone != "" || c.Domain != "" || c.Preview || k.Vercel != "" || k.Cloudflare != "" || k.Neon != "" {
			return invalid
		}
		return nil
	}
	if err := f.host().Validate(); err != nil {
		return err
	}
	f.State.Steps = append(f.State.Steps, "scaffold", "hosting")
	if c.Org != "" {
		if err := f.db("production").Validate(); err != nil {
			return err
		}
		f.State.Steps = append(f.State.Steps, "test-db", "test-env", "production-db", "production-env")
	} else if c.Region != "" || k.Neon != "" {
		return invalid
	}
	if c.Domain != "" {
		if err := f.dns("").Validate(); err != nil {
			return err
		}
		f.State.Steps = append(f.State.Steps, "domain", "dns")
	} else if c.Zone != "" || k.Cloudflare != "" {
		return invalid
	}
	if c.Preview {
		f.State.Steps = append(f.State.Steps, "preview")
	}
	return nil
}
func (s *CloudService) SetupAuthorize(room string, revision int64, spec SetupSpec, keys SetupKeys, confirmation string) (LaunchState, error) {
	b, err := NewOrchService(s.core).readBook(room, true)
	if err != nil {
		return LaunchState{}, err
	}
	if b.version() != revision || confirmation != spec.Repository || spec.Repository == "" {
		return LaunchState{}, errSetupScope
	}
	if b.Factory != nil && b.Factory.Project == b.room.ProjectID || b.Repo != nil && b.Repo.Project == b.room.ProjectID {
		return LaunchState{}, errors.New("本群已有仓库或初始化配置，请为新项目使用独立工作群")
	}
	if st, e := s.bossState(b); e != nil || !st.Enabled {
		return LaunchState{}, errors.New("请先为此群关联 AI 账号")
	}
	now := time.Now()
	f := &setupGrant{Project: b.room.ProjectID, Keys: keys, Marker: uuid.NewString(), State: SetupState{ID: uuid.NewString(), Spec: spec, Status: "armed", Updated: now.UnixMilli(), Expires: now.Add(24 * time.Hour).UnixMilli()}}
	if err = f.validateAccount(b); err != nil {
		return LaunchState{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Second)
	defer cancel()
	if err = s.setupOp()(ctx, f, "check", false); err != nil {
		return LaunchState{}, setupError(f, err)
	}
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	b.Factory = f
	return s.saveSetup(&b)
}
func (s *CloudService) saveSetup(b *pluginBook) (LaunchState, error) {
	st, err := s.saveLaunch(b)
	if err == nil && b.Factory == nil {
		s.core.Emit("rooms:changed", b.room.ID)
	}
	return st, err
}
func (s *CloudService) SetupForget(room string, revision int64, id string) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	f := b.Factory
	if f == nil || f.State.ID != id || f.Project != b.room.ProjectID || s.core.setups.live(room, id) {
		return LaunchState{}, errSetupScope
	}
	b.Factory = nil
	return s.saveSetup(&b)
}
func (s *CloudService) SetupPause(room, id string) error { return s.core.setups.pause(room, id) }

// A projected child can finish only the plan approved by its original
// group. It gets no new-project permission from the parent's scope.
func (s *CloudService) setupOrigin(b pluginBook) (pluginBook, error) {
	f := b.Factory
	source := b
	if f.Origin != "" {
		var err error
		source, err = NewOrchService(s.core).readBook(f.Origin, true)
		if err != nil || source.directory != b.directory || source.account.revision != b.account.revision ||
			f.Origin == b.room.ID || f.State.RoomID != b.room.ID ||
			source.room.ProjectID != f.OriginProject || source.room.ScopeStamp != f.OriginStamp {
			return pluginBook{}, errAutoAccount
		}
	}
	if source.autoForRoom() == nil {
		return pluginBook{}, errAutoAccount
	}
	return source, nil
}

// An explicit resume can pick up a replacement account only if the new
// grant still authorizes the same source and exact resource destinations.
func (s *CloudService) setupKeys(b pluginBook, resume bool) (SetupKeys, error) {
	f := b.Factory
	check := b
	if f.State.Auto {
		source, err := s.setupOrigin(b)
		if err != nil || !resume && b.account.Scope.ID != f.AccountID {
			return SetupKeys{}, errAutoAccount
		}
		// A default AI grant restricted to the parent is deliberately
		// inactive in the child. Check the initiating assistant without
		// granting the child any access to its model or chat context.
		if f.Origin != "" && b.Boss != nil && b.Boss.SourceID == defaultSource {
			if source.Boss == nil || source.Boss.SourceID != defaultSource || b.Boss.GrantID == "" || source.Boss.GrantID != b.Boss.GrantID {
				return SetupKeys{}, errSetupScope
			}
			check = source
		}
	}
	if bot, err := s.bossState(check); err != nil || !bot.Enabled {
		return SetupKeys{}, errSetupScope
	}
	if f.State.Auto {
		return b.account.resolve(f.State.Spec)
	}
	return f.Keys, nil
}

func (s *CloudService) SetupResume(room string, revision int64, id string) (LaunchState, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return LaunchState{}, err
	}
	defer release()
	st := s.setupState(b)
	if st == nil || st.ID != id || !slices.Contains([]string{"paused", "unknown"}, st.Status) || b.Repo != nil && b.Repo.Project == b.room.ProjectID {
		return LaunchState{}, errSetupScope
	}
	if _, err := s.setupKeys(b, true); err != nil {
		return LaunchState{}, err
	}
	f := b.Factory
	if f.State.Auto {
		f.AccountID = b.account.Scope.ID
	}
	f.State.Status, f.State.Error = "running", ""
	f.State.Updated = time.Now().UnixMilli()
	if err = b.persist(s.core); err != nil {
		return LaunchState{}, err
	}
	s.startSetup(room, id)
	s.core.Emit("rooms:changed", room)
	return s.setupOptions(b), nil
}

func setupError(f *setupGrant, err error) error {
	if err == nil {
		return nil
	}
	if f.Keys.contains(err.Error()) || !deliveryText(err.Error(), 300) || strings.Contains(err.Error(), "://") {
		return errors.New("平台请求失败，请在对应平台检查账号、权限及资源状态")
	}
	return err
}
