package app

import (
	"context"
	"errors"
	"strings"
	"time"

	"agentmux/internal/bootstrap"
	"agentmux/internal/hosting"
	"github.com/google/uuid"
)

// A step has at most one external write. After a lost acknowledgement
// reconcile must only read the exact resource, never send the write again.
type setupOperation func(ctx context.Context, f *setupGrant, step string, reconcile bool) error

func (s *CloudService) setupOp() setupOperation {
	if s.provision != nil {
		return s.provision
	}
	return runSetupStep
}

func runSetupStep(ctx context.Context, f *setupGrant, step string, reconcile bool) error {
	st := &f.State
	c := st.Spec
	git, host := f.git(), f.host()
	var err error
	switch step {
	case "check":
		if err = git.Check(ctx); err != nil || c.Team == "" {
			return err
		}
		if err = host.Check(ctx); err != nil {
			return err
		}
		if c.Org != "" {
			for _, stage := range []string{"test", "production"} {
				if err = f.db(stage).Check(ctx); err != nil {
					return err
				}
			}
		}
		if c.Domain != "" {
			if err = host.CheckDomain(ctx, c.Domain); err != nil {
				return err
			}
			return f.dns("").Check(ctx)
		}
	case "repository":
		if reconcile {
			f.Repo, err = git.Recover(ctx, f.Marker)
		} else {
			f.Repo, err = git.Create(ctx, f.Marker)
		}
		if err == nil {
			st.Base = f.Repo.Base
		}
	case "staging":
		if reconcile {
			var r bootstrap.GitRepo
			r, err = git.Read(ctx, f.Repo)
			if err == nil {
				if r.Head != f.Repo.Head || r.Staging != r.Head {
					return errSetupPending
				}
				f.Repo = r
			}
		} else {
			f.Repo, err = git.Staging(ctx, f.Repo)
		}
	case "scaffold":
		if reconcile {
			f.Repo, err = git.RecoverScaffold(ctx, f.Repo)
		} else {
			f.Repo, err = git.Scaffold(ctx, f.Repo)
		}
	case "hosting":
		if reconcile {
			st.ProjectID, err = host.InspectProject(ctx, "")
		} else {
			st.ProjectID, err = host.Create(ctx)
		}
	case "test-db", "production-db":
		stage := strings.TrimSuffix(step, "-db")
		n := f.db(stage)
		var db bootstrap.Database
		if reconcile {
			db, err = n.Inspect(ctx, "")
		} else {
			db, err = n.Create(ctx)
		}
		if err == nil {
			if db.ID == "" || db.ID == st.TestDB {
				return bootstrap.ErrDataUnknown
			}
			if stage == "test" {
				st.TestDB = db.ID
			} else {
				st.ProductionDB = db.ID
			}
		}
	case "test-env", "production-env":
		stage := strings.TrimSuffix(step, "-env")
		if reconcile {
			return host.HasDatabase(ctx, st.ProjectID, stage)
		}
		id := st.TestDB
		if stage == "production" {
			id = st.ProductionDB
		}
		if id == "" {
			return errSetupScope
		}
		n := f.db(stage)
		// Keep the connection string in memory for just this request. It never
		// enters the grant, project brief, group messages, or a progress receipt.
		for {
			db, e := n.Inspect(ctx, id)
			if e != nil {
				return e
			}
			if db.Ready && db.ID == id && db.URI != "" {
				return host.Database(ctx, st.ProjectID, stage, db.URI)
			}
			select {
			case <-ctx.Done():
				return errors.New("数据库尚未就绪，请稍后继续")
			case <-time.After(2 * time.Second):
			}
		}
	case "domain":
		if reconcile {
			_, err = host.HasDomain(ctx, st.ProjectID, c.Domain)
		} else {
			if err = f.dns("").Check(ctx); err == nil {
				err = host.Bind(ctx, st.ProjectID, "production", c.Domain)
			}
		}
	case "dns":
		target, e := host.HasDomain(ctx, st.ProjectID, c.Domain)
		if e != nil {
			return e
		}
		if reconcile {
			st.Record, err = f.dns(target).Inspect(ctx)
		} else {
			st.Record, err = f.dns(target).Bind(ctx)
		}
	case "preview":
		// Only the audited static scaffold on staging may be automatically
		// submitted. Never follow a moving branch, and never retry this request.
		f.Preview = &hosting.Info{Name: f.slug() + " · preview", Status: "unknown"}
		if reconcile {
			return nil
		}
		r, e := git.RecoverScaffold(ctx, f.Repo)
		if e != nil || r.Staging == "" || r.Staging != f.Repo.Staging {
			f.Preview = nil
			st.Error = "未提交预览，初始化版本无法确认。请在测试环境核对代码。"
			return nil
		}
		client := f.identity().client(hosting.Client{Token: f.Keys.Vercel, Target: f.target("test").target(f.repository())})
		info, e := client.Deploy(ctx, r.Staging)
		var pre hosting.PreflightError
		if errors.As(e, &pre) {
			f.Preview = nil
			st.Error = "未提交预览，请在测试环境检查 Vercel 和仓库访问权限。"
		} else if e == nil && info.ID != "" && !f.Keys.contains(info.ID) && (info.SHA == "" || info.SHA == r.Staging) {
			f.Preview.ID = info.ID
			f.Preview.Status = "queued"
		}
	default:
		return errSetupScope
	}
	return err
}

func (p setupIdentity) client(c hosting.Client) hosting.PreparedVercel {
	return hosting.PreparedVercel{Client: c, Name: p.Name, RepoID: p.RepoID, Marker: p.Marker, NeedDatabase: p.NeedDatabase}
}
func (f *setupGrant) identity() *setupIdentity {
	return &setupIdentity{Name: f.slug(), RepoID: f.Repo.ID, Marker: f.Marker, InitialSHA: f.Repo.Head, NeedDatabase: f.State.Spec.Org != ""}
}
func (f *setupGrant) repository() DeliveryRepo {
	c := f.State.Spec
	return DeliveryRepo{Provider: c.Provider, Repository: c.Repository, Base: f.Repo.Base}
}
func (f *setupGrant) target(stage string) LaunchTargetConfig {
	c := LaunchTargetConfig{Stage: stage, Provider: "vercel", Project: f.State.ProjectID, Team: f.State.Spec.Team, Branch: "staging"}
	if stage == "production" {
		c.Branch = f.Repo.Base
		c.Domain = f.State.Spec.Domain
	}
	return c
}

func (f *setupGrant) bind(b *pluginBook) {
	b.Repo = &deliveryRepoSecret{DeliveryRepo: f.repository(), Project: f.Project, ID: uuid.NewString(), Token: f.Keys.Git}
	if f.State.Spec.Team != "" {
		x := b.projectLaunch()
		x.Targets = nil
		for _, stage := range []string{"test", "production"} {
			v := LaunchEnvironment{LaunchTargetConfig: f.target(stage)}
			if stage == "test" && f.Preview != nil {
				v.Active = true
				v.CheckedAt = time.Now().UnixMilli()
				v.Info = f.Preview
				v.History = []LaunchRecord{{At: v.CheckedAt, SHA: f.Repo.Staging, ID: v.Info.ID, Status: v.Info.Status}}
				if v.Info.ID == "" {
					f.State.Error = "预览提交结果未知。请在 Vercel 核对记录，再到测试环境解除锁定。"
				}
			}
			x.Targets = append(x.Targets, launchBinding{View: v, RepoID: b.Repo.ID, Token: f.Keys.Vercel, Prepared: f.identity()})
		}
	}
	f.State.Status = "ready"
	f.Keys = SetupKeys{}
	f.Preview = nil
}
