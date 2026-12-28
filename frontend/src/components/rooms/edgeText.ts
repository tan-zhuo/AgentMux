import type { Lang } from '../../lib/i18n'

const labels = {
  title: ['连线规则', '連線規則', '接続ルール', 'Connection rules'],
  settings: ['设置规则', '設定規則', 'ルールを設定', 'Edit rule'],
  mode: ['交接方式', '交接方式', '引き継ぎ方法', 'Handoff method'],
  inherit: ['跟随流程', '跟隨流程', 'フローに従う', 'Workflow default'],
  direct: ['直接交接', '直接交接', 'そのまま渡す', 'Direct handoff'],
  clarify: ['允许追问', '允許追問', '質問を許可', 'Allow questions'],
  confirm: ['双向确认', '雙向確認', '相互確認', 'Mutual confirmation'],
  review: ['主管复核', '主管複核', '責任者の確認', 'Supervisor sign-off'],
  directBadge: ['直接', '直接', '直接', 'Direct'],
  clarifyBadge: ['追问', '追問', '質問', 'Ask'],
  confirmBadge: ['确认', '確認', '確認', 'Confirm'],
  reviewBadge: ['复核', '複核', '承認', 'Review'],
  repairBadge: ['退回', '退回', '戻す', 'Return'],
  current: ['流程默认', '流程預設', '既定', 'Default'],
  directNote: [
    '将上游报告交给接收方，跳过追问和复述。',
    '將上游報告交給接收方，跳過追問和複述。',
    '上流の報告を渡し、質問と復唱を省略します。',
    'Send the report directly. Skip questions and restatements.',
  ],
  clarifyNote: [
    '接收方可按需提问，上游只读答复。接收方按原权限继续工作。',
    '接收方可視需要提問，上游唯讀答覆。接收方按原權限繼續工作。',
    '必要に応じて質問し、上流が読み取り専用で回答します。受領者は元の権限で作業を再開します。',
    'The recipient may ask questions. The sender replies read-only, then the recipient resumes with the original permissions.',
  ],
  confirmNote: [
    '接收方先复述，上游确认或纠正。到达上限仍有分歧时暂停，等待人工处理。',
    '接收方先複述，上游確認或更正。達到上限仍有分歧時暫停，等待人工處理。',
    '受領者が復唱し、上流が確認または訂正します。上限までに一致しなければ人の対応を待ちます。',
    'The recipient restates the agreement. The sender confirms or corrects it. Unresolved differences at the limit need human intervention.',
  ],
  reviewNote: [
    '双方确认后，还需指定员工复核。达到上限仍有分歧时，主管仅给出意见，任务暂停。',
    '雙方確認後，還需指定員工複核。達到上限仍有分歧時，主管僅提供意見，任務暫停。',
    '相互確認後、指定した責任者の承認が必要です。上限に達しても不一致の場合は助言のみで、作業を停止します。',
    'After mutual confirmation a supervisor must approve. If the parties still disagree at the limit, the supervisor advises and work stops.',
  ],
  approver: ['复核人', '複核人', '承認者', 'Supervisor'],
  reviewer: [
    '请选择已在流程中分配任务的第三位员工。',
    '請選擇已在流程中分配任務的第三位員工。',
    '両者以外で、このフローに割り当て済みの担当者を選んでください。',
    'Choose a third employee already assigned to this workflow.',
  ],
  exposed: [
    '复核人会看到这条线的分工、交接要求、公开报告和对话。',
    '複核人會看到這條線的分工、交接要求、公開報告和對話。',
    '承認者には、この接続の分担・条件・公開報告・会話を共有します。',
    'The supervisor receives the assignments, criteria, public report and discussion for this link.',
  ],
  sameOwner: [
    '双方确认需要不同员工。请调整两端的成员或选择其他交接方式。',
    '雙方確認需要不同員工。請調整兩端的成員或選擇其他交接方式。',
    '同じ担当者は相互確認できません。担当者または方法を変更してください。',
    'Mutual confirmation needs different employees. Change the participants or handoff method.',
  ],
  invalid: ['请核对连线、次数和要求。', '請核對連線、次數和要求。', '接続、回数、条件を確認してください。', 'Check the link, limits and criteria.'],
  rounds: ['最多确认轮数', '最多確認輪數', '確認回数の上限', 'Confirmation rounds'],
  questions: ['最多追问次数', '最多追問次數', '質問回数の上限', 'Question limit'],
  returns: ['最多退回次数', '最多退回次數', '差し戻し回数の上限', 'Return limit'],
  criteria: ['交接要求', '交接要求', '引き継ぎ条件', 'Handoff criteria'],
  guidance: ['例如，核对接口 v1.3、金额单位和重试条件', '例如，核對介面 v1.3、金額單位和重試條件', '例：API v1.3、金額の単位、再試行条件', 'Example: verify API v1.3, amount unit and retry conditions'],
  repair: ['退回与复测要求', '退回與複測要求', '差し戻しと再検証の条件', 'Return and retest criteria'],
  defect: ['例如，附复现步骤、预期结果和实际输出', '例如，附重現步驟、預期結果和實際輸出', '例：再現手順・期待値・実際の結果を添付', 'Example: include reproduction steps, expected and actual results'],
  custom: ['单独设置', '單獨設定', '個別設定', 'Custom rule'],
  shared: ['全流程共用 {n} 次退回额度，每条线也受此上限约束。', '全流程共用 {n} 次退回額度，每條線也受此上限約束。', 'フロー全体の差し戻し上限 {n} 回も適用されます。', 'All links also share a workflow limit of {n} returns.'],
  inherited: [
    '未单独设置的交接线共用接收步骤的追问额度。单独设置的每对员工独立计次。',
    '未單獨設定的交接線共用接收步驟的追問額度。單獨設定的每對員工獨立計次。',
    '既定の接続は受領ステップの質問枠を共有します。個別設定では担当者の組ごとにカウントします。',
    'Default links share the receiving step’s question budget. Custom limits apply to each employee pair separately.',
  ],
  pairs: ['按成员展开为 {n} 对', '按成員展開為 {n} 對', '{n} 組の担当者に展開', '{n} employee pairs'],
  calls: ['每对最多额外调用 CLI {n} 次', '每對最多額外呼叫 CLI {n} 次', '各組で最大 {n} 回の追加呼び出し', 'Up to {n} extra calls per pair'],
  total: ['首轮最多额外调用 CLI {n} 次', '首輪最多額外呼叫 CLI {n} 次', '初回は最大 {n} 回の追加 CLI 呼び出し', 'Up to {n} extra CLI calls on the first run'],
  cost: [
    '顺序执行，对话在群里可见。确认、答疑和复核在各自原目录只读进行。重试或退回会重新计次，可能产生额外费用。',
    '依序執行，對話在群裡可見。確認、答疑和複核在各自原目錄唯讀進行。重試或退回會重新計次，可能產生額外費用。',
    '順番に処理し、会話はグループに表示されます。確認・回答・承認は元のディレクトリで読み取り専用で実行します。再試行・差し戻しで再度料金が発生する場合があります。',
    'Steps run sequentially. The group sees the discussion. Confirmation, answers and sign-off run read-only in original directories. Each retry or return can incur charges again.',
  ],
  limits: ['单独设置的连线', '單獨設定的連線', '個別設定の接続', 'Custom connections'],
  tip: ['点连线设置交接与退回规则', '點連線設定交接與退回規則', '接続を選んでルールを設定', 'Select a connection to set its rules'],
} as const

export function edgeText(lang: Lang) {
  const index = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  return (key: keyof typeof labels, n?: number) => labels[key][index].replace('{n}', String(n))
}
