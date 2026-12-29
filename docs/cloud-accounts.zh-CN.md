# AgentMux 云账号与环境

在「消息 → 全员工作群 → 云账号」选择全员群或具体项目群。自建群也可以从「项目组 → 云账号」直接进入。首次接入无需先创建主机、员工或工作区。每群可以保存 32 条关联。关联可以指定一位现有员工，暂不指定也行。

## 选哪条接入路径

| 路径 | 在 AgentMux 可做的事 | 首次使用的前提 |
| --- | --- | --- |
| ChatGPT 个人账号 | 本机登录和验证身份。对于带有 `codex cloud exec` 的 CLI，可核对已有环境并单独确认一次工具链检查，刷新任务状态 | 在官方 Codex 页面完成仓库授权和环境设置，填写环境 ID |
| Claude 个人账号 | 通过本机 Claude Code 登录、校验身份和关联，并跳转官方管理页面 | 使用官方 Claude Code CLI 和 Claude 网页端权限。个人环境 ID 只作备注 |
| OpenAI 开发者 API | 查询和关联已有托管环境，获准后可创建带依赖配置的预热环境，刷新状态 | OpenAI 开发者项目及对应权限，预热需要额外的 Beta 访问权 |
| Anthropic 开发者 API | 查询、关联或创建 Managed Agents 云环境配置，可指定依赖、刷新配置状态 | 开发者组织及 Managed Agents 权限，配置对组织可见 |

个人订阅和开发者 API 分开授权、分开计费。AgentMux 不会用个人订阅凭证调用开发者 API。没有开通相关服务时，需要由账号所有者或组织管理员先在官方平台开通。AgentMux 不替用户开通付费套餐。

## 用自己的 ChatGPT 或 Claude 账号

1. 打开本机桌面版，在「个人订阅」里选择平台，点击「检测登录」。如未登录，点击「用浏览器登录」，在官方页面完成授权。浏览器未打开时，可在本机终端运行 `codex login` 或 `claude auth login`，然后回来重新检测。Windows 需要可直接执行的程序，仅有 .cmd 启动文件时可能无法检测。
2. 核对脱敏账号，设置容易区分的记录名。已登录的个人账号由本机官方 CLI 管理。每个平台使用当前 CLI 身份，保存多条记录不代表同时登录多个账号。切号后刷新，原记录会显示身份变化。需要再次使用该记录时，切回原账号并刷新。
3. 需要核对 Codex 环境时，先去 [Codex 环境设置](https://chatgpt.com/codex/settings/environments) 授权仓库、选择设置脚本和网络策略。已有的环境 ID 可以直接关联。检测到旧版实验性 cloud 命令时，AgentMux 用按环境过滤的列表命令校验可访问性，丢弃任务正文。填写分支，空白默认 main。请核对官方环境的真实仓库，表单的仓库名仅供本地识别。
4. 关联本身不会派单。只有你确认后才提交一项消耗个人额度的检查任务。任务要求读取依赖清单、检查工具链并报告缺项，禁止改文件、执行项目脚本、安装软件、推送及创建 PR。该限制通过任务指令表达，实际权限仍由官方环境控制，平台自己的环境启动脚本也可能运行。刷新查看任务状态，在官方链接核对报告。任务就绪不表示依赖全部可用。
5. 无对应 CLI 命令时，仍可关联账号并使用官方管理页面。即使 CLI 提供其他云预览开关，目前也不会自动尝试。Claude 个人账号请到 [Claude Code 网页版](https://claude.ai/code) 选择仓库与环境。手机、远程网页以及连接到独立服务的桌面窗口只显示已有个人关联，不会启动服务主机上的个人 CLI。

## 在开发者平台初始化环境

1. 选择「开发者 API」。使用专用项目密钥，通过可信的本机桌面或 HTTPS 连接操作。可查询平台返回的第一页已有云环境，或直接填写环境 ID。关联前会向指定服务请求该环境详情。
2. 选择新建时填写环境名，按需展开依赖，每行一个包名，每类最多 32 个。可用 `pytest==8.2.1`、`typescript@5.8.3`、`jq` 等格式，不接收安装脚本、下载地址或额外命令行选项。检查包来源和版本后再确认。安装依赖可能执行第三方包自带的代码。
3. OpenAI 创建请求指定关闭普通网络访问与桌面，名称保留在本地。Anthropic 请求受限网络，不加额外主机或 MCP 服务，配置依赖时才允许包管理器。平台校验权限、包支持和版本。Anthropic 返回「已配置」仅说明保存了配置，实际运行及安装仍需在后续会话中验证。
4. 提交前记录一次性操作，网络超时、重启或结果异常后不会自动重发。状态未知时，先在厂商页面确认是否创建成功。找到环境可按 ID 重新关联，再清理旧记录。解除关联不删除远端资源，不会自动停止计费。请在厂商侧停止资源或撤销密钥。

## 数据与交付边界

- 个人登录密码、浏览器 Cookie 和 CLI 令牌不进入 AgentMux。应用保存账号指纹、脱敏标识、关联元数据和最后一次检查状态。开发者密钥随对应连接加密持久化，普通设置导出不包含它，完整加密备份会包含。不同群的记录分别保存，同一服务的登录者仍共享服务权限。
- 群内关联记录不会切换员工现有的本机或 SSH 执行方式。GitHub 仓库和分支备注不会为第三方授予仓库权限。在群聊中另行设置仓库、选择云员工并确认后，可通过[云端交付](cloud-delivery.zh-CN.md)提交 GitHub PR 或 GitLab MR、评审、返工和验收。合并和部署仍由负责人控制。
- 使用厂商提供的算力可以减少自建执行主机。持续协调、定时调度和跨设备同步仍需运行 AgentMux 服务。应合计比较订阅额度、环境运行时和 CI 成本。

## 接口依据与复查

- [Codex CLI cloud 命令与环境解析](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/cloud-tasks/src/lib.rs) 和 [新版 CLI 的云预览入口](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/exec/src/remote.rs)
- [OpenAI Agents 环境与预热权限](https://github.com/openai/openai-python/blob/0804861b046b819b56c0ad619a0db4ca06c7a235/src/openai/resources/beta/agents/environments/environments.py)
- [Anthropic Managed Agents 环境](https://github.com/anthropics/anthropic-sdk-python/blob/d95e7cfb36b3e0096bb969283ec6e069e849c8b1/src/anthropic/resources/beta/environments/environments.py) 与 [Claude Code 使用说明](https://code.claude.com/docs/en/claude-code-on-the-web)

运行 `go test -tags headless ./...` 检查后端。按工作群说明构建本地测试程序，再运行 `node frontend/tests/cloud-accounts.browser.cjs "$work/agentmux"`。测试使用临时数据库、模拟 CLI、模拟厂商接口及浏览器 RPC 响应，不验证真实账号权限或计费。
