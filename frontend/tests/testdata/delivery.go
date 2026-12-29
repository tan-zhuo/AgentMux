// This file is used only in a disposable build via go build -overlay.
// The application, dispatch, SQLite persistence and browser RPC are real.
// Both network boundaries are replaced with offline fixtures.
package app

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"agentmux/internal/forge"
	"agentmux/internal/plugin"
)

type demoEnvironment struct{ plugin.Hosted }

func (demoEnvironment) Get(_ context.Context, id string) (plugin.HostedEnvironment, error) {
	return plugin.HostedEnvironment{ID: id, Status: "ready"}, nil
}

type demoRepo struct {
	forge.Client
	head, contents string
}

var baseDemo = strings.Repeat("1", 40)

func (d *demoRepo) Head(_ context.Context, branch string) (string, error) {
	if branch == "main" {
		return baseDemo, nil
	}
	return d.head, nil
}
func (d *demoRepo) Read(_ context.Context, sha, p string) (forge.File, error) {
	f := forge.File{Path: p, Exists: true, Content: "export const total = x => x.price * x.quantity"}
	if sha != baseDemo {
		f.Content = d.contents
	}
	return f, nil
}
func (d *demoRepo) Commit(_ context.Context, branch, sha, message string, files []forge.File, first bool) (string, error) {
	if len(files) != 1 || first != (d.head == "") || first && sha != baseDemo || !first && sha != d.head || !strings.HasPrefix(branch, "agentmux/") {
		return "", fmt.Errorf("demo: commit order")
	}
	d.head = fmt.Sprintf("%040x", len(files[0].Content)*0xabcdfe2d3)
	d.head = d.head[30:] + d.head[:30]
	d.contents = files[0].Content
	return d.head, nil
}
func (d *demoRepo) Check(_ context.Context, n int, branch, base string) (forge.Request, error) {
	link := "https://github.com/" + d.Repository + "/pull/42"
	if d.Provider == "gitlab" {
		link = "https://gitlab.com/" + d.Repository + "/-/merge_requests/42"
	}
	return forge.Request{Number: n, Open: true, Head: d.head, URL: link}, nil
}
func (d *demoRepo) Open(ctx context.Context, b, base, title, body string) (forge.Request, error) {
	return d.Check(ctx, 42, b, base)
}
func (d *demoRepo) Checks(_ context.Context, sha string) (string, error) {
	if sha != d.head {
		return "failed", nil
	}
	return "success", nil
}

func deliveryFixture(core *Core, desktop bool) *CloudService {
	s := newFixtureCloudService(core, desktop)
	s.hosted = func(string, string) hostedClient { return demoEnvironment{} }
	remote := &demoRepo{}
	s.forge = func(spec deliveryRepoSecret) deliveryForge {
		remote.Provider, remote.Repository = spec.Provider, spec.Repository
		return remote
	}
	s.turn = func(ctx context.Context, employee cloudBinding, model, branch, prompt string, record func(string) error) (string, error) {
		if err := record("session_fixture"); err != nil {
			return "", err
		}
		time.Sleep(180 * time.Millisecond)
		var in struct {
			Round                          int
			SHA, Feedback, DeveloperReport string
		}
		if json.Unmarshal([]byte(prompt[strings.LastIndex(prompt, "\n")+1:]), &in) != nil || strings.Contains(prompt, "demo-token") {
			return "", fmt.Errorf("demo: unexpected prompt")
		}
		if strings.Contains(prompt, "支付联调") != (remote.Provider == "github") {
			return "", fmt.Errorf("demo: onboarding consent mismatch")
		}
		report := deliveryReport{Evidence: "静态核对了金额和数量的边界条件，等待 CI 结果。"}
		if employee.Account.Name == "林舟" {
			content := "export const total = x => Math.round(x.price * 100) * x.quantity / 100"
			report.Report = "金额已改为按分计算，避免浮点误差。@方晴 麻烦帮我复核一下结算逻辑。"
			if in.Round > 1 {
				if in.Round == 2 && !strings.Contains(in.Feedback, "负数") {
					return "", fmt.Errorf("demo: lost defect")
				}
				report.Report = "@方晴 已补上数量校验。数量小于零时返回 0，正常订单仍按分计算。请再看一下。"
				content = "export const total = x => Math.round(x.price * 100) * Math.max(0,x.quantity) / 100"
			}
			if in.Round == 3 {
				if !strings.Contains(in.Feedback, "注释") {
					return "", fmt.Errorf("demo: lost operator feedback")
				}
				report.Report = "已补充金额单位和取整规则的注释。"
				content = "// Convert yuan to cents before multiplying.\n" + content
			}
			report.Files = []deliveryChange{{Path: "src/checkout.ts", Content: content}}
		} else {
			if in.DeveloperReport == "" || in.SHA != remote.head {
				return "", fmt.Errorf("demo: stale review")
			}
			report.SHA = in.SHA
			report.Decision, report.Report = "approve", "复核通过。数量为零或负数时结果都是 0，正常订单的金额计算也符合要求。"
			if in.Round == 1 {
				report.Decision, report.Report = "changes", "@林舟 数量是负数时会出现负金额。请在 src/checkout.ts 处理该边界，再发我复核。"
			}
		}
		answer, err := json.Marshal(report)
		return string(answer), err
	}
	return s
}
