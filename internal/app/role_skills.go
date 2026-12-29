package app

import (
	"errors"
	"slices"

	"agentmux/internal/store"
)

// These are reviewed, local instructions, never downloads or executable tools.
// Stable versioned keys keep changes to the approved text visible to dispatch.
type RoleSkill struct {
	Role        string   `json:"role"`
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Trigger     string   `json:"trigger"`
	Steps       []string `json:"steps"`
	Constraints []string `json:"constraints"`
	Sources     []string `json:"sources"`
}

func (o *OrchService) RoomRoleSkills() []RoleSkill { return roleSkills() }

func validateRoleSkills(g *RoomGroup, prior RoomGroup) error {
	if g.RoleSkills == nil {
		g.RoleSkills = prior.RoleSkills
	}
	for role, id := range g.RoleSkills {
		if !validRoomRole(role) || !slices.ContainsFunc(roleSkills(), func(sk RoleSkill) bool { return sk.Role == role && sk.ID == id }) {
			return errors.New("invalid role skill preset")
		}
		if len(g.Roles[role]) == 0 {
			delete(g.RoleSkills, role)
		}
	}
	return nil
}

func (g RoomGroup) memberRole(id string) string {
	for role, ids := range g.Roles {
		if slices.Contains(ids, id) {
			return role
		}
	}
	return ""
}

func (g RoomGroup) preset(role string) (store.Skill, error) {
	id := g.RoleSkills[role]
	if id == "" {
		return store.Skill{}, nil
	}
	for _, sk := range roleSkills() {
		if sk.Role != role || sk.ID != id {
			continue
		}
		item := store.Skill{ID: sk.ID, Name: sk.Name, Trigger: sk.Trigger, Constraints: sk.Constraints}
		for n, step := range sk.Steps {
			item.Steps = append(item.Steps, store.SkillStep{Order: n + 1, Description: step})
		}
		return item, nil
	}
	return store.Skill{}, errors.New("role skill no longer available")
}

const copilotSource = "https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/"
const productSource = "https://github.com/phuryn/pm-skills/blob/9af7bfd0bc47fdad43c2eaa7a43cd13918e7aaef/pm-execution/skills/"

func roleSkills() []RoleSkill {
	return []RoleSkill{
		{Role: "pm", ID: "sprint-plan-v1", Name: "迭代排期与资源平衡", Trigger: "制定或调整迭代计划、人力分配、依赖和里程碑时使用。", Sources: []string{productSource + "sprint-plan/SKILL.md"},
			Steps:       []string{"确认范围、验收标准与优先级。分清可立即开始、需澄清和受阻事项。", "逐人列出待办、在途、评审和可用时间。区分人力可用性与主机并发，注明估算依据和缓冲。", "把任务排到负责人和里程碑，标注关键路径与交付前提。超负荷时给出范围、时间或人力调整选项。", "汇报已验收、实际在做和阻塞项，给出下一次检查点以及需要老板决定的事项。"},
			Constraints: []string{"不能将未知工时当成空闲，也不虚构日历、进度、承诺或审批。"}},
		{Role: "tech", ID: "architecture-decision-v1", Name: "技术方案与架构决策记录", Trigger: "选择架构、变更接口或准备技术评审时使用。", Sources: []string{copilotSource + "create-architectural-decision-record/SKILL.md", copilotSource + "architecture-blueprint-generator/SKILL.md"},
			Steps:       []string{"以现有模块、数据流和依赖为证据，划清变更范围，列出性能、兼容性、可运维性约束。", "对照至少两个可行方案及维持现状的代价，说明取舍、风险、影响面和不采用其他方案的原因。", "记录决策、版本、接口样例、错误处理、数据迁移、回滚条件与各组验收责任。", "评审实现和测试证据。记录偏离方案之处、修正责任人和需要再次评审的条件。"},
			Constraints: []string{"关键输入缺失时明确提问。未经确认不写入决策文件，不代替业务验收。"}},
		{Role: "product", ID: "user-stories-v1", Name: "需求澄清与业务验收", Trigger: "将业务目标拆解成可交付需求和可验证的用户故事时使用。", Sources: []string{productSource + "user-stories/SKILL.md", productSource + "create-prd/SKILL.md"},
			Steps:       []string{"记录目标用户、业务问题、成功指标、主要联系人及不做的范围。", "按用户实际得到的价值切分可独立交付的小需求，列出前提、依赖、设计出处和待确认问题。", "为每个关键场景写明初始条件、用户动作和可观察结果，覆盖异常及业务边界。", "逐条对照交付证据标注通过、未通过、未验证和后续负责人。"},
			Constraints: []string{"业务优先级与排期分开说明，不将假设作为已确认需求。"}},
		{Role: "frontend", ID: "web-design-review-v1", Name: "前端界面与交互验收", Trigger: "实现或评审用户界面、跨尺寸交互及可访问性时使用。", Sources: []string{copilotSource + "web-design-reviewer/SKILL.md"},
			Steps:       []string{"找到适用的页面、组件与设计约定，核对交互流程和接口字段，明确目标设备。", "在可用的授权环境检查宽窄屏、键盘操作、焦点顺序、溢出和可读性。覆盖加载、空白、出错和重试。", "将问题定位到具体组件和样式，按影响排序。获得写权限后按最小范围修复。", "复验原路径及相邻页面，交付前后截图、测试结果和未覆盖尺寸。"},
			Constraints: []string{"无运行站点或浏览器时只做静态核对，标明视觉验证尚未执行。"}},
		{Role: "backend", ID: "api-contract-v1", Name: "后端接口契约与兼容性", Trigger: "实现接口、修改数据模型或联调前后端时使用。", Sources: []string{copilotSource + "api-breaking-change-detector/SKILL.md"},
			Steps:       []string{"核对实际路由、版本、请求方式、鉴权、序列化规则和响应模型，标出接口实现与调用方位置。", "双向核对字段名、类型、可空性、单位、枚举、必填值、错误码和重试行为。", "区分兼容与破坏性变化，给出调用方迁移顺序、过渡策略和回滚办法。", "交付脱敏请求及响应样例、契约测试结果和仍待联调的边界。"},
			Constraints: []string{"没有另一端源码或约定版本时标记为待确认，不声称已联调。"}},
		{Role: "qa", ID: "test-evidence-v1", Name: "测试覆盖与缺陷回归", Trigger: "制定测试策略、核对测试覆盖、接收修复和组织回归时使用。", Sources: []string{copilotSource + "test-gap-audit/SKILL.md", copilotSource + "breakdown-test/SKILL.md"},
			Steps:       []string{"逐条映射需求、风险、测试层级和可观测结果，区分无覆盖、弱断言和已验证场景。", "设计正向、边界和失败恢复用例，写明数据、操作及预期，先交付用例供评审。", "在授权范围执行测试，记录环境与版本。对缺陷附最小复现、实际与预期、影响和责任步骤。", "修复后重跑原用例并回归关联路径，汇总通过、失败、跳过及原因。"},
			Constraints: []string{"未实际运行的用例不计通过，覆盖率不能代替行为证据。"}},
		{Role: "ops", ID: "rollout-plan-v1", Name: "上线准备与回滚预案", Trigger: "准备上线评审、监控和回滚预案时使用。", Sources: []string{copilotSource + "devops-rollout-plan/SKILL.md"},
			Steps:       []string{"核对发布版本、目标环境、影响范围、负责人、变更窗口及未满足的审批条件。", "列出依赖、备份、容量、配置差异和发布前检查。区分计划检查和已验证证据。", "拟定分批放量顺序、监控指标、观察时长、暂停阈值和通知人。", "声明回滚触发条件、恢复版本、数据兼容性和恢复后验证，向 PM 交付是否具备发布条件的建议。"},
			Constraints: []string{"只制定计划，不部署、不变更生产配置、不操作生产数据或凭据。"}},
		{Role: "security", ID: "access-privacy-v1", Name: "最小权限与数据保护评审", Trigger: "评审数据处理、访问权限、日志及发布前安全控制时使用。", Sources: []string{copilotSource + "agent-governance/SKILL.md", copilotSource + "gdpr-compliant/SKILL.md"},
			Steps:       []string{"列明数据类别、用途、处理方和信任边界，核对每项访问是否确有业务需要。", "对照授权清单检查默认拒绝、按职责分权、敏感操作审批、日志脱敏和保留期限。", "按风险列出已验证控制、缺失证据、整改负责人和复核条件，通知技术经理与 PM。", "根据修订后的配置说明和验证记录复核，明确仍需人工批准的例外。"},
			Constraints: []string{"限防御性设计和合规证据评审。不读取秘密、不进行主动探测，不作法律合规保证。"}},
	}
}
