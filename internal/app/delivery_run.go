package app

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"agentmux/internal/forge"
	"agentmux/internal/plugin"
	"agentmux/internal/store"
)

type deliveryJob struct {
	ctx             context.Context
	service         *CloudService
	orch            *OrchService
	r               *teamRecord
	remote          deliveryForge
	original, files []forge.File
	credentials     protectedCredentials
	roleSkills      map[string]store.Skill
	onboarding      *sharedOnboarding
}

func (s *CloudService) DeliveryAction(id string, revision int, action, feedback string) (TeamRun, error) {
	o := NewOrchService(s.core)
	r, err := o.loadTeam(id)
	if err != nil {
		return TeamRun{}, err
	}
	d := r.Delivery
	if d == nil || r.Binding == nil || r.Revision != revision || r.ID != id {
		return TeamRun{}, errors.New("交付状态已变化，请刷新")
	}
	waiting := r.Status == "review"
	failed := r.Status == "failed"
	feedback = strings.TrimSpace(feedback)
	switch {
	case action == "cancel" && r.Status == "running":
		return r.TeamRun, o.TeamCancel(id)
	case action == "cancel" && waiting:
		r.interrupt(false)
		r.deliveryEvent(-1, "cancel", "已停止验收。远程提案保留。")
		err = o.saveTeam(&r)
		return r.TeamRun, err
	case action == "return" && (waiting || failed) && d.Number > 0 && deliveryText(feedback, 4000) && d.Round < 50:
		// Revoke the previous approvals before any network request, even
		// if a transient read failure prevents this revision from starting.
		r.Binding.Approvals = nil
		r.Binding.Requests = append(r.Binding.Requests, feedback)
		// An explicit continuation after a budget stop still includes the
		// reviewers' defects, even when the operator only says "continue".
		if failed && d.Phase == "review" {
			for _, event := range d.Events {
				if event.Kind == "changes" && event.SHA == d.Head {
					feedback += "\n" + event.Name + " · " + event.Body
				}
			}
		}
		d.Phase, d.CI = "prepare", ""
		r.deliveryEvent(-1, "feedback", r.Binding.Requests[len(r.Binding.Requests)-1])
	case action == "accept" && waiting, action == "recheck" && failed && d.Phase == "ci" && d.Number > 0:
	default:
		return TeamRun{}, errors.New("当前状态无法执行该操作，请核对返工意见和轮次")
	}
	b, err := o.readBook(r.RoomID, true)
	if err != nil {
		return TeamRun{}, err
	}
	if action == "return" && b.hasDeliveryCredential(feedback) {
		return TeamRun{}, errors.New("返工意见包含凭据")
	}
	if _, err = s.resolveDelivery(b, r.Binding); err != nil {
		return TeamRun{}, err
	}
	return s.launchDelivery(r, action, feedback)
}

func (s *CloudService) launchDelivery(r teamRecord, action, feedback string) (TeamRun, error) {
	ctx, finish, err := s.core.teams.begin(r.ID, 2*time.Hour)
	if err != nil {
		return TeamRun{}, err
	}
	o := NewOrchService(s.core)
	r.Status = "running"
	if err = o.saveTeam(&r); err != nil {
		finish()
		return TeamRun{}, err
	}
	// Never mutate slices reachable through the RPC response.
	snapshot, err := o.loadTeam(r.ID)
	if err != nil {
		finish()
		return TeamRun{}, err
	}
	go func() {
		defer finish()
		j := deliveryJob{ctx: ctx, service: s, orch: o, r: &r}
		if err := j.run(action, feedback); err != nil {
			if ctx.Err() != nil {
				r.interrupt(false)
				r.deliveryEvent(-1, "cancel", "已取消或超时，未继续派单。云端可能仍在运行，请核对任务和分支。")
			} else {
				r.Status = "failed"
				for i := range r.Tasks {
					if t := &r.Tasks[i]; t.Status == "running" {
						t.Status = "failed"
						t.Error = err.Error()
					}
				}
				r.deliveryEvent(-1, "error", err.Error())
			}
			_ = o.saveTeam(&r)
		}
	}()
	return snapshot.TeamRun, nil
}

func (j *deliveryJob) save() error { return j.orch.saveTeam(j.r) }
func (j *deliveryJob) emit(i int, kind, body string) error {
	j.r.deliveryEvent(i, kind, body)
	return j.save()
}

func (j *deliveryJob) scope() ([]cloudBinding, error) {
	if err := j.ctx.Err(); err != nil {
		return nil, err
	}
	b, err := j.orch.readBook(j.r.RoomID, true)
	if err != nil {
		return nil, err
	}
	staff, err := j.service.resolveDelivery(b, j.r.Binding)
	if err != nil {
		return nil, err
	}
	if b.Repo.DeliveryRepo != j.r.Delivery.DeliveryRepo || len(staff) != len(j.r.Tasks) {
		return nil, errDeliveryScope
	}
	if (j.r.Binding.OnboardingStamp != "") != j.r.Delivery.IncludeOnboarding {
		return nil, errOnboardingChanged
	}
	if j.credentials == nil {
		j.credentials = protectedCredentials{}
	}
	// Recheck launch credentials even when delivery hasn't opted into
	// onboarding. An accidentally committed deployment key must not be sent.
	j.credentials.addLaunch(b)
	if j.remote == nil {
		if j.r.Delivery.IncludeOnboarding {
			j.onboarding = &sharedOnboarding{Room: b.onboardingRoom(), Project: b.onboardingProject()}
		}
		j.roleSkills = map[string]store.Skill{}
		for i, e := range staff {
			if j.r.Binding.Workers[i].SkillStamp == "" {
				continue
			}
			_, preset, err := cloudCandidate(b.room, e.Account, StaffCandidate{})
			if err != nil {
				return nil, err
			}
			if preset.ID != "" {
				j.roleSkills[e.Account.ID] = preset
			}
		}
		j.credentials.add(b.Repo.Token)
		for _, e := range staff {
			j.credentials.add(e.Key)
		}
		if j.service.forge != nil {
			j.remote = j.service.forge(*b.Repo)
		} else {
			j.remote = forge.Client{Provider: b.Repo.Provider, Repository: b.Repo.Repository, Token: b.Repo.Token}
		}
	}
	return staff, nil
}

var errDeliveryMoved = errors.New("分支、基线或提案已变化，不能沿用之前的评审，请核对后重新派单")

func (j *deliveryJob) verify() error {
	if _, err := j.scope(); err != nil {
		return err
	}
	d := j.r.Delivery
	base, err := j.remote.Head(j.ctx, d.Base)
	if err != nil {
		return err
	}
	if base == "" || d.BaseSHA != "" && base != d.BaseSHA {
		return errDeliveryMoved
	}
	d.BaseSHA = base
	if d.Head != "" {
		pr, err := j.remote.Check(j.ctx, d.Number, d.Branch, d.Base)
		if err != nil {
			return err
		}
		if !pr.Open || pr.Head != d.Head || pr.Number != d.Number || pr.URL != d.URL {
			return errDeliveryMoved
		}
		head, err := j.remote.Head(j.ctx, d.Branch)
		if err != nil {
			return err
		}
		if head != d.Head {
			return errDeliveryMoved
		}
	}
	return nil
}

func (j *deliveryJob) currentSHA() string {
	d := j.r.Delivery
	if d.Head != "" {
		return d.Head
	}
	return d.BaseSHA
}

func (j *deliveryJob) read(sha string) ([]forge.File, error) {
	var files []forge.File
	for _, p := range j.r.Delivery.Paths {
		f, err := j.remote.Read(j.ctx, sha, p)
		if err != nil {
			return nil, err
		}
		if f.Path != p {
			return nil, errDeliveryMoved
		}
		files = append(files, f)
	}
	return files, checkDeliveryFiles(files)
}

func (j *deliveryJob) ask(i int, feedback, report string) (deliveryReport, error) {
	r, d := j.r, j.r.Delivery
	t := &r.Tasks[i]
	t.Status, t.Attempt, t.StartedAt = "running", d.Round, time.Now().Unix()
	t.Result, t.Error, t.EndedAtMS, t.EndedAt = "", "", 0, 0
	kind, msg := "start", "正在派发开发任务，等待云端回复。"
	branch, reviewSHA := d.Base, ""
	if d.Head != "" {
		branch = d.Branch
	}
	if i > 0 {
		kind, msg, reviewSHA = "review", "正在发送当前提交和基线文件，等待独立评审。", d.Head
	}
	if err := j.emit(i, kind, msg); err != nil {
		return deliveryReport{}, err
	}
	staff, err := j.scope()
	if err != nil {
		return deliveryReport{}, err
	}
	e := staff[i]
	model := r.Binding.Workers[i].Model
	if j.onboarding != nil {
		j.onboarding.Progress, err = j.orch.core.Store.RoomProgress(j.r.RoomID)
		if err != nil {
			return deliveryReport{}, err
		}
	}
	prompt := j.prompt(i, feedback, report)
	if j.credentials.contains(prompt) {
		return deliveryReport{}, errors.New("任务中包含账号或仓库凭据，已停止发送")
	}
	onSession := func(id string) error {
		r.Binding.Sessions = append(r.Binding.Sessions, id)
		if err := j.save(); err != nil {
			return err
		}
		_, err := j.scope()
		return err
	}
	var raw string
	if j.service.turn != nil {
		raw, err = j.service.turn(j.ctx, e, model, branch, prompt, onSession)
	} else if personal(e.Account.Provider) {
		raw, err = j.service.personalDelivery(j.ctx, e, branch, prompt, onSession)
	} else {
		raw, err = (plugin.Hosted{Provider: e.Account.Provider, Key: e.Key}).Deliver(j.ctx, e.Account.EnvironmentID, model, prompt, onSession)
	}
	if err != nil {
		return deliveryReport{}, fmt.Errorf("%s · %w", e.Account.Name, err)
	}
	if _, err = j.scope(); err != nil {
		return deliveryReport{}, err
	}
	result, err := decodeDelivery(raw, reviewSHA)
	if err != nil {
		return deliveryReport{}, err
	}
	if j.credentials.contains(result.Report) || j.credentials.contains(result.Evidence) {
		return deliveryReport{}, errors.New("回复包含凭据，已停止交付")
	}
	for _, file := range result.Files {
		if j.credentials.contains(file.Content) {
			return deliveryReport{}, errors.New("改动包含凭据，已拒绝提交")
		}
	}
	t.Result = result.Report + "\n\n核对依据 · " + result.Evidence
	t.Status, t.EndedAtMS = "done", time.Now().UnixMilli()
	t.EndedAt = t.EndedAtMS / 1000
	if i == 0 {
		kind = "report"
	} else {
		kind = result.Decision
		if kind == "approve" {
			r.Binding.Approvals[e.Account.ID] = d.Head
		}
	}
	return result, j.emit(i, kind, t.Result)
}

func (j *deliveryJob) publish(report deliveryReport) error {
	d := j.r.Delivery
	after, changes, err := report.changes(j.files)
	if err != nil {
		return err
	}
	d.Phase = "publish"
	if err = j.save(); err != nil {
		return err
	}
	if err = j.verify(); err != nil {
		return err
	}
	title := "AgentMux · " + j.r.ID[:8]
	sha, err := j.remote.Commit(j.ctx, d.Branch, j.currentSHA(), fmt.Sprintf("%s · round %d", title, d.Round), changes, d.Head == "")
	if err != nil {
		return fmt.Errorf("提交未确认，请核对 %s 后再操作 · %w", d.Branch, err)
	}
	if sha == "" || sha == j.currentSHA() {
		return errDeliveryMoved
	}
	d.Head = sha
	if err = j.emit(0, "commit", fmt.Sprintf("已提交 %d 个文件到 %s", len(changes), d.Branch)); err != nil {
		return err
	}
	if d.Number == 0 {
		if _, err = j.scope(); err != nil {
			return err
		}
		pr, err := j.remote.Open(j.ctx, d.Branch, d.Base, title, "AgentMux delivery "+j.r.ID+". Review in the originating room. No automatic merge.")
		if err != nil {
			return fmt.Errorf("提案创建未确认，请核对远程分支 · %w", err)
		}
		if !pr.Open || pr.Head != d.Head || pr.Number <= 0 || pr.URL == "" {
			return errDeliveryMoved
		}
		d.Number, d.URL = pr.Number, pr.URL
		if err = j.emit(-1, "proposal", fmt.Sprintf("已创建提案 #%d，后续修订将继续提交到这里。", pr.Number)); err != nil {
			return err
		}
	}
	if err = j.verify(); err != nil {
		return err
	}
	j.files, err = j.read(sha)
	if err != nil {
		return err
	}
	if !slices.Equal(j.files, after) {
		return errors.New("远程内容与本轮提交不一致，已终止评审")
	}
	return nil
}

func (j *deliveryJob) run(action, feedback string) error {
	r, d := j.r, j.r.Delivery
	if err := j.verify(); err != nil {
		return err
	}
	if action == "accept" || action == "recheck" {
		return j.gate(action == "accept")
	}
	var err error
	j.original, err = j.read(d.BaseSHA)
	if err != nil {
		return err
	}
	j.files = j.original
	if d.Head != "" {
		j.files, err = j.read(d.Head)
		if err != nil {
			return err
		}
	}
	for attempt := 0; ; attempt++ {
		if attempt > d.MaxRepairs || d.Round >= 50 {
			return errors.New("已达到本次返工上限，未验收。请核对意见后决定是否继续。")
		}
		d.Phase, d.Round, d.CI = "develop", d.Round+1, ""
		r.Binding.Approvals = map[string]string{}
		for i := range r.Tasks {
			r.Tasks[i].Status = "pending"
			r.Tasks[i].Result = ""
			r.Tasks[i].Error = ""
		}
		result, err := j.ask(0, feedback, "")
		if err != nil {
			return err
		}
		if err = j.publish(result); err != nil {
			return err
		}
		d.Phase = "review"
		var findings []string
		for i := 1; i < len(r.Tasks); i++ {
			if err = j.verify(); err != nil {
				return err
			}
			opinion, err := j.ask(i, feedback, r.Tasks[0].Result)
			if err != nil {
				return err
			}
			if opinion.Decision == "changes" {
				findings = append(findings, r.Tasks[i].AgentName+" · "+r.Tasks[i].Result)
			}
		}
		if len(findings) == 0 {
			return j.gate(false)
		}
		feedback = strings.Join(findings, "\n")
		if attempt < d.MaxRepairs && d.Round < 50 {
			if err = j.emit(-1, "return", "已将本轮全部修改意见转交给 "+r.Tasks[0].AgentName+"，修订后全员重新评审。"); err != nil {
				return err
			}
		}
	}
}

func (j *deliveryJob) gate(manual bool) error {
	r, d := j.r, j.r.Delivery
	if d.Head == "" || d.Number == 0 || len(r.Binding.Workers) < 2 {
		return errDeliveryMoved
	}
	for _, reviewer := range r.Binding.Workers[1:] {
		if r.Binding.Approvals[reviewer.AccountID] != d.Head {
			return errors.New("当前提交尚未通过全部评审")
		}
	}
	if d.RequireCI {
		d.Phase = "ci"
		if err := j.save(); err != nil {
			return err
		}
		for poll := 0; ; poll++ {
			if err := j.verify(); err != nil {
				return err
			}
			state, err := j.remote.Checks(j.ctx, d.Head)
			if err != nil {
				return err
			}
			if state != d.CI {
				d.CI = state
				label := map[string]string{"success": "通过", "failed": "失败", "missing": "尚未上报", "pending": "执行中"}[state]
				if label == "" {
					label = "未知"
				}
				if err = j.emit(-1, "ci", "当前提交的 CI · "+label); err != nil {
					return err
				}
			}
			if state == "success" {
				break
			}
			if state != "pending" || poll >= 20 {
				return errors.New("CI 未通过、未上报或仍在运行。请核对流水线后重新检查，或附上失败信息打回。")
			}
			select {
			case <-j.ctx.Done():
				return j.ctx.Err()
			case <-time.After(15 * time.Second):
			}
		}
	} else {
		d.CI = "skipped"
	}
	if err := j.verify(); err != nil {
		return err
	}
	if _, err := j.scope(); err != nil {
		return err
	}
	if !d.AutoAccept && !manual {
		r.Status, d.Phase = "review", "accept"
		return j.emit(-1, "ready", "全员已通过当前版本，请负责人验收或打回。")
	}
	r.Status, d.Phase = "accepted", "done"
	return j.emit(-1, "accepted", "当前提交已验收。提案保留，未自动合并。")
}
