import type { Lang } from './i18n'
import type { Person } from './rooms'
import type { Assignment, HandoffRule, ReturnRule, WorkflowSpec } from './team'
import { enterpriseTemplate } from './itDelivery.ts'
import type { ITRole } from './itRoles'

export interface WorkflowStep extends Assignment {
  handoffs?: HandoffRule[]
  returnRules?: ReturnRule[]
  nodeId?: string
  position?: { x: number; y: number }
  departmentId?: string
  memberIds?: string[]
  agentId: string
  name: string
  role: string
  gate: boolean
  repairTo?: number[]
}

export interface WorkflowTemplate extends WorkflowSpec {
  id: string
  roomId?: string
  steps: WorkflowStep[]
}

export const presets = ['delivery', 'confirmation', 'regression', 'compact', 'blank', 'enterprise'] as const
export type WorkflowPreset = typeof presets[number]
export const defaultRounds = 3
export const roundOptions = Array.from({ length: 10 }, (_, i) => i + 1)

// Keep role hints separate from saved member IDs. Only a unique job title in
// the current room can be suggested. A missing saved ID never gets remapped.
const roles = {
  backend: ['后端', '後端', 'バックエンド', 'Backend'],
  frontend: ['前端', '前端', 'フロントエンド', 'Frontend'],
  qa: ['测试', '測試', 'テスト', 'QA'],
  reviewer: ['评审', '評審', 'レビュー', 'Reviewer'],
  lead: ['组长', '組長', 'リーダー', 'Leader'],
}
const copy = {
  confirmation: ['接口交接与双向确认', '介面交接與雙向確認', 'API の引き継ぎと相互確認', 'API handoff with mutual confirmation'],
  expectations: [
    '对照同一版本的接口约定，复述金额单位、请求示例、失败状态码与重试条件。有分歧时先给出纠正依据。',
    '對照同一版本的介面約定，複述金額單位、請求範例、失敗狀態碼與重試條件。有分歧時先給出更正依據。',
    '同じバージョンの API 仕様に基づき、金額の単位・リクエスト例・エラーコード・再試行条件を言い直してください。相違があれば根拠を示してください。',
    'Use the same API version. Restate the amount unit, sample request, failure codes and retry conditions. Explain each correction with evidence.',
  ],
  name: ['研发交付与验收', '研發交付與驗收', '開発と受け入れテスト', 'Engineering delivery'],
  regression: ['缺陷修复与回归测试', '缺陷修復與回歸測試', '不具合修正と回帰テスト', 'Bug fixes and regression testing'],
  correction: [
    '收到缺陷时先复现，再在授权范围内修复，交接变更和验证证据。无法修改时说明阻塞原因。',
    '收到缺陷時先重現，再在授權範圍內修復，交接變更和驗證證據。無法修改時說明阻塞原因。',
    '不具合報告を受けたら再現し、権限の範囲で修正し、変更と検証の根拠を報告。修正できない場合は理由を示す。',
    'For reported defects, reproduce and fix within your permissions. Hand off changes and evidence or explain what prevents the fix.',
  ],
  retest: ['执行与回归测试', '執行與回歸測試', 'テストと回帰確認', 'Test and retest'],
  regressionChecks: [
    '发现缺陷时，向对应开发人员提供复现步骤、预期与实际结果。收到修复后复测原缺陷并回归相关用例。未执行或证据不足时不得通过。',
    '發現缺陷時，向對應開發人員提供重現步驟、預期與實際結果。收到修復後複測原缺陷並回歸相關用例。未執行或證據不足時不得通過。',
    '不具合があれば再現手順、期待値と実測値を該当する開発者に返す。修正後は元の不具合と関連ケースを再テスト。未実行や根拠不足のまま承認しない。',
    'Return defects to the responsible developer with reproduction steps, expected and actual results. Retest the original defect and related cases after repair. Do not pass unrun tests or insufficient evidence.',
  ],
  rules: [
    '每次交接都写明已完成项、证据、未验证项和下一步需要的输入。缺少文件或权限时报告阻塞。评审只依据可核实的证据放行。',
    '每次交接都寫明已完成項、證據、未驗證項和下一步需要的輸入。缺少檔案或權限時回報阻塞。評審只依據可核實的證據放行。',
    '完了項目、根拠、未確認事項、次の担当者に必要な情報を報告。ファイルや権限がない場合は明記し、根拠を確認できた場合のみ承認する。',
    'Report completed work, evidence, unverified items and inputs for the next owner. Flag missing files or permissions. Approve only with verifiable evidence.',
  ],
  api: ['后端交付', '後端交付', 'API 引き渡し', 'Deliver the API'],
  contract: [
    '核对接口实现，向前端交接请求与响应样例、错误码、兼容性变化及联调环境。',
    '核對介面實作，向前端交接請求與回應範例、錯誤碼、相容性變化及聯調環境。',
    'API の実装を確認し、リクエスト・レスポンス例、エラーコード、互換性の変更、結合環境をフロントエンドに伝える。',
    'Check the API implementation. Hand off sample requests and responses, error codes, compatibility changes and the integration environment.',
  ],
  checkAPI: [
    '依据前端交接的联调路径和预期结果，验证金额单位、边界值、错误处理和重试行为。逐项给出实测证据，未执行或证据不足时不得通过。',
    '依據前端交接的聯調路徑和預期結果，驗證金額單位、邊界值、錯誤處理和重試行為。逐項提供實測證據，未執行或證據不足時不得通過。',
    'フロントエンドから受けた結合手順と期待値を基に、金額の単位、境界値、エラー処理、再試行を検証する。実測した根拠を示し、未実行や根拠不足なら承認しない。',
    'Use the client handoff to verify amount units, boundaries, error handling and retries against the expected results. Include evidence for each check. Do not pass checks without test evidence.',
  ],
  integrate: ['前端联调', '前端聯調', 'フロントエンド結合', 'Integrate the client'],
  client: [
    '根据接口交接核对页面字段、提交和异常反馈。向测试组交接可验证的路径与待解决问题。',
    '根據介面交接核對頁面欄位、送出和異常回饋。向測試組交接可驗證的路徑與待解決問題。',
    'API に照らしてフォーム、送信処理、エラー表示を確認。検証できる手順と残課題をテスト担当者に伝える。',
    'Check fields, submission and error handling against the API contract. Give QA reproducible paths and open issues.',
  ],
  design: ['编写测试用例', '編寫測試案例', 'テスト設計', 'Design test cases'],
  cases: [
    '根据两份交接报告编写编号用例，列出前置条件、数据、步骤和预期结果，涵盖主路径、边界和失败场景。',
    '根據兩份交接報告編寫編號案例，列出前置條件、資料、步驟和預期結果，涵蓋主路徑、邊界和失敗情境。',
    '両方の報告から正常系、境界値、異常系のテストに番号を付け、前提条件、データ、手順、期待値を記載する。',
    'Use both handoffs to write numbered cases for happy paths, boundaries and failures. Include conditions, data, steps and expected outcomes.',
  ],
  review: ['组内评审', '組內評審', 'チームレビュー', 'Peer review'],
  coverage: [
    '逐项评审测试覆盖范围和复现条件。用例缺失、预期不清或无法执行时不通过，列明需补充的内容。',
    '逐項評審測試涵蓋範圍和重現條件。案例缺失、預期不清或無法執行時不通過，列明需補充的內容。',
    '網羅性と再現条件を確認。不足や曖昧な期待値、実行不能な項目があれば承認せず修正点を列挙する。',
    'Check coverage and reproducibility. Reject incomplete cases, ambiguous expectations or impossible steps and list required changes.',
  ],
  test: ['执行测试', '執行測試', 'テスト実行', 'Run the tests'],
  evidence: [
    '按评审通过的用例执行测试。逐项记录命令、实际结果和证据，区分通过、失败、未执行。',
    '按評審通過的案例執行測試。逐項記錄命令、實際結果和證據，區分通過、失敗、未執行。',
    '承認済みケースを実行し、コマンド、実測結果、根拠を記載。成功、失敗、未実行を区別する。',
    'Run the approved cases. Record commands, observed results and evidence per case. Distinguish passed, failed and unrun tests.',
  ],
  verify: ['验证与验收', '驗證與驗收', '検証と受け入れ', 'Verify delivery'],
  acceptance: [
    '对照目标和测试证据复核结果。指出遗留风险并给出验收结论。存在失败、遗漏或证据不足时不通过。',
    '對照目標和測試證據複核結果。指出遺留風險並給出驗收結論。存在失敗、遺漏或證據不足時不通過。',
    '目標とテスト結果を照合し、残存リスクと判定を報告。失敗、漏れ、根拠不足があれば承認しない。',
    'Compare the evidence against the goal. Report remaining risks and a verdict. Reject failures, missing checks or insufficient evidence.',
  ],
  compact: ['并行核查与评审', '並行核查與評審', '並行確認とレビュー', 'Parallel checks and review'],
  ui: ['客户端核查', '用戶端核查', 'クライアント確認', 'Check the client'],
  check: ['独立核查客户端主路径和异常处理，列出证据和风险。', '獨立核查用戶端主路徑和異常處理，列出證據和風險。', 'クライアントの主要経路とエラー処理を独自に確認し根拠とリスクを示す。', 'Independently check client flows and error handling. Include evidence and risks.'],
}

export function emptyStep(previous: number): WorkflowStep {
  return { name: '', agentId: '', role: '', instruction: '', readOnly: true, gate: false, dependsOn: previous ? [previous] : [] }
}

export function presetTemplate(id: WorkflowPreset, lang: Lang, people: Person[] = [],
  roleBindings?: Partial<Record<ITRole, string>>): WorkflowTemplate {
  if (id === 'enterprise') return enterpriseTemplate(lang, people, roleBindings)
  const locale = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  if (id === 'blank') return { id, name: '', rules: '', steps: [emptyStep(0)] }
  function step(name: keyof typeof copy, role: keyof typeof roles, instruction: keyof typeof copy, dependsOn: number[], gate = false) {
    const matches = people.filter(person => {
      const title = person.profile?.title?.toLowerCase()
      return title && roles[role].some(label => title.includes(label.toLowerCase()))
    })
    return {
      name: copy[name][locale], role: roles[role][locale], instruction: copy[instruction][locale],
      agentId: matches.length === 1 ? matches[0].id : '', dependsOn, readOnly: true, gate,
    }
  }
  const api = step('api', 'backend', 'contract', [])
  if (id === 'confirmation') {
    const client = step('integrate', 'frontend', 'client', [1])
    return {
      id, name: copy.confirmation[locale], rules: copy.rules[locale],
      steps: [
        api,
        { ...client, handoffs: [{ from: 1, mode: 'confirm', rounds: defaultRounds, criteria: copy.expectations[locale] }] },
        step('test', 'qa', 'checkAPI', [2], true),
      ],
    }
  }
  if (id === 'regression') {
    const client = step('integrate', 'frontend', 'client', [1])
    const qa = step('retest', 'qa', 'evidence', [2, 3, 4], true)
    return {
      id, name: copy.regression[locale], rules: copy.rules[locale],
      clarify: true, maxQuestions: defaultRounds, maxRepairs: defaultRounds,
      steps: [
        ...[api, client].map(s => ({ ...s, instruction: s.instruction + ' ' + copy.correction[locale] })),
        step('design', 'qa', 'cases', [1, 2]),
        { ...step('review', 'reviewer', 'coverage', [3], true), repairTo: [3] },
        { ...qa, instruction: qa.instruction + ' ' + copy.regressionChecks[locale], repairTo: [1, 2] },
        { ...step('verify', 'lead', 'acceptance', [5], true), repairTo: [5] },
      ],
    }
  }
  return {
    id, name: copy[id === 'delivery' ? 'name' : 'compact'][locale], rules: copy.rules[locale],
    steps: id === 'delivery' ? [
      api, step('integrate', 'frontend', 'client', [1]), step('design', 'qa', 'cases', [1, 2]),
      step('review', 'reviewer', 'coverage', [3], true), step('test', 'qa', 'evidence', [2, 3, 4]),
      step('verify', 'lead', 'acceptance', [5], true),
    ] : [api, step('ui', 'frontend', 'check', []), step('verify', 'reviewer', 'acceptance', [1, 2], true)],
  }
}

// A gate may return work to any of its ancestors, including a developer
// upstream of the steps which designed and reviewed the test cases.
export function repairOptions(steps: WorkflowStep[], index: number) {
  const reachable = new Set([index + 1])
  for (let i = index; i >= 0; i--) {
    if (reachable.has(i + 1)) {
      for (const n of steps[i].dependsOn) if (Number.isInteger(n) && n > 0 && n <= i) reachable.add(n)
    }
  }
  reachable.delete(index + 1)
  return [...reachable].sort((a, b) => a - b)
}

export function invalidRoute(steps: WorkflowStep[]) {
  return steps.findIndex(({ gate, repairTo }, i) => {
    if (!repairTo?.length) return false
    const allowed = repairOptions(steps, i)
    return !gate || new Set(repairTo).size !== repairTo.length || repairTo.some(n => !allowed.includes(n))
  })
}

export function hasRoutes(steps: WorkflowSpec['steps']) {
  return steps.some(s => !!s.repairTo?.length)
}

// Dependencies and their policies move together. One canvas edge can
// resolve to several task pairs, or to zero tasks after a deletion.
export function mapRules(step: WorkflowStep, remap: (ns: number[]) => number[]) {
  const handoffs = step.handoffs?.flatMap(h => remap([h.from]).map(from => ({ ...h, from })))
  const returnRules = step.returnRules?.flatMap(r => remap([r.to]).map(to => ({ ...r, to })))
  return {
    ...(handoffs && { handoffs: handoffs.sort((a, b) => a.from - b.from) }),
    ...(returnRules && { returnRules: returnRules.sort((a, b) => a.to - b.to) }),
  }
}

export function memberIDs(step: WorkflowStep) {
  return step.departmentId ? step.memberIds ?? [] : step.agentId ? [step.agentId] : []
}

export function reviewerIDs(steps: WorkflowStep[], from: number, to: number) {
  const excluded = new Set([from, to].flatMap(n => memberIDs(steps[n - 1])))
  return new Set(steps.flatMap(memberIDs).filter(id => !excluded.has(id)))
}

export function invalidRule(steps: WorkflowStep[]) {
  for (const [i, step] of steps.entries()) {
    const inputs = new Set(step.dependsOn)
    const returns = new Set(step.repairTo)
    for (const h of step.handoffs ?? []) {
      const link = { from: h.from, to: i + 1, kind: 'handoff' } as const
      if (!Number.isInteger(h.from) || h.from < 1 || h.from > i || !inputs.delete(h.from) || !['direct', 'clarify', 'confirm', 'review'].includes(h.mode) ||
        (h.mode === 'direct' ? !!h.rounds : !roundOptions.includes(h.rounds ?? 0)) ||
        (h.mode !== 'review' && h.reviewerId) || Array.from(h.criteria || '').length > 1000) {
        return { ...link, error: 'invalid' } as const
      }
      if (h.mode === 'confirm' || h.mode === 'review') {
        const senders = memberIDs(steps[h.from - 1])
        if (memberIDs(step).some(id => senders.includes(id))) return { ...link, error: 'sameOwner' } as const
      }
      if (h.mode === 'review' && (!h.reviewerId || !reviewerIDs(steps, h.from, i + 1).has(h.reviewerId))) {
        return { ...link, error: 'reviewer' } as const
      }
    }
    for (const rule of step.returnRules ?? []) {
      if (!returns.delete(rule.to) || !roundOptions.includes(rule.limit) || Array.from(rule.criteria || '').length > 1000) {
        return { kind: 'repair', from: i + 1, to: rule.to, error: 'invalid' } as const
      }
    }
  }
}

export function extraCalls(rule: HandoffRule) {
  return 2 * (rule.rounds ?? 0) + Number(rule.mode === 'review')
}

// Compute on the expanded graph. The global question budget is shared by
// inherited links into one step. Explicit limits apply per source/target pair.
export function dialogueCalls(flow: WorkflowTemplate) {
  return flow.steps.reduce((sum, step) => {
    const own = step.handoffs ?? []
    const inherited = step.dependsOn.some(from => !own.some(r => r.from === from))
    return sum + own.reduce((n, h) => n + extraCalls(h), 0) + (inherited ? 2 * questionLimit(flow) : 0)
  }, 0)
}

// Ordinals, never employee IDs, identify the sources of a handoff. Moving or
// deleting a row must not silently redirect any other dependency.
export function shiftStep(steps: WorkflowStep[], index: number, direction: -1 | 0 | 1) {
  const target = index + direction
  if (!steps[index] || !steps[target] || (direction === 0 && steps.length < 2)) return null
  const order = steps.map((_, i) => i)
  order.splice(index, 1)
  if (direction) order.splice(target, 0, index)
  const remap = (numbers: number[]) => numbers.map(n => order.indexOf(n - 1) + 1).filter(Boolean).sort((a, b) => a - b)
  const next = order.map(i => ({ ...steps[i], ...mapRules(steps[i], remap), dependsOn: remap(steps[i].dependsOn) }))
  if (next.some((step, i) => step.dependsOn.some(n => n > i))) return null
  for (const [i, step] of next.entries()) {
    if (!step.repairTo?.length) continue
    // Removing an intermediate row can also disconnect a transitive return.
    const allowed = repairOptions(next, i)
    step.repairTo = remap(step.repairTo).filter(n => allowed.includes(n))
    if (step.returnRules) step.returnRules = step.returnRules.filter(r => allowed.includes(r.to))
  }
  return next
}

// Older shared templates approved one question. Editing or copying one must
// not increase the cost until someone explicitly changes that setting.
export function questionLimit(flow: WorkflowSpec) {
  return flow.clarify ? flow.maxQuestions || 1 : 0
}

// The canvas can supply fractional screen-to-world coordinates. The server
// stores only bounded integer positions, independent of the viewport.
export function canvasPosition(position?: WorkflowStep['position']) {
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return undefined
  const clamp = (n: number) => Math.min(50000, Math.max(-50000, Math.round(n))) || 0
  return { x: clamp(position.x), y: clamp(position.y) }
}

export function normalizeTemplate(flow: WorkflowTemplate): WorkflowTemplate {
  const { id, name, rules, clarify, steps } = flow
  return {
    id, ...(flow.roomId && { roomId: flow.roomId }), name: name.trim(), rules: rules.trim(), clarify: !!clarify,
    maxQuestions: questionLimit(flow), maxRepairs: hasRoutes(steps) ? flow.maxRepairs : 0,
    steps: steps.map(step => ({
      ...step, name: step.name.trim(), role: step.role.trim(), instruction: step.instruction.trim(),
      dependsOn: step.dependsOn ?? [], repairTo: step.repairTo ?? [],
      ...(step.handoffs && { handoffs: step.handoffs.map(h => ({ ...h, criteria: h.criteria?.trim() || undefined })) }),
      ...(step.returnRules && { returnRules: step.returnRules.map(r => ({ ...r, criteria: r.criteria?.trim() || undefined })) }),
      ...(step.position && { position: canvasPosition(step.position) }),
    })),
  }
}

export function workflowSpec(flow: WorkflowTemplate): WorkflowSpec {
  const { name, rules, clarify, maxQuestions, maxRepairs, steps } = normalizeTemplate(flow)
  return {
    name, rules, clarify, maxQuestions, maxRepairs,
    steps: steps.map(({ name, gate, repairTo, departmentId, handoffs, returnRules }) =>
      ({ name, gate, repairTo, ...(departmentId && { departmentId }),
        ...(handoffs?.length && { handoffs }), ...(returnRules?.length && { returnRules }) })),
  }
}

// Compare values, not JS and Go's differing serialization order.
function ruleSignature(step: WorkflowSpec['steps'][number]) {
  return JSON.stringify([
    step.handoffs?.map(h => [h.from, h.mode, h.rounds || 0, h.criteria || '', h.reviewerId || '']) ?? [],
    step.returnRules?.map(r => [r.to, r.limit, r.criteria || '']) ?? [],
  ])
}

// Do not launch when a different server version dropped any of the approved
// gates, destinations or invocation limits while creating the draft.
export function sameWorkflow(left: WorkflowSpec, right?: WorkflowSpec) {
  return !!right && left.name === right.name && left.rules === (right.rules ?? '') &&
    !!left.clarify === !!right.clarify && questionLimit(left) === questionLimit(right) &&
    (left.maxRepairs ?? 0) === (right.maxRepairs ?? 0) && left.steps.length === right.steps.length &&
    left.steps.every((s, i) => {
      const stage = right.steps[i]
      return stage.name === s.name && !!stage.gate === !!s.gate && ruleSignature(stage) === ruleSignature(s) &&
        (stage.departmentId || '') === (s.departmentId || '') &&
        JSON.stringify(stage.repairTo ?? []) === JSON.stringify(s.repairTo ?? [])
    })
}

export function invalidStep(steps: WorkflowStep[]) {
  return steps.findIndex(({ name, instruction, dependsOn }, i) =>
    !name.trim() || !instruction.trim() || dependsOn.some(n => n <= 0 || n > i || !Number.isInteger(n)) ||
      new Set(dependsOn).size !== dependsOn.length)
}

export function handoffAssignment({ instruction, dependsOn, readOnly }: WorkflowStep): Assignment {
  return { instruction: instruction.trim(), dependsOn, readOnly }
}

const labels = {
  title: ['协作流程', '協作流程', 'ワークフロー', 'Workflows'],
  template: ['选择模板', '選擇範本', 'テンプレート選択', 'Select template'],
  builtin: ['内置模板', '內建範本', '組み込み', 'Built-in templates'],
  shared: ['共享模板', '共享範本', '共有テンプレート', 'Shared templates'],
  blank: ['从空白开始', '從空白開始', '白紙から作成', 'Start from scratch'],
  name: ['流程名称', '流程名稱', 'フロー名', 'Workflow name'],
  rules: ['协作规范', '協作規範', '共通ルール', 'Shared instructions'],
  guidance: ['所有步骤都将收到这些规范', '所有步驟都會收到這些規範', 'すべてのステップに渡されます', 'Shared with every step'],
  save: ['保存模板', '儲存範本', 'テンプレート保存', 'Save template'],
  saved: ['共享模板已保存', '共享範本已儲存', '共有テンプレートを保存しました', 'Shared template saved'],
  local: ['本群模板', '本群組範本', 'このグループのテンプレート', 'Group templates'],
  localSaved: ['已保存到本群', '已儲存到本群組', 'このグループに保存しました', 'Saved to this group'],
  localOnly: ['仅本群', '僅本群組', 'このグループのみ', 'This group'],
  availableToAll: ['所有群共享', '所有群組共享', '全グループで共有', 'All groups'],
  destination: ['保存到', '儲存到', '保存先', 'Save to'],
  copyDestination: ['副本保存到', '副本儲存到', 'コピー先', 'Save copy to'],
  suffix: ['副本', '副本', 'コピー', 'Copy'],
  localNote: [
    '保存本群的分工、连线和协作规范。任务目标和 Git 选项仅本次生效。',
    '儲存本群組的分工、連線和協作規範。任務目標和 Git 選項僅本次生效。',
    '担当、接続、ルールをこのグループに保存します。目標と Git 設定は今回だけ適用されます。',
    'Save assignments, links and rules for this group. The goal and Git options apply only to this run.',
  ],
  groupDefault: ['本群默认流程', '本群組預設流程', 'このグループの既定フロー', 'Group default workflow'],
  defaultTag: ['群默认', '群組預設', '既定', 'Default'],
  defaultNone: ['不指定', '不指定', '指定なし', 'No default'],
  defaultUpdated: ['本群默认流程已更新', '本群組預設流程已更新', '既定のフローを更新しました', 'Group default updated'],
  defaultCleared: ['已取消本群默认流程', '已取消本群組預設流程', '既定のフローを解除しました', 'Group default cleared'],
  catalogError: ['模板库数据不完整，请检查服务端版本。', '範本庫資料不完整，請檢查伺服器版本。', 'テンプレート一覧が不完全です。サーバーのバージョンを確認してください。', 'Incomplete workflow catalog. Check your server version.'],
  missingTemplate: [
    '此流程已失效或不属于本群，请重新选择模板。',
    '此流程已失效或不屬於本群組，請重新選擇範本。',
    'このフローは削除されたか、このグループで使えません。選び直してください。',
    'This workflow is no longer available in this group. Select another template.',
  ],
  editShared: ['更新所有群的共享模板？', '更新所有群組的共享範本？', '全グループの共有テンプレートを更新しますか？', 'Update this template for all groups?'],
  editSharedNote: [
    '更新会影响所有使用它的群。若只想修改本群流程，请取消并在流程设置中另存副本。',
    '更新會影響所有使用它的群組。如只需修改本群組流程，請取消並在流程設定中另存副本。',
    'このテンプレートを使う全グループに影響します。このグループだけに保存するには、キャンセルして設定からコピーを保存してください。',
    'Changes apply to every group using this template. To keep changes in this group, cancel and save a copy from workflow settings.',
  ],
  removeLocal: ['删除本群模板？', '刪除本群組範本？', 'このグループのテンプレートを削除しますか？', 'Delete this group template?'],
  removeShared: ['所有群都将无法再使用此模板。', '所有群組都將無法再使用此範本。', 'どのグループでも使えなくなります。', 'No group will be able to use this template.'],
  removeDefault: ['将同时清除 {n} 个群的默认流程。', '將同時清除 {n} 個群組的預設流程。', '{n} グループの既定のフローも解除されます。', 'Group defaults to be cleared · {n}'],
  partialSave: [
    '服务端未完整保存流程设置，请更新服务端后重新保存。',
    '伺服器未完整儲存流程設定，請更新伺服器後重新儲存。',
    '設定の一部が保存されませんでした。サーバーを更新してから再度保存してください。',
    'Some workflow settings were not saved. Update the server and save the template again.',
  ],
  copy: ['另存为', '另存新檔', '別名で保存', 'Save as new'],
  remove: ['删除共享模板？', '刪除共享範本？', '共有テンプレートを削除しますか？', 'Delete shared template?'],
  changed: ['模板或群信息已变更，请先保留自己的修改，再重新打开工作流。', '範本或群組資訊已變更，請先保留自己的修改，再重新開啟工作流程。', 'テンプレートまたはグループが変更されました。編集内容を控えて開き直してください。', 'Templates or group details changed. Keep a copy of your edits and reopen the workflow.'],
  duplicate: ['已有同名模板，请修改流程名称。', '已有同名範本，請修改流程名稱。', '同名のテンプレートがあります。名前を変更してください。', 'Choose a unique workflow name.'],
  full: ['该范围已达 32 个模板上限。', '該範圍已達 32 個範本上限。', 'この範囲のテンプレートは最大 32 件です。', 'This scope has reached its limit of 32 templates.'],
  catalogFull: ['模板库已达 256 个模板上限。', '範本庫已達 256 個範本上限。', 'ライブラリは最大 256 件です。', 'The library has reached its limit of 256 templates.'],
  sharing: [
    '模板向当前服务端用户共享流程规范、分工和已选员工。目标和 Git 设置只用于本次执行。',
    '範本向目前伺服器使用者共享流程規範、分工和已選員工。目標和 Git 設定只用於本次執行。',
    'ルール、担当内容、担当者はこのサーバーのユーザーと共有されます。目標と Git 設定は今回だけ適用されます。',
    'Everyone on this server can view the rules, steps and selected employees. The goal and Git setting apply to this run only.',
  ],
  assign: ['员工与交接', '員工與交接', '担当と引き継ぎ', 'Owners and handoffs'],
  stage: ['步骤名称', '步驟名稱', 'ステップ名', 'Step name'],
  role: ['角色', '角色', '役割', 'Role'],
  add: ['添加步骤', '新增步驟', 'ステップを追加', 'Add step'],
  delete: ['移除步骤', '移除步驟', 'ステップを削除', 'Remove step'],
  detach: [
    '以下步骤将失去依赖或退回路径，请重新核对。',
    '以下步驟將失去相依項或退回路徑，請重新核對。',
    '次のステップの依存または差し戻し先が削除されます。確認してください。',
    'The following steps will lose a dependency or return path. Recheck them after removing this step.',
  ],
  edit: ['编辑步骤', '編輯步驟', 'ステップを編集', 'Edit step'],
  incoming: ['等待并接收报告', '等待並接收報告', '報告を待つ', 'Wait for reports from'],
  start: ['无需等待', '無需等待', '待機なし', 'No dependencies'],
  gate: ['AI 评审', 'AI 評審', 'AI レビュー', 'AI review'],
  verdict: [
    '评审须附依据，末行 [PASS] 才能放行。未指定退回路径或缺少有效结论时，相关下游会暂停。',
    '評審須附依據，末行 [PASS] 才能放行。未指定退回路徑或缺少有效結論時，相關下游會暫停。',
    '根拠を示し、最終行が [PASS] の場合に承認します。差し戻し先がない場合や判定が無効な場合は後続処理を停止します。',
    'Reviews need evidence and a final [PASS] to proceed. A rejection without a return path or an invalid verdict blocks dependent steps.',
  ],
  returnTo: ['未通过时可退回', '未通過時可退回', '差し戻し先', 'Return on rejection'],
  returnHint: [
    '可多选，评审人每轮从中指定一人。留空时由你处理。',
    '可多選，評審人每輪從中指定一人。留空時由你處理。',
    '複数選択可。レビュー担当者が毎回 1 件を指定します。未選択なら手動で対応します。',
    'Select one or more steps. The reviewer chooses one per round. Leave empty for manual handling.',
  ],
  disconnect: [
    '此修改会中断退回路径，请先取消对应的退回对象。',
    '此修改會中斷退回路徑，請先取消對應的退回對象。',
    '差し戻し先に到達できなくなります。先に対象を解除してください。',
    'This edit would break a return path. Deselect the affected return target first.',
  ],
  range: ['请选择 1 至 10 次。', '請選擇 1 至 10 次。', '1～10 回を選択してください。', 'Choose a limit from 1 to 10.'],
  questions: ['每步每次执行最多追问', '每步每次執行最多追問', 'ステップの実行ごとの質問上限', 'Questions per step attempt'],
  repairs: ['整个流程最多自动退回', '整個流程最多自動退回', '全体の差し戻し上限', 'Returns per workflow run'],
  repairPlan: ['修复与回归', '修復與回歸', '修正と再テスト', 'Fix and retest'],
  repairCost: [
    '顺序执行。退回后按原权限重跑指定步骤和受影响的下游，可能重复写入文件并产生费用。达到上限后需人工处理。',
    '依序執行。退回後按原權限重跑指定步驟和受影響的下游，可能重複寫入檔案並產生費用。達到上限後需人工處理。',
    '順番に実行します。差し戻し先とその後続処理は元の権限で再実行され、再度の書き込みや費用が発生し得ます。上限に達したら手動で対応します。',
    'Runs sequentially. Each return reruns the selected step and its dependents with their original permissions. File writes and charges may repeat. At the limit, manual action is required.',
  ],
  returnsLeft: ['剩余自动退回次数', '剩餘自動退回次數', '差し戻し可能な残り回数', 'Automatic returns left'],
  ifReturned: ['退回后可能执行', '退回後可能執行', '差し戻し時に実行する可能性あり', 'May run on return'],
  readOnlyReturn: [
    '只读步骤可修订报告。需要修复代码时，请为对应开发步骤选择读写权限。',
    '唯讀步驟可修訂報告。需要修復程式碼時，請為對應開發步驟選擇讀寫權限。',
    '読み取り専用では報告の更新が可能です。コードを修正する開発ステップには書き込みを許可してください。',
    'Read-only steps can revise reports. Allow writes on the relevant developer steps for code fixes.',
  ],
  clarify: ['允许向上游追问', '允許向上游追問', '前の担当者への質問を許可', 'Allow follow-up questions'],
  cost: [
    '顺序执行，问答在群内可见。直接上游在原目录只读答复，Git 隔离时也一样。每步每次执行最多额外调用 CLI {n} 次。',
    '依序執行，問答在群內可見。直接上游在原目錄唯讀答覆，Git 隔離時也一樣。每步每次執行最多額外呼叫 CLI {n} 次。',
    '順番に実行し、質疑をグループに表示します。直接の依存先が Git 分離中も元のディレクトリで読み取り専用で回答します。ステップの実行ごとに CLI 呼び出しが最大 {n} 回増えます。',
    'Questions run sequentially and are visible in the group. Direct predecessors reply read-only in their original directory, even with Git isolation. Up to {n} extra CLI calls per step attempt.',
  ],
  parallel: ['未选择依赖的步骤可以并行执行。', '未選擇相依項目的步驟可並行執行。', '依存のないステップは並行実行できます。', 'Independent steps may run in parallel.'],
  invalid: ['请填写步骤名称和任务说明。', '請填寫步驟名稱和任務說明。', 'ステップ名と指示を入力してください。', 'Enter a step name and instructions.'],
  target: ['请为每一步选择能执行群任务的员工。', '請為每一步選擇能執行群組任務的員工。', '各ステップに実行可能なメンバーを選択してください。', 'Choose an eligible group member for each step.'],
  unavailable: ['请重新指派', '請重新指派', '再割り当てが必要', 'Reassign'],
  check: ['核对交接', '核對交接', '引き継ぎを確認', 'Review handoffs'],
  noClarify: ['仅按依赖交接，不额外追问。', '僅依相依關係交接，不額外追問。', '依存先から引き継ぎます。追加質問は行いません。', 'Only the specified handoffs will run, without follow-up questions.'],
  readonly: [
    '当前全部只读。需要修改文件时，请展开对应步骤更改权限。',
    '目前全部唯讀。需要修改檔案時，請展開對應步驟變更權限。',
    '現在すべて読み取り専用です。ファイルを編集する場合は該当ステップの権限を変更してください。',
    'All steps are read-only. To allow file edits, change permissions in the relevant step.',
  ],
} satisfies Record<string, [string, string, string, string]>

export function workflowText(lang: Lang) {
  const locale = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  return (key: keyof typeof labels, n?: number) => labels[key][locale].replace('{n}', String(n))
}
