// The browser test substitutes external I/O only, in a temporary Go overlay.
package app

import (
	"agentmux/internal/bootstrap"
	"agentmux/internal/hosting"
	"context"
	"errors"
	"strings"
	"time"
)

func factoryFixture(c *Core, d bool) *CloudService {
	s := launchFixture(c, d)
	model := s.bossTurn
	s.bossTurn = func(ctx context.Context, b pluginBook, source, modelID, system, input string) (string, error) {
		if b.Factory == nil || b.Factory.Keys.contains(system+input) || strings.Contains(input, "team_xingtu") {
			return "", errors.New("setup permission leak")
		}
		if !strings.Contains(system, "infrastructure setup") {
			return `{"reply":"可以。先讨论门店自提的范围，等你确定后再立项。","hires":[]}`, nil
		}
		return model(ctx, b, source, modelID, system, input)
	}
	s.provision = func(ctx context.Context, f *setupGrant, step string, reconcile bool) error {
		if f.State.Spec.Repository != "xingtu/shop" || f.Keys.Git != "demo-gh-token" || f.Keys.Vercel != "host-fixture-vercel" || f.Keys.Neon != "demo-neon-token" || f.Keys.Cloudflare != "demo-dns-token" {
			return errors.New("unexpected scope")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
		switch step {
		case "check", "test-env", "production-env", "domain":
		case "repository":
			f.Repo = bootstrap.GitRepo{ID: "4826", Base: "main", Head: strings.Repeat("a", 40)}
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
			if !reconcile {
				return bootstrap.ErrDataUnknown
			}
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
