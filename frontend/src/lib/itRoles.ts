import type { Lang } from './i18n'
import { resizeBatch, type StaffBatch } from './staff.ts'

export type ITRole = 'pm' | 'tech' | 'frontend' | 'backend' | 'qa' | 'ops' | 'security' | 'product'
export const itRoles: ITRole[] = ['pm', 'product', 'tech', 'frontend', 'backend', 'qa', 'security', 'ops']

type Localized = [string, string, string, string]
const language = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }

const roles: Record<ITRole, { title: Localized; duty: Localized; aliases: string[] }> = {
  pm: {
    title: ['项目经理', '專案經理', 'プロジェクトマネージャー', 'Project manager'],
    duty: [
      '核对目标、执行人和依赖，向团队提出里程碑和排期建议。跟进进度与阻塞，汇报风险、待决事项和下一次检查时间。未经确认不承诺交期。',
      '核對目標、執行人和相依工作，向團隊提出里程碑和排程建議。追蹤進度與阻礙，回報風險、待決事項和下次檢查時間。未經確認不承諾交期。',
      '目標と担当、依存関係を確認し、節目と日程を提案する。進捗と障害を追い、リスク、要判断事項、次の確認日時を報告する。承認前に納期を確約しない。',
      'Check goals, owners and dependencies. Propose milestones and timing, then report progress, blockers, risks, open decisions and the next check-in. Do not promise dates without approval.',
    ],
    aliases: ['项目经理 (PM)', '项目经理(PM)', '專案經理 (PM)', '專案經理(PM)', '項目經理', '项目管理', '專案管理', '项目负责人', '專案負責人', 'プロジェクトマネージャ', 'Project manager (PM)'],
  },
  product: {
    title: ['产品经理', '產品經理', 'プロダクトマネージャー', 'Product manager'],
    duty: [
      '梳理用户路径、需求边界和优先级，将验收标准与边界示例交给研发和测试。核对验收结果，记录后续需求。',
      '梳理使用者流程、需求範圍和優先順序，將驗收標準與邊界範例交給研發和測試。核對驗收結果，記錄後續需求。',
      '利用手順、対象範囲、優先順位を整理し、受け入れ条件と境界例を開発・テスト担当に渡す。結果を確認し、追加要件を記録する。',
      'Define user journeys, scope and priorities. Give engineering and QA acceptance criteria with edge cases, review the evidence and record follow-up needs.',
    ],
    aliases: ['产品', '產品', '产品经理 (PM)', '产品经理(PM)', '產品經理 (PM)', '產品經理(PM)', 'プロダクトマネージャ', 'プロダクト責任者', 'Product manager (PM)', 'PdM'],
  },
  tech: {
    title: ['技术经理', '技術經理', '技術マネージャー', 'Technical manager'],
    duty: [
      '审查架构与技术风险，明确模块边界、接口契约和兼容方案。向前后端分派技术事项，复核联调证据并向项目经理报告阻塞。',
      '審查架構與技術風險，明確模組邊界、介面契約和相容方案。向前後端分派技術事項，複核整合證據並向專案經理回報阻礙。',
      '構成と技術リスクを審査し、モジュールの境界、API 契約、互換性を明確にする。フロントとバックの作業を分け、結合結果を確認して PM に課題を報告する。',
      'Review architecture and risks. Define module boundaries, API contracts and compatibility requirements. Coordinate frontend and backend work, check integration evidence and flag blockers to the PM.',
    ],
    aliases: ['技术负责人', '技術負責人', '技术主管', '技術主管', 'テックリード', 'Tech manager', 'Tech lead', 'Technical lead', 'Engineering manager'],
  },
  frontend: {
    title: ['前端工程师', '前端工程師', 'フロントエンドエンジニア', 'Frontend engineer'],
    duty: [
      '按接口契约实现交互、加载、空态和错误处理。与后端核对字段与异常响应，将联调步骤、自测结果和待测场景交给测试。',
      '依介面契約實作互動、載入、空白狀態和錯誤處理。與後端核對欄位與例外回應，將整合步驟、自測結果和待測情境交給測試。',
      'API 契約に沿って操作、読込中、空状態、エラー表示を実装する。バックエンドと項目・異常応答を確認し、結合手順、自己テスト結果、未確認事項を QA に渡す。',
      'Implement interactions, loading, empty and error states against the API contract. Confirm fields and failure responses with backend, then give QA integration steps, test results and outstanding cases.',
    ],
    aliases: ['前端', '前端开发', '前端開發', '前端开发工程师', '前端開發工程師', 'フロントエンド', 'Front-end engineer', 'Frontend developer', 'Front-end developer'],
  },
  backend: {
    title: ['后端工程师', '後端工程師', 'バックエンドエンジニア', 'Backend engineer'],
    duty: [
      '实现接口、数据校验和权限检查，补充单元测试。向前端交付字段说明、请求响应样例和错误码，向测试说明数据准备与回归范围。',
      '實作介面、資料驗證和權限檢查，補充單元測試。向前端交付欄位說明、請求回應範例和錯誤碼，向測試說明資料準備與回歸範圍。',
      'API、入力検証、権限確認を実装し、単体テストを補う。画面担当に項目定義、要求・応答例、エラーコードを渡し、QA にデータ準備と回帰範囲を伝える。',
      'Implement APIs, validation and access checks with unit tests. Give frontend field definitions, sample requests, responses and error codes. Brief QA on test data and regression scope.',
    ],
    aliases: ['后端', '後端', '后端开发', '後端開發', '后端开发工程师', '後端開發工程師', 'バックエンド', 'Back-end engineer', 'Backend developer', 'Back-end developer'],
  },
  qa: {
    title: ['测试工程师', '測試工程師', 'テストエンジニア', 'QA engineer'],
    duty: [
      '依据验收标准编写用例并提交评审。执行测试，附复现步骤、预期与实际结果交给对应开发者。修复后回归，报告通过项、失败项和未验证范围。',
      '依驗收標準撰寫案例並提交評審。執行測試，附重現步驟、預期與實際結果交給對應開發者。修正後回歸，回報通過項、失敗項和未驗證範圍。',
      '受け入れ条件に沿ってテストケースを作成し、レビューを依頼する。実行後、再現手順と期待値、実際の結果を開発担当へ渡す。修正後に回帰テストを行い、合否と未検証範囲を報告する。',
      'Write acceptance tests for peer review. Run them and send defects to the responsible developer with reproduction steps and expected and actual results. Retest fixes and report passes, failures and gaps.',
    ],
    aliases: ['测试', '測試', '质量保障工程师', '品質保證工程師', 'テスト担当', 'QAエンジニア', 'Test engineer', 'Quality assurance engineer', 'Tester'],
  },
  security: {
    title: ['安全工程师', '安全工程師', 'セキュリティエンジニア', 'Security engineer'],
    duty: [
      '仅做防御性审查。核对权限边界、最小权限、敏感数据处理和依赖配置，将风险等级、修复建议与复核清单交给技术经理。报告中不得包含密钥或敏感原文。',
      '僅做防禦性審查。核對權限邊界、最小權限、敏感資料處理和相依設定，將風險等級、修正建議與複核清單交給技術經理。報告不得包含金鑰或敏感原文。',
      '防御目的のレビューに限定する。アクセス境界、最小権限、機密データの扱い、依存設定を確認し、リスク評価と修正案、再確認項目を技術責任者に渡す。鍵や機密情報は記載しない。',
      'Limit work to defensive review of access boundaries, least privilege, sensitive data handling and dependency settings. Send risk ratings, mitigations and verification checks to the technical manager. Omit credentials and sensitive content.',
    ],
    aliases: ['安全', '信息安全工程师', '資訊安全工程師', '安全审查', '安全審查', 'セキュリティ担当', 'Information security engineer'],
  },
  ops: {
    title: ['运维工程师', '維運工程師', '運用エンジニア', 'Operations engineer'],
    duty: [
      '仅编写发布、回滚和监控计划。列出上线前检查、监控指标、告警阈值、回滚条件与验证步骤，交给项目经理审批。不发布、不部署、不操作生产环境。',
      '僅撰寫發佈、回復和監控計畫。列出上線前檢查、監控指標、警示門檻、回復條件與驗證步驟，交給專案經理審批。不發佈、不部署、不操作正式環境。',
      'リリース、切り戻し、監視の計画作成のみ行う。事前確認、監視指標、通知基準、切り戻し条件、検証手順を PM に提出する。リリース、デプロイ、本番環境の操作は禁止。',
      'Prepare release, rollback and monitoring plans only. Give the PM preflight checks, metrics, alert thresholds, rollback criteria and verification steps. Do not publish, deploy or operate on production systems.',
    ],
    aliases: ['运维', '維運', '運維', '運維工程師', '運用担当', 'DevOps', 'DevOps engineer', 'Operations', 'Ops engineer', 'SRE', 'Site reliability engineer'],
  },
}

export function rolePreset(role: ITRole, lang: Lang) {
  const { title, duty } = roles[role]
  return { title: title[language[lang]], duty: duty[language[lang]] }
}

// Never infer a role by substring, nickname, department or duties. A custom
// title may intentionally combine responsibilities and requires manual choice.
const normalize = (title: string) => title.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
const exactTitles = new Map<string, ITRole>()
for (const key of itRoles) {
  for (const title of [key, ...roles[key].title, ...roles[key].aliases]) exactTitles.set(normalize(title), key)
}

export function itRole(title: string): ITRole | undefined {
  return exactTitles.get(normalize(title))
}

// Reuse nickname checks and hidden rows from the regular bulk editor. Keep
// local CLI/department choices and leave the original draft untouched.
export function itRoster(batch: StaffBatch, lang: Lang, existing: string[], names: string[]): StaffBatch {
  const result = resizeBatch(batch, itRoles.length, existing, names)
  for (const [i, key] of itRoles.entries()) {
    result.rows[i] = { ...result.rows[i], ...rolePreset(key, lang), role: key }
  }
  return result
}
