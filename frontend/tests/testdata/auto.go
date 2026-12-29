// Built only by auto.browser.cjs. Keep real account storage, prompt assembly,
// planning, worker checkpoints and group transactions. Replace vendor I/O.
package app

import (
	"context"
	"errors"
	"strings"
	"time"

	"agentmux/internal/bootstrap"
	"agentmux/internal/hosting"
)

func autoBrowserFixture(c *Core, d bool) *CloudService {
	s := launchFixture(c, d)
	s.forge = func(deliveryRepoSecret) deliveryForge { return demoLaunchGit{} }
	keys := SetupKeys{Git: "demo-gh-token", Vercel: "host-fixture-vercel", Neon: "demo-neon-token", Cloudflare: "demo-dns-token"}
	s.bossTurn = func(_ context.Context, b pluginBook, source, model, system, input string) (string, error) {
		prompt := system + input
		if model != "gpt-4.1-mini" || keys.contains(prompt) || strings.Contains(prompt, "demo-test-key") || strings.Contains(prompt, "team_xingtu") || strings.Contains(prompt, "org-xingtu") || strings.Contains(prompt, "apps.example.com") {
			return "", errors.New("unexpected model or account disclosure")
		}
		if source == parentSource && b.room.Name == "星图商城" && strings.Contains(input, "自提流程") && !strings.Contains(input, "离线工具箱") {
			return `{"reply":"自提流程分三步，顾客下单后锁定门店库存，到店出示取件码，店员核销后完成订单。","hires":[]}`, nil
		}
		if source != "direct" || b.room.ID != "all" {
			return "", errors.New("unexpected assistant")
		}
		if !strings.Contains(system, "Available capabilities: hosting=true, database=true, domain=true, preview=true") {
			return `{"reply":"可以，先讨论范围。","hires":[]}`, nil
		}
		if strings.Contains(input, "离线工具箱") && !strings.Contains(input, "商城") {
			return `{"reply":"离线命令行工具用私有仓库存放源码和测试即可，数据保存在本机。","project":{"title":"离线工具箱","slug":"toolbox","hosting":false,"database":false,"domain":false,"preview":false,"reason":"本地运行，先准备源码仓库和测试分支。"},"hires":[{"name":"云川","role":"backend","duty":"开发命令行工具"}]}`, nil
		}
		if strings.Contains(input, "商城") {
			return `{"reply":"我会把门店自提作为首版目标，安排小禾梳理订单流程、明川负责库存接口、青柠开发页面。预览环境和正式环境会分开。","project":{"title":"星图商城","slug":"shop","hosting":true,"database":true,"domain":true,"preview":true,"reason":"订单和库存需要持久化，测试和生产使用独立数据库。为商城分配子域名，并准备测试首页预览。"},"hires":[{"name":"小禾","role":"pm","duty":"协调门店自提与订单流程"},{"name":"明川","role":"backend","duty":"开发库存和核销接口"},{"name":"青柠","role":"frontend","duty":"开发商品列表与购物车"}]}`, nil
		}
		return "", errors.New("unexpected goal or another project in prompt")
	}
	s.provision = func(ctx context.Context, f *setupGrant, step string, reconcile bool) error {
		spec := f.State.Spec
		if spec.Provider != "github" || !strings.HasPrefix(spec.Repository, "xingtu/") || reconcile {
			return errors.New("unexpected setup target")
		}
		id := "4826"
		switch {
		case strings.HasPrefix(f.slug(), "am-check-"):
			if step != "check" || f.Keys != keys {
				return errors.New("account probe attempted a write")
			}
			return nil
		case strings.HasPrefix(f.slug(), "shop-"):
			if f.Keys != keys || spec.Team != "team_xingtu" || spec.Org != "org-xingtu" || spec.Domain != f.slug()+".apps.example.com" || !spec.Preview {
				return errors.New("missing store capabilities")
			}
		case strings.HasPrefix(f.slug(), "toolbox-"):
			id = "4827"
			if f.Keys != (SetupKeys{Git: keys.Git}) || spec.Team != "" || spec.Org != "" || spec.Domain != "" || spec.Preview {
				return errors.New("unexpected toolbox capabilities")
			}
		default:
			return errors.New("unexpected repository")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(160 * time.Millisecond):
		}
		switch step {
		case "check", "test-env", "production-env", "domain":
		case "repository":
			f.Repo = bootstrap.GitRepo{ID: id, Base: "main", Head: strings.Repeat("a", 40)}
			f.State.Base = f.Repo.Base
		case "staging":
			f.Repo.Staging = f.Repo.Head
		case "scaffold":
			f.Repo.Staging = demoSHA("test")
		case "hosting":
			f.State.ProjectID = "prj_xingtu"
		case "test-db":
			f.State.TestDB = "shop-test-234"
		case "production-db":
			f.State.ProductionDB = "shop-production-663"
		case "dns":
			f.State.Record = strings.Repeat("1", 32)
		case "preview":
			f.Preview = &hosting.Info{ID: "dpl_xingtu01", Name: "shop · preview", Status: "queued"}
		default:
			return errors.New("unexpected operation")
		}
		return nil
	}
	return s
}
