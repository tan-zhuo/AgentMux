# AgentMux 项目组、岗位 Skill 与插件

## 从建组到交付

1. 在「消息」里新建一个群，加入已有员工。也可以打开「员工与主机 → 批量创建 → 预填 8 人 IT 团队」，核对工作区、CLI、人员和职责。预填不会创建员工，也不会启动 CLI。请根据主机资源调整人数。
2. 进入自建群的「项目组 → 岗位与 Skill」，按需关联一个项目。点「按职位匹配并预选 Skill」，核对每个人的岗位和勾选项，再保存。一个人可以在不同群任不同岗位。每群每人一个岗位，项目经理、技术经理各最多一人，其他岗位可多人。
3. 点岗位下的「来源与步骤」查看适用场景、工作步骤、约束和固定版本的 GitHub 原文。可以关掉预设，或把它复制成独立的 Skill 草稿。草稿需在技能库审核启用并给个人配置，不会改写内置预设。个人 Skill 和记忆可能在其他群继续生效，群专属要求应留在群内。
4. 打开「人力与进度」看跨群负荷及本群进度。一个人在同一单担任多个步骤只计一单。「已排期」包含在「待开工」里。本群的待验收和卡点单独展示。数量不能推算空闲工时，日历和主机实际并发还需单独核实。点员工查看本群进度。
5. 点「打开交付流程」。模板会优先使用已保存的岗位。多人同岗时请在画布逐步选人，没有配置的岗位可按唯一职务匹配。核对主机、目录、人员、依赖、交接、退回、权限和目标。按需修改或存为新模板。保存的流程使用具体员工名单，调岗后要重新核对。
6. 派单时可选择排队、先记待办或交给 PM 排期。自动回执仅说明系统已接单。PM 建议需要另行确认调用，PM 无权代替你批准开始时间。实际工作、交接和验收以群中各步骤的状态和证据为准。参见[工作群使用说明](work-rooms.zh-CN.md)。

## 技术经理分工与 PM 跟进

在项目群的「项目组 → 岗位与 Skill」指定一名技术经理和一名 PM。两名同职员工可以同时属于后端组。派单前，先判断谁能接，再核对派给他的工单及权限。

### 选人和核查

1. 在群内安排分工、工作流画布或「云端交付」中填写任务目标，打开「选人与 Skill 核查」。展开某阶段，查看成员岗位、具体 Skill、在手单数和本群卡点。候选优先匹配项目岗位，再考虑职位、可用 Skill、卡点及跨群负荷。部门节点只允许选择该部门内符合条件的成员。
2. 个人 Skill 在本机或 SSH 执行前逐条核对启用状态以及项目、CLI 的适用范围。缺失、越权、停用的引用不会当作可用技能。已启用的预设表示有对应操作清单，不能证明员工具备相应经验。缺口和岗位不匹配会提示人工复核，可以保留自定义分工。
3. 点「请技术经理分工」可另行批准一次只读 CLI 咨询。需要项目组已指定技术经理，且其本地或 SSH 工作区使用支持的 CLI。若编排器已关闭，启用需另行确认，可在自动化设置中关闭。咨询可能消耗额度。未指定经理时仍可手选。
4. 经理收到目标、阶段名、岗位、候选编号、公开岗位检查清单、Skill 状态及工作负荷统计。请自行检查目标和阶段名中的敏感内容。咨询不会附带员工的个人 Skill 名称和正文、记忆、知识库、其他工单正文或云凭据。经理按阶段推荐一位人选并说明理由，也可建议留空。越界、重复或不完整的建议会被拒绝。工作流允许一人承担多个阶段。
5. 对照每条理由点「选用」，可继续调整。建议只保留在当次分工面板中。确认实际派单后，群里才出现任务记录。选人时看到的是当时的负荷，可点刷新重新比较。成员、角色或生效 Skill 在核查后发生变化时，需重新核对，旧工单可撤回后重建。
6. 云端交付只向本人发送已确认的本群公开岗位预设。个人 Skill 不会随绑定的云账号转发。未绑定项目员工的独立云账号没有可沿用的个人资料或项目岗位。参见[云端交付说明](cloud-delivery.zh-CN.md)。

### PM 工作台

从「进度汇报 → PM 工作台」或「项目组 → 人力与进度」打开。搜索员工或本群任务，按卡点、负荷排序，筛选受阻、到时未开工、有在手任务或暂无任务的成员。点「跟进」打开对应的排期或任务详情。员工明确以 `TEAM_BLOCKED` 汇报的原因可在任务详情查看。

| 指标 | 怎么看 |
| --- | --- |
| 跨群在手 | 每人每单只算一次。包含执行、尚有本人步骤的等待、待办、队列、已排期及由其负责排期的请求。同一人兼任 PM 和执行人也只计一单。失败和待验收单另列。 |
| 本人已完成步骤 | 该成员在本群这张单上的完成数和总步骤数。数量不等于消耗工时。等待依赖、等待交接与执行失败分别显示。 |
| 受阻 | 包括本人失败、上游失败、排期异常、到时未开工、云端打回或 CI 无法通过等。到时未开工可能是前一单尚未结束。已完成的独立步骤不会因为另一位组员出错而算作本人失败。 |
| 查看范围 | 本群提供任务详情，跨群仅汇总负荷。只统计已派发的群工单，聊天、独立终端和其他系统的工作不计入。零单不能证明有空，也不能推断机器容量。 |

例如，阿岚和陈舟都有后端岗位预设。阿岚还有两单待办，另有一项库存测试受阻。可以让技术经理比较后选用陈舟负责新接口，再由 PM 搜索阿岚的受阻任务、打开报告确认缺少哪些联调数据。

在排期收件箱单独点「请 PM 建议排期」，PM 按员工编号获得其他工单的负荷、本群进度和卡点分类统计。当前请求从统计中扣除。建议会发回本群，开工时间由操作人批准。工作流中的项目经理和技术经理执行自己的步骤时也会收到按步骤归并的当次分工摘要。技术经理另有 Skill 可用性统计。摘要不会授予自动改派、改变权限或批准开工的能力。

## 岗位预设与出处

| 岗位 | 群内可选 Skill | GitHub 固定版本原文 |
| --- | --- | --- |
| 项目经理 | 迭代排期与资源平衡 | [sprint-plan](https://github.com/phuryn/pm-skills/blob/9af7bfd0bc47fdad43c2eaa7a43cd13918e7aaef/pm-execution/skills/sprint-plan/SKILL.md) |
| 技术经理 | 技术方案与架构决策记录 | [create-architectural-decision-record](https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/create-architectural-decision-record/SKILL.md)、[architecture-blueprint-generator](https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/architecture-blueprint-generator/SKILL.md) |
| 产品经理 | 需求澄清与业务验收 | [user-stories](https://github.com/phuryn/pm-skills/blob/9af7bfd0bc47fdad43c2eaa7a43cd13918e7aaef/pm-execution/skills/user-stories/SKILL.md)、[create-prd](https://github.com/phuryn/pm-skills/blob/9af7bfd0bc47fdad43c2eaa7a43cd13918e7aaef/pm-execution/skills/create-prd/SKILL.md) |
| 前端工程师 | 前端界面与交互验收 | [web-design-reviewer](https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/web-design-reviewer/SKILL.md) |
| 后端工程师 | 后端接口契约与兼容性 | [api-breaking-change-detector](https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/api-breaking-change-detector/SKILL.md) |
| 测试工程师 | 测试覆盖与缺陷回归 | [test-gap-audit](https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/test-gap-audit/SKILL.md)、[breakdown-test](https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/breakdown-test/SKILL.md) |
| 运维工程师 | 上线准备与回滚预案 | [devops-rollout-plan](https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/devops-rollout-plan/SKILL.md) |
| 安全工程师 | 最小权限与数据保护评审 | [agent-governance](https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/agent-governance/SKILL.md)、[gdpr-compliant](https://github.com/github/awesome-copilot/blob/72b50b3a8e3730d0d4f715cb8202740894414f74/skills/gdpr-compliant/SKILL.md) |

这些本地中文步骤取材于 [GitHub Awesome Copilot](https://github.com/github/awesome-copilot) 和 [Pawel Huryn 的 PM Skills](https://github.com/phuryn/pm-skills)。适配时保留各岗位的交付物、检查方法和证据要求，去掉特定编辑器、自动写入、联网及外部脚本依赖。接口契约检查从具体技术栈推广到通用字段与版本兼容性。安全岗位只做防御性设计和数据保护评审。完整 MIT 声明见 [GitHub](licenses/awesome-copilot.txt) 与 [PM Skills](licenses/pm-skills.txt)。

## 企业研发交付模板

| 步骤 | 负责人 | 主要产出 |
| --- | --- | --- |
| 1 | 产品经理 | 目标、边界、可验证的验收标准 |
| 2 | 项目经理 | 人力、依赖、里程碑和汇报节点 |
| 3 | 技术经理 | 架构决策、接口、兼容和回滚策略 |
| 4、5、6 | 后端、前端、测试 | 两端实现或只读方案、用例及可复查证据 |
| 7 | 技术经理 | 评审实现与用例，必要时退回相应步骤 |
| 8、9、10 | 测试、安全、运维 | 回归结果、防御性审查、上线前检查与回滚预案 |
| 11 | 产品经理 | 逐项业务验收 |
| 12 | 项目经理 | 汇总人力偏差、阻塞、风险和下次汇报 |

后六步有验收条件。技术评审、回归或安全检查可以按连线退回对应开发或用例步骤。模板默认最多 3 轮返工。存在自动返工时按依赖串行调度，画布分支不表示同时占用多台主机。默认所有模块只读，涉及实际文件修改时先核对权限。运维步骤仅做上线准备。未启用 Git 隔离时，跨主机只传文字，不会同步文件。启用后依现有规则传递符合条件的文本补丁。

绑定项目会限制接收提问和任务的工作区，但不会分离共用的文件系统、CLI 账号或登录者。使用同一目录的两个群可能看到彼此的文件。需要强隔离时请分开账号、工作区和服务实例。

## MCP 与 AI 插件

打开自建群的「项目组 → MCP 与 AI 插件」。岗位授权作用于当前群内该岗位的所有现任成员，调岗后以新名单为准。连接由 AgentMux 服务端发起，操作人显式选择员工和工具。不会给远端 CLI 安装插件或把密钥交给员工。它也不提供共享服务登录者之间的账号权限隔离。

| 连接 | 适用场景 | 使用条件 |
| --- | --- | --- |
| [GitHub MCP](https://github.com/github/github-mcp-server) | 查 Issue、PR、仓库资料 | 需要有对应资源权限的令牌。客户端请求只读模式，请同时限制令牌本身的权限 |
| [Context7](https://github.com/upstash/context7) | 查依赖库与 API 文档 | 可填 Bearer 密钥，服务商可能限制匿名访问 |
| [DeepWiki](https://docs.devin.ai/work-with-devin/deepwiki-mcp) | 理解公开仓库 | 可用数据与工具以服务返回为准 |
| [Microsoft Learn](https://learn.microsoft.com/training/support/mcp) | 检索微软开发和运维文档 | 仅在需要时发送查询 |
| 自定义 MCP | 其他兼容服务 | 公网 HTTPS Streamable HTTP，支持 JSON 和 SSE 响应、可选 Bearer 密钥 |
| [OpenAI](https://platform.openai.com/docs/api-reference/chat)、[Claude](https://platform.claude.com/docs/en/api/messages/create)、[Gemini](https://ai.google.dev/gemini-api/docs/openai)、[DeepSeek](https://api-docs.deepseek.com/) | 摘要、翻译、需求或交接评审 | 各自的 API 密钥和可用模型名，可能计费。不会替代 Ollama 向量索引 |

1. 选预设，填写独立的最小权限密钥，按需修改模型名，核对岗位。不要把密钥放到名称、URL 路径、参数或聊天里。远程使用时请通过可信的 HTTPS 访问 AgentMux。
2. 手动测试连接。MCP 发现远端工具。AI 探测请求模型列表，不发送正文，能列出模型不代表所填模型一定能运行。勾选具体工具再保存。新工具不会自动获准。自定义地址不接受用户信息、查询串、片段、私网、回环或重定向，不支持 stdio、本地进程、旧式独立 SSE 端点和交互式 OAuth。
3. 点「使用」，选员工和工具。可手动查看 MCP 参数说明并生成空白 JSON 示例，检查字段和值。AI 直接输入正文，翻译还需填写目标语言。确认前检查服务地址、员工、输入及潜在费用。远端工具的只读标注来自服务商，可能不准确。某些工具能修改外部系统，超时后请先核实结果，避免重复操作。
4. 本次只发送填写的参数或文本、所选服务凭据以及必要的协议和操作说明。不会自动附带群聊、知识库、员工记忆或工作区文件。服务商有自己的数据留存规则。结果先按外部文本预览，可复制或带入群草稿，检查后自行发送。群草稿合计上限 4000 字。
5. 连接可停用或删除。更换服务地址不能沿用旧密钥。项目标识不符时原连接不可用，请删除后重新配置。密钥随连接配置加密存储，在普通配置导出中排除，完整加密备份会包含它，密钥撤销需到服务商处理。删群会删除当前库里的连接，旧备份仍可能含有旧凭据。
6. 每群最多 24 个连接，每连接最多授权 64 个工具。操作记录保留最近 100 条保存、删除及执行结果元数据，不保存请求和响应正文。手动连接测试不入记录。受理前的权限拒绝、进程中断或记录写入异常可能没有记录。权限或配置冲突时刷新后重新核对。

## 复查分工和 PM 工作台

在 Linux 上准备 Go、Node.js、tmux、Playwright 与 Chromium。按项目说明安装依赖后，从仓库根目录运行以下测试。浏览器脚本会创建临时目录、独立服务和测试员工，用受控 CLI 模拟回复。无需实际平台账号。

```sh
(cd frontend && npm run build && node --test tests/staffing.test.mjs tests/workboard.test.mjs)
go test -tags headless -count=1 ./internal/app -run 'RoomStaffing|RoomWorkboard|RoomTech|TeamPM|TeamRetryFromTerminalEvent'
go build -tags headless -o /tmp/agentmux-staffing .
node frontend/tests/staffing.browser.cjs /tmp/agentmux-staffing
node frontend/tests/intake.browser.cjs /tmp/agentmux-staffing
```

第一组浏览器测试用两个群和九名员工，检查同岗位候选排序、取消咨询、逐项选用、跨群可见范围、阻塞跟进和待办跳转。第二组检查 PM 收件箱、建议、排期和撤回。真实模型的判断质量、远程工作区权限以及平台的实际执行能力仍需在授权环境验证。
