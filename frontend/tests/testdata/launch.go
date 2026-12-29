// Compiled only with the launch.browser.cjs test overlay. The application
// runs its real validation and persistence without contacting a vendor.
package app

import (
	"context"
	"errors"
	"strings"

	"agentmux/internal/forge"
	"agentmux/internal/hosting"
)

type demoLaunch struct{ stage string }

func (d demoLaunch) Check(context.Context) (hosting.Info, error) {
	domain := "shop.example.com"
	if d.stage == "test" {
		domain = "staging.example.com"
	}
	return hosting.Info{Name: "星图商城 · " + d.stage, Status: "connected", Domains: []string{domain}}, nil
}
func (d demoLaunch) Deploy(_ context.Context, sha string) (hosting.Info, error) {
	if sha != demoSHA(d.stage) {
		return hosting.Info{}, errors.New("unexpected release")
	}
	return hosting.Info{ID: "dpl_xingtu01", Status: "queued"}, nil
}
func (d demoLaunch) Status(_ context.Context, id string) (hosting.Info, error) {
	return hosting.Info{ID: id, SHA: demoSHA(d.stage), Status: "ready"}, nil
}
func demoSHA(stage string) string {
	if stage == "production" {
		return "49c0fce6571f519c972f6af824b2c9ca25f147fe"
	}
	return "afcd337a7499227cb97e795fa8af33705be68803"
}

type demoLaunchGit struct{ forge.Client }

func (d demoLaunchGit) Head(_ context.Context, branch string) (string, error) {
	if branch == "main" {
		return demoSHA("production"), nil
	}
	if branch == "staging" {
		return demoSHA("test"), nil
	}
	return "", errors.New("no branch")
}
func launchFixture(c *Core, d bool) *CloudService {
	s := bossFixture(c, d)
	s.forge = func(repo deliveryRepoSecret) deliveryForge {
		if repo.Repository != "xingtu/shop" || repo.Token != "demo-gh-token" {
			panic("wrong Git identity")
		}
		return demoLaunchGit{}
	}
	s.hosting = func(e launchBinding, r DeliveryRepo) launchProvider {
		if !strings.HasPrefix(e.Token, "host-fixture-") {
			panic("wrong host credential")
		}
		return demoLaunch{e.View.Stage}
	}
	return s
}
