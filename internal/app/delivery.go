package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"agentmux/internal/forge"
	"agentmux/internal/memory"
	"agentmux/internal/plugin"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

type DeliveryRepo struct {
	Provider   string `json:"provider"`
	Repository string `json:"repository"`
	Base       string `json:"base"`
}
type deliveryRepoSecret struct {
	DeliveryRepo
	ID, Project, Token string
}
type DeliveryOptions struct {
	Onboarding string `json:"onboarding,omitempty"`
	CloudState
	Repo *DeliveryRepo `json:"repo,omitempty"`
}
type DeliveryWorker struct {
	SkillStamp string `json:"skillStamp,omitempty"`
	AccountID  string `json:"accountId"`
	Model      string `json:"model"`
}
type DeliveryInput struct {
	IncludeOnboarding bool             `json:"includeOnboarding,omitempty"`
	Goal              string           `json:"goal"`
	Developer         DeliveryWorker   `json:"developer"`
	Reviewers         []DeliveryWorker `json:"reviewers"`
	Paths             []string         `json:"paths"`
	MaxRepairs        int              `json:"maxRepairs"`
	RequireCI         bool             `json:"requireCI"`
	AutoAccept        bool             `json:"autoAccept"`
}
type Delivery struct {
	IncludeOnboarding bool `json:"includeOnboarding,omitempty"`
	DeliveryRepo
	Branch     string          `json:"branch"`
	BaseSHA    string          `json:"baseSha"`
	Head       string          `json:"head"`
	Number     int             `json:"number"`
	URL        string          `json:"url"`
	Paths      []string        `json:"paths"`
	Round      int             `json:"round"`
	MaxRepairs int             `json:"maxRepairs"`
	RequireCI  bool            `json:"requireCI"`
	AutoAccept bool            `json:"autoAccept"`
	CI         string          `json:"ci"`
	Phase      string          `json:"phase"`
	Events     []DeliveryEvent `json:"events"`
}
type DeliveryEvent struct {
	At        int64  `json:"at"`
	Kind      string `json:"kind"`
	AccountID string `json:"accountId"`
	Name      string `json:"name"`
	Body      string `json:"body"`
	SHA       string `json:"sha"`
	Round     int    `json:"round"`
}

// Persist only references and approval proofs. A disconnected account or
// rotated credential cannot silently authorize another iteration.
type deliveryBinding struct {
	OnboardingStamp string `json:",omitempty"`
	RepoID          string
	Workers         []DeliveryWorker
	Approvals       map[string]string
	Sessions        []string
	Requests        []string
}
type deliveryForge interface {
	Head(context.Context, string) (string, error)
	Read(context.Context, string, string) (forge.File, error)
	Commit(context.Context, string, string, string, []forge.File, bool) (string, error)
	Open(context.Context, string, string, string, string) (forge.Request, error)
	Check(context.Context, int, string, string) (forge.Request, error)
	Checks(context.Context, string) (string, error)
}
type deliveryTurn func(context.Context, cloudBinding, string, string, string, func(string) error) (string, error)

func (b pluginBook) hasDeliveryCredential(text string) bool {
	if b.hasLaunchCredential(text) || b.defaultAI.contains(text) {
		return true
	}
	if b.Boss != nil && b.Boss.Key != "" && strings.Contains(text, b.Boss.Key) {
		return true
	}
	if b.Repo != nil && b.Repo.Token != "" && strings.Contains(text, b.Repo.Token) {
		return true
	}
	for _, e := range b.Cloud {
		if e.Key != "" && strings.Contains(text, e.Key) {
			return true
		}
	}
	return false
}

func (s *CloudService) options(b pluginBook) DeliveryOptions {
	result := DeliveryOptions{CloudState: s.state(b), Onboarding: b.onboardingProject()}
	if b.Repo != nil && b.Repo.Project == b.room.ProjectID {
		result.Repo = &b.Repo.DeliveryRepo
	}
	return result
}
func (s *CloudService) DeliveryOptions(room string) (DeliveryOptions, error) {
	b, err := NewOrchService(s.core).readBook(room, true)
	if err != nil {
		return DeliveryOptions{}, err
	}
	return s.options(b), nil
}
func (s *CloudService) DeliveryRepo(room string, revision int64, repo DeliveryRepo, token string) (DeliveryOptions, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return DeliveryOptions{}, err
	}
	defer release()
	repo.Repository = forge.RepositoryPath(repo.Provider, repo.Repository)
	if err = forge.Validate(repo.Provider, repo.Repository, repo.Base); err != nil {
		return DeliveryOptions{}, err
	}
	if token == "" && b.Repo != nil && b.Repo.Project == b.room.ProjectID && repo.Provider == b.Repo.Provider && repo.Repository == b.Repo.Repository {
		token = b.Repo.Token
	}
	meta := repo.Provider + "\n" + repo.Repository + "\n" + repo.Base
	if _, secret := memory.Redact(meta); secret || extraSecret.MatchString(meta) || b.bossSensitive(meta) || token == "" || len(token) > 4096 || !validToken.MatchString(token) || strings.Contains(meta, token) || b.railway.contains(token) {
		return DeliveryOptions{}, errors.New("enter a valid repository token separately from the repository and branch")
	}
	if err = b.resetLaunchTargets(); err != nil {
		return DeliveryOptions{}, err
	}
	b.Repo = &deliveryRepoSecret{DeliveryRepo: repo, ID: uuid.NewString(), Project: b.room.ProjectID, Token: token}
	if err = b.persist(s.core); err != nil {
		return DeliveryOptions{}, err
	}
	return s.options(b), nil
}
func (s *CloudService) DeliveryForget(room string, revision int64) (DeliveryOptions, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return DeliveryOptions{}, err
	}
	defer release()
	if err = b.resetLaunchTargets(); err != nil {
		return DeliveryOptions{}, err
	}
	b.Repo = nil
	if err = b.persist(s.core); err != nil {
		return DeliveryOptions{}, err
	}
	return s.options(b), nil
}

var errDeliveryScope = errors.New("请核对群组、云员工和仓库授权，连接已变更或不可用")

func (s *CloudService) resolveDelivery(b pluginBook, bind *deliveryBinding) ([]cloudBinding, error) {
	if b.Repo == nil || bind == nil || b.Repo.ID != bind.RepoID || b.Repo.Project != b.room.ProjectID || len(bind.Workers) < 2 || len(bind.Workers) > 4 {
		return nil, errDeliveryScope
	}
	if bind.OnboardingStamp != "" && bind.OnboardingStamp != b.onboardingStamp() {
		return nil, errOnboardingChanged
	}
	var staff []cloudBinding
	for _, worker := range bind.Workers {
		e, err := s.target(b, worker.AccountID)
		if err != nil {
			return nil, err
		}
		a := e.Account
		if !deliveryAvailable(a) || a.Repository != "" && !strings.EqualFold(b.Repo.Repository, a.Repository) {
			return nil, errDeliveryScope
		}
		if worker.SkillStamp != "" {
			c, _, err := cloudCandidate(b.room, a, StaffCandidate{})
			if err != nil || c.Stamp != worker.SkillStamp {
				return nil, errStaffChanged
			}
		}
		if personal(a.Provider) {
			if e.Identity == "" || worker.Model != "" || a.Provider == "codex" && (a.Mode != "codex-env" || b.Repo.Provider != "github" || a.Repository == "" || !envIDPattern.MatchString(a.EnvironmentID)) {
				return nil, errDeliveryScope
			}
		} else {
			if e.Key == "" || extraSecret.MatchString(worker.Model) || strings.Contains(worker.Model, b.Repo.Token) || strings.Contains(worker.Model, e.Key) {
				return nil, errDeliveryScope
			}
			if err = plugin.ValidateDelivery(a.Provider, a.EnvironmentID, worker.Model); err != nil {
				return nil, err
			}
		}
		for idx, other := range staff {
			if a.Provider == "anthropic" && other.Account.Provider == a.Provider && bind.Workers[idx].Model == worker.Model {
				return nil, errors.New("不同岗位请使用不同的 Claude Agent ID")
			}
			if a.ID == other.Account.ID || a.AgentID != "" && a.AgentID == other.Account.AgentID || personal(a.Provider) && a.Provider == other.Account.Provider && e.Identity == other.Identity {
				return nil, errors.New("开发和评审需要不同的员工，不能重复使用同一登录身份")
			}
		}
		staff = append(staff, *e)
	}
	return staff, nil
}

func (r *teamRecord) deliveryEvent(i int, kind, body string) {
	d := r.Delivery
	e := DeliveryEvent{At: time.Now().UnixMilli(), Kind: kind, Name: "AgentMux", Body: body, SHA: d.Head, Round: d.Round}
	if i >= 0 {
		e.Name = r.Tasks[i].AgentName
		e.AccountID = r.Binding.Workers[i].AccountID
	}
	if kind == "feedback" {
		e.Name = "项目负责人"
	}
	d.Events = append(d.Events, e)
}

func (s *CloudService) DeliveryStart(room string, revision int64, in DeliveryInput) (TeamRun, error) {
	b, release, err := s.edit(room, revision)
	if err != nil {
		return TeamRun{}, err
	}
	defer release()
	in.Goal = strings.TrimSpace(in.Goal)
	if b.Repo == nil || in.MaxRepairs < 0 || in.MaxRepairs > 8 || !deliveryText(in.Goal, 4000) || !deliveryPaths(in.Paths) || b.hasDeliveryCredential(in.Goal+"\n"+strings.Join(in.Paths, "\n")) {
		return TeamRun{}, errors.New("请检查目标、文件范围、返工上限和仓库设置")
	}
	bind := &deliveryBinding{RepoID: b.Repo.ID, Workers: append([]DeliveryWorker{in.Developer}, in.Reviewers...)}
	if in.IncludeOnboarding {
		bind.OnboardingStamp = b.onboardingStamp()
		if bind.OnboardingStamp == "" {
			return TeamRun{}, errOnboardingChanged
		}
	}
	staff, err := s.resolveDelivery(b, bind)
	if err != nil {
		return TeamRun{}, err
	}
	id := uuid.NewString()
	d := &Delivery{IncludeOnboarding: in.IncludeOnboarding, DeliveryRepo: b.Repo.DeliveryRepo, Branch: "agentmux/" + id, Paths: in.Paths, MaxRepairs: in.MaxRepairs, RequireCI: in.RequireCI, AutoAccept: in.AutoAccept, Phase: "prepare"}
	r := teamRecord{TeamRun: TeamRun{TeamInfo: store.TeamInfo{ID: id, RoomID: room, Goal: in.Goal}, Delivery: d, Mode: "review", Planner: "manual"}, Binding: bind, directoryRevision: b.directory}
	for i, e := range staff {
		a := e.Account
		task := TeamTask{TeamMember: TeamMember{AgentID: a.AgentID, Role: "开发", ProjectID: e.Project}, AgentName: a.Name, CLI: a.Provider, HostName: a.Provider, Path: d.Repository, Status: "pending", TeamAssignment: TeamAssignment{DependsOn: []int{}, Instruction: in.Goal}}
		if task.AgentID == "" {
			task.AgentID = a.ID
		}
		if i > 0 {
			task.Role = "评审"
			task.ReadOnly = true
			task.DependsOn = []int{1}
		}
		r.Tasks = append(r.Tasks, task)
	}
	r.deliveryEvent(0, "receipt", fmt.Sprintf("自动回执 · 已接单，正在核对 %s 的 %s 分支。", d.Repository, d.Base))
	// Consume the confirmation once, even if the caller loses the RPC response.
	if err = b.persist(s.core); err != nil {
		return TeamRun{}, err
	}
	return s.launchDelivery(r, "start", "")
}
