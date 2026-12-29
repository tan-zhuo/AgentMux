import type { Lang } from './i18n'
import { itRole, rolePreset, type ITRole } from './itRoles.ts'
import type { Person } from './rooms'
import type { WorkflowTemplate } from './workflow'

type Localized = [string, string, string, string]
type Stage = {
  role: ITRole
  name: Localized
  instruction: Localized
  dependsOn: number[]
  gate?: boolean
  repairTo?: number[]
}

const name: Localized = ['企业研发交付', '企業研發交付', '企業向け開発プロセス', 'Enterprise software delivery']
const rules: Localized = [
  '交接时注明需求编号、版本、证据位置、未验证项与负责人。计划和实测结果分开写。只读时仅检查和提出方案，无法验证就报告阻塞。评审缺少证据不得通过。只做上线准备，禁止部署、推送、改动生产环境或读取密钥。',
  '交接時註明需求編號、版本、證據位置、未驗證項目與負責人。計畫和實測結果分開寫。唯讀時僅檢查和提出方案，無法驗證就回報阻礙。審查缺少證據不得通過。只做上線準備，禁止部署、推送、變更正式環境或讀取金鑰。',
  '引き継ぎに要件 ID、バージョン、根拠の所在、未検証項目、担当者を記載。計画と実測を区別する。読み取り専用では確認と提案に限り、検証不能なら阻害要因を報告。根拠がなければ承認しない。リリースは準備のみ。デプロイ、プッシュ、本番変更、秘密情報の取得は禁止。',
  'Hand off requirement IDs, version, evidence locations, unverified items and owners. Separate plans from observations. In read-only mode inspect and propose only. Report blockers when verification is impossible. Never approve without evidence. Prepare for release only. Do not deploy, push, modify production or read secrets.',
]

// Numbers identify direct reports, not just ordering. For example QA needs
// the actual test cases as well as the technical lead’s review of those cases.
const stages: Stage[] = [
  {
    role: 'product', dependsOn: [],
    name: ['需求澄清', '需求釐清', '要件整理と受け入れ基準', 'Scope and acceptance criteria'],
    instruction: [
      '从用户场景明确范围、非目标和异常路径。为验收标准编号，逐条给出输入与可观察结果。将关键歧义列成待确认问题，未澄清时暂停。',
      '從使用者情境釐清範圍、不包含的功能和例外路徑。為驗收標準編號，逐條列出輸入與可觀察結果。關鍵疑問未釐清時暫停。',
      '利用場面から対象範囲、対象外、例外経路を整理する。受け入れ基準に採番し、入力と観測できる結果を示す。重要な不明点を質問にまとめ、回答を待つ。',
      'Define user scenarios, scope, exclusions and failure paths. Number each acceptance criterion with inputs and observable outcomes. List material ambiguities as questions and pause until resolved.',
    ],
  },
  {
    role: 'pm', dependsOn: [1],
    name: ['人力与排期', '人力與排程', '要員計画とマイルストーン', 'Staffing and milestones'],
    instruction: [
      '按需求安排岗位分工、工作量区间、依赖、关键路径和里程碑。标注人力缺口、进度汇报节奏及延期升级条件。列出需确认的人员档期，勿承诺未经核实的日期。',
      '按需求安排職務分工、工作量區間、相依關係、關鍵路徑和里程碑。標示人力缺口、進度回報頻率及延誤通報條件。列出待確認的可用人力，勿承諾未核實的日期。',
      '役割分担、工数幅、依存関係、クリティカルパス、節目を整理する。人員の不足、進捗報告の頻度、遅延時の相談条件を明示。稼働状況は確認事項とし、未確認の日程を確約しない。',
      'Propose roles, effort ranges, dependencies, critical path and milestones. Identify staffing gaps, progress check-ins and when to escalate delays. Flag unconfirmed availability without promising dates.',
    ],
  },
  {
    role: 'tech', dependsOn: [1, 2],
    name: ['技术方案', '技術方案', '技術設計と API 仕様', 'Architecture and API contract'],
    instruction: [
      '对照需求和排期拆解模块边界、数据模型及兼容策略。给出带版本的接口示例、错误码、权限、幂等与回滚约束，明确前后端各自负责的改动和联调条件。',
      '對照需求和排程拆解模組邊界、資料模型及相容策略。提出有版本的介面範例、錯誤碼、權限、冪等與回復限制，明確前後端改動和整合測試條件。',
      '要件と計画を踏まえ、モジュール境界、データモデル、互換性方針を定義。バージョン付き API 例、エラー、権限、冪等性、切り戻し条件を示し、クライアントとサーバーの分担と結合条件を明記する。',
      'Map scope and milestones to module boundaries, data model and compatibility. Specify versioned API examples, errors, authorization, idempotency and rollback constraints. Give each developer boundaries and integration prerequisites.',
    ],
  },
  {
    role: 'backend', dependsOn: [3],
    name: ['后端实现与自测', '後端實作與自測', 'バックエンド実装と確認', 'Backend and unit checks'],
    instruction: [
      '核对接口、事务、权限检查和重试逻辑。有写入授权才实现或修复。交接请求与响应样例、受影响文件和自测证据。收到缺陷先复现，再记录修复与复测办法。',
      '核對介面、交易、權限檢查和重試邏輯。有寫入授權才實作或修正。交接請求與回應範例、異動檔案和自測證據。收到缺陷先重現，再記錄修正與複測方式。',
      'API、トランザクション、権限確認、再試行を点検。書き込み許可時のみ実装や修正を行い、入出力例、対象ファイル、テスト結果を渡す。不具合は再現から始め、修正と再検証手順を記す。',
      'Check API behavior, transactions, authorization and retries. Implement or fix only with write permission. Hand off sample requests and responses, affected files and unit test evidence. Reproduce returned defects before documenting fixes and retest steps.',
    ],
  },
  {
    role: 'frontend', dependsOn: [3],
    name: ['前端实现与自测', '前端實作與自測', 'フロントエンド実装と確認', 'Frontend and interaction checks'],
    instruction: [
      '依契约核对字段、交互、加载、空态、错误恢复和可访问性。有写入授权才实现或修复。给出联调路径和自测证据，区分模拟与真实接口。退回时先复现再修复并说明复测路径。',
      '依規格核對欄位、互動、載入、空白狀態、錯誤復原及無障礙。有寫入授權才實作或修正。提出整合路徑和自測證據，區分模擬與真實介面。退回時先重現再修正並說明複測路徑。',
      '仕様に沿って項目、操作、読み込み、空状態、エラー復帰、アクセシビリティを確認。書き込み許可時のみ実装や修正を行う。モックと実 API を区別し、結合手順と確認結果を渡す。差し戻しは再現後に修正し再検証手順を示す。',
      'Check field mapping, interactions, loading, empty states, error recovery and accessibility. Implement or fix only with write permission. Give integration steps and checks, distinguishing mocks from live APIs. Reproduce defects first and provide retest instructions.',
    ],
  },
  {
    role: 'qa', dependsOn: [1, 3],
    name: ['测试用例设计', '測試案例設計', 'テストケース設計', 'Test case design'],
    instruction: [
      '将验收项和接口约定映射到编号用例。列出环境、前提、数据、操作、预期及优先级，覆盖主流程、边界、异常、权限差异和兼容性。交给技术经理评审。',
      '將驗收項目和介面規格對應到編號案例。列出環境、前提、資料、操作、預期及優先級，涵蓋主流程、邊界、例外、權限差異和相容性。交由技術主管審查。',
      '受け入れ条件と API 仕様を番号付きテストに対応させる。環境、前提、データ、操作、期待値、優先度を記載し、正常系、境界、例外、権限差、互換性を網羅して技術責任者に渡す。',
      'Map acceptance criteria and API specifications to numbered cases. Include environment, prerequisites, data, steps, expectations and priority for normal, boundary, failure, permission and compatibility scenarios. Request technical review.',
    ],
  },
  {
    role: 'tech', dependsOn: [3, 4, 5, 6], gate: true, repairTo: [4, 5, 6],
    name: ['技术评审', '技術審查', 'コードとテストのレビュー', 'Code and test review'],
    instruction: [
      '对照方案逐项审查两端实现、接口一致性、数据兼容、异常处理及用例覆盖。引用文件位置、差异和缺失用例。按责任退回开发或测试，无法查看实际改动时不放行。',
      '對照方案逐項審查兩端實作、介面一致性、資料相容、例外處理及案例涵蓋率。引用檔案位置、差異和缺漏案例。按責任退回開發或測試，無法查看實際改動時不放行。',
      '設計と両側の実装、API 整合性、データ互換性、異常処理、テスト網羅性を照合。ファイル位置、差分、不足ケースを示して担当者に差し戻す。実際の変更を確認できない場合は承認しない。',
      'Inspect both implementations against the design, checking API consistency, compatibility, error handling and test coverage. Cite file locations, diffs and missing cases. Return issues to the responsible developer or QA. Reject unseen changes.',
    ],
  },
  {
    role: 'qa', dependsOn: [4, 5, 6, 7], gate: true, repairTo: [4, 5],
    name: ['联调与回归', '整合與回歸', '結合・回帰テスト', 'Integration and regression'],
    instruction: [
      '在授权的测试环境执行评审通过的用例，逐项记录版本、命令、预期、实际及证据。缺陷附复现步骤和严重程度，退回对应开发。修复后回归原缺陷和关联场景。漏测或失败不通过。',
      '在授權的測試環境執行審查通過的案例，逐項記錄版本、指令、預期、實際及證據。缺陷附重現步驟和嚴重程度，退回對應開發。修正後回歸原缺陷和相關情境。漏測或失敗不通過。',
      '許可済みのテスト環境で承認済みケースを実行。版、コマンド、期待値、実測、根拠を記録し、不具合の再現手順と重大度を担当開発者に返す。修正後は元の不具合と周辺を再検証。未実行や失敗があれば承認しない。',
      'Run reviewed cases in an authorized test environment. Record version, command, expected and observed results with evidence per case. Return defects with severity and reproduction steps to the responsible developer. Retest fixes and related paths. Reject skipped or failing cases.',
    ],
  },
  {
    role: 'security', dependsOn: [3, 4, 5, 7], gate: true, repairTo: [4, 5],
    name: ['独立安全审查', '獨立安全審查', '独立したセキュリティ審査', 'Independent security review'],
    instruction: [
      '依据方案、两端交付和评审证据，独立核对权限边界、敏感数据最小化、日志脱敏和依赖合规。只做防御性审查，报告分级、修复责任与复验标准，未解决的阻断项不得放行。',
      '依據方案、兩端交付和審查證據，獨立核對權限邊界、敏感資料最小化、日誌遮罩及相依套件合規。僅做防禦性審查，回報分級、修正責任與複驗標準，未解決的阻斷項不得放行。',
      '設計、両実装、レビュー記録に基づき権限境界、機微情報の最小化、ログのマスキング、依存関係の適合性を独立に確認。防御目的の確認に限定し、重要度、修正担当、再確認条件を記載。重大な未解決項目は承認しない。',
      'Independently review authorization boundaries, data minimization, log redaction and dependency compliance using design and delivery evidence. Limit this to defensive review. Record severity, owners and verification criteria. Reject unresolved blockers.',
    ],
  },
  {
    role: 'ops', dependsOn: [3, 4, 5, 7], gate: true,
    name: ['上线准备', '上線準備', 'リリース準備と切り戻し計画', 'Release readiness and rollback plan'],
    instruction: [
      '只检查上线准备。核对版本、配置差异、迁移与备份计划、监控告警、灰度指标、回滚阈值及负责人，列出缺项。不得部署、切流、迁移或实际执行回滚。',
      '僅檢查上線準備。核對版本、設定差異、移轉與備份計畫、監控告警、分批發布指標、回復門檻及負責人，列出缺項。不得部署、切換流量、移轉或實際執行回復。',
      'リリース準備のみ。版、設定差分、移行とバックアップ計画、監視通知、段階展開の指標、切り戻し条件と担当者を確認して不足を列挙。デプロイ、トラフィック切替、移行、切り戻しの実行は禁止。',
      'Check readiness only. Verify versions, configuration differences, migration and backup plans, alerts, rollout metrics, rollback thresholds and owners. List gaps. Do not deploy, switch traffic, migrate or execute rollback.',
    ],
  },
  {
    role: 'product', dependsOn: [1, 8, 9, 10], gate: true,
    name: ['产品业务验收', '產品業務驗收', 'プロダクト受け入れ判定', 'Product acceptance'],
    instruction: [
      '按原验收编号逐一核对联调、回归、安全和上线准备证据。标注已满足项、用户影响和遗留风险。尚有缺口或关键证据缺失时不通过，不代替用户批准上线。',
      '依原驗收編號逐一核對整合、回歸、安全和上線準備證據。標示已滿足項目、使用者影響和遺留風險。仍有缺口或關鍵證據缺失時不通過，不代替使用者批准上線。',
      '受け入れ基準ごとに結合、回帰、安全性、リリース準備の根拠を照合。達成項目、利用者への影響、残存リスクを明示。不足があれば承認しない。利用者に代わってリリースを承認しない。',
      'Check integration, regression, security and release-readiness evidence against each original criterion. Record coverage, user impact and residual risk. Reject gaps or missing evidence. Do not approve a release on the user’s behalf.',
    ],
  },
  {
    role: 'pm', dependsOn: [2, 7, 8, 9, 10, 11], gate: true,
    name: ['交付收口', '交付結案', '進捗レビューと引き渡し', 'Progress review and handover'],
    instruction: [
      '对照计划与各项评审汇总实际进度、偏差、人力调整建议和验收证据。列明剩余风险、责任人、下次汇报时间及须人工决策事项。只有证据齐全才建议交付，不执行上线。',
      '對照計畫與各項審查彙整實際進度、差異、人力調整建議與驗收證據。列出剩餘風險、負責人、下次回報時間和須人工決策事項。證據齊全才建議交付，不執行上線。',
      '計画と各レビューを照合し、進捗、差異、要員調整案、受け入れの根拠をまとめる。残存リスク、担当者、次回報告、要判断事項を示す。根拠が揃った場合のみ引き渡しを提案し、リリースは行わない。',
      'Compare progress against milestones and summarize deviations, staffing adjustments and review evidence. Identify residual risks, owners, next check-in and decisions for a human. Recommend handover only with complete evidence. Do not release.',
    ],
  },
]

// Keep both groups of siblings on one row each, with technical review
// between them. Owners can drag these initial positions or run auto-layout.
const lanes = [
  [0, 0], [1, 0], [2, 0],
  [2, 1], [1, 1], [0, 1],
  [1, 2],
  [0, 3], [1, 3], [2, 3],
  [0, 4], [1, 4],
]

export const enterpriseRoles = stages.map(s => s.role)

export function enterpriseTemplate(lang: Lang, people: Person[], bindings: Partial<Record<ITRole, string>> = {}): WorkflowTemplate {
  const locale = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  const roster = people.filter(person => !person.agent?.archived)
  const assigned = new Set(Object.values(bindings))
  function owner(role: ITRole) {
    // An empty selection or a stale project binding requires manual review.
    // Never silently replace it with a similarly titled person.
    if (Object.hasOwn(bindings, role)) return roster.find(p => p.id === bindings[role])?.id ?? ''
    const matches = roster.filter(p => itRole(p.profile?.title ?? '') === role)
    return matches.length === 1 && !assigned.has(matches[0].id) ? matches[0].id : ''
  }
  return {
    id: 'enterprise', name: name[locale], rules: rules[locale], maxRepairs: 3,
    steps: stages.map((stage, index) => ({
      position: { x: lanes[index][0] * 352, y: lanes[index][1] * 248 },
      name: stage.name[locale], instruction: stage.instruction[locale], role: rolePreset(stage.role, lang).title,
      agentId: owner(stage.role), dependsOn: [...stage.dependsOn], gate: !!stage.gate, readOnly: true,
      ...(stage.repairTo && { repairTo: [...stage.repairTo] }),
    })),
  }
}
