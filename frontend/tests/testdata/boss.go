// Included only by the browser test via a temporary go build -overlay.
package app

import (
	"agentmux/internal/cloudlogin"
	"context"
	"errors"
	"os"
	"strings"
	"time"
)

func bossFixture(c *Core, d bool) *CloudService {
	s := newBossFixtureService(c, d)
	if _, err := os.Stat("desktop.login"); err == nil {
		s.desktop = true
		s.inspect = func(_ context.Context, provider string) (cloudlogin.Status, error) {
			if provider == "claude" {
				return cloudlogin.Status{}, nil
			}
			return cloudlogin.Status{Installed: true, SignedIn: true, Identity: "private-browser-identity"}, nil
		}
	}
	s.bossTurn = func(ctx context.Context, b pluginBook, source, model, system, input string) (string, error) {
		if !(source == "codex" && model == "" && s.desktop || source == "direct" && model == "gpt-4.1-mini") || strings.Contains(input, "demo-test-key") || strings.Contains(input, "仅本地查看") || b.room.ID != "all" {
			return "", errors.New("unexpected authority or leaked data")
		}
		if strings.Contains(input, "等待取消") {
			if !strings.Contains(input, "小禾 · 我会先梳理") {
				return "", errors.New("missing quote")
			}
			select {
			case <-ctx.Done():
				return "", ctx.Err()
			case <-time.After(12 * time.Second):
				return "", errors.New("test cancel did not arrive")
			}
		}
		if strings.Contains(input, "故障验证") {
			return "", errors.New("模拟模型服务不可用")
		}
		if strings.Contains(input, "actingAs") {
			if !strings.Contains(input, "checklist") || !strings.Contains(input, "我要做一个商城") {
				return "", errors.New("missing role checklist")
			}
			return `{"reply":"我会先梳理商品、购物车和支付三个流程。第一版建议先跑通下单，再补库存不足和重复提交的回归用例。","hires":[]}`, nil
		}
		return `{"reply":"建议先做一个能选商品、下单和查看订单的最小版本。让小禾确认范围，明川设计接口，青柠负责页面，星野准备验收用例。第一版需要接入真实支付吗？","hires":[{"name":"小禾","role":"pm","duty":"确定需求范围、里程碑与验收标准"},{"name":"明川","role":"backend","duty":"负责商品、库存和订单接口"},{"name":"青柠","role":"frontend","duty":"实现商品列表、购物车和订单页"},{"name":"星野","role":"qa","duty":"设计下单与库存回归用例"}]}`, nil
	}
	return s
}
