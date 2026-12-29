// Compiled only with the launch and Railway browser test overlays. The application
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

const demoRailwayToken = "railway-fixture-for-local-test"

func demoRailwayTarget(stage string) hosting.RailwayTarget {
	t := hosting.RailwayTarget{
		Project: "11111111-1111-4111-8111-111111111111", ProjectName: "星图商城",
		Service: "22222222-2222-4222-8222-222222222222", ServiceName: "订单服务",
	}
	switch stage {
	case "test":
		t.Environment, t.EnvironmentName = "33333333-3333-4333-8333-333333333333", "Staging"
	case "production":
		t.Environment, t.EnvironmentName = "44444444-4444-4444-8444-444444444444", "Production"
	default:
		panic("unexpected Railway stage")
	}
	return t
}

type demoRailway struct{ demoLaunch }

func (demoRailway) Deploy(context.Context, string) (hosting.Info, error) {
	return hosting.Info{}, errors.New("Railway test is read-only")
}

func launchFixture(c *Core, d bool) *CloudService {
	s := bossFixture(c, d)
	s.forge = func(repo deliveryRepoSecret) deliveryForge {
		if repo.Repository != "xingtu/shop" || repo.Token != "demo-gh-token" {
			panic("wrong Git identity")
		}
		return demoLaunchGit{}
	}
	s.railwayCheck = func(_ context.Context, c hosting.Client) error {
		if c.Token != demoRailwayToken || c.Target != (hosting.Target{Provider: "railway"}) {
			return errors.New("invalid fixture grant")
		}
		return nil
	}
	s.railwayDiscover = func(_ context.Context, c hosting.Client) ([]hosting.RailwayTarget, error) {
		if c.Token != demoRailwayToken || c.Target.Provider != "railway" || c.Target.Forge != "github" || c.Target.Repository != "xingtu/shop" {
			return nil, errors.New("invalid fixture target")
		}
		return []hosting.RailwayTarget{demoRailwayTarget(c.Target.Stage)}, nil
	}
	s.hosting = func(e launchBinding, r DeliveryRepo) launchProvider {
		if v := e.View; v.Provider == "railway" {
			t := demoRailwayTarget(v.Stage)
			if e.Token != demoRailwayToken || v.RailwayAccessID == "" || r.Provider != "github" || r.Repository != "xingtu/shop" ||
				v.Project != t.Project || v.Service != t.Service || v.Environment != t.Environment {
				panic("incorrect Railway binding")
			}
			return demoRailway{demoLaunch{v.Stage}}
		}
		if !strings.HasPrefix(e.Token, "host-fixture-") {
			panic("wrong host credential")
		}
		return demoLaunch{e.View.Stage}
	}
	return s
}
