import type { Lang } from './i18n'
import { knowledgeLabel, type Person, type RoomKnowledge } from './rooms.ts'
import { emptyStep, type WorkflowTemplate } from './workflow.ts'

export interface Alignment {
  doc?: RoomKnowledge
  goal: string
  sourceDraft?: string
  participants?: Person[]
}

// Only a leading, stand-alone group address opens the picker. A real
// employee with the same name keeps their existing mention behaviour.
export function changeRequest(text: string, people: Person[]) {
  const match = text.match(/^\s*[@＠](全体成员|全體成員|全員|everyone|all)(?=\s|[，,：:]|$)[\s，,：:]*/iu)
  if (!match || people.some(p => p.name.toLowerCase() === match[1].toLowerCase())) return
  return text.slice(match[0].length).trim()
}

export function hasVersion(p: Person, doc: RoomKnowledge) {
  return !!doc.projectId && !!doc.version && doc.enabled && p.project.id === doc.projectId &&
    p.knowledge.some(d => d.id === doc.id && d.enabled && d.projectId === doc.projectId && d.version === doc.version)
}

const copy = {
  name: ['需求变更核对', '需求變更核對', '要件変更の確認', 'Change review'],
  version: ['版本核对', '版本核對', '版の確認', 'Version review'],
  speaker: ['变更说明', '變更說明', '変更の説明', 'Explain the change'],
  receiver: ['影响核对', '影響核對', '影響の確認', 'Check impact'],
  goal: [
    '核对《{doc}》的变更、影响范围和未决问题。',
    '核對《{doc}》的變更、影響範圍和未決問題。',
    '「{doc}」の変更内容、影響範囲、未解決事項を確認する。',
    'Check the changes, impact and open questions for {doc}.',
  ],
  rules: [
    '仅在群内报告必要结论，不粘贴内部资料原文。不修改文件。说明证据不足的地方，不自行补充需求。',
    '僅在群組內回報必要結論，不貼上內部資料原文。不修改檔案。說明證據不足之處，不自行補充需求。',
    'グループでは必要な結論だけを報告し、内部資料の原文を貼らない。ファイルは変更せず、不明点を推測で補わない。',
    'Share only necessary conclusions with the group. Do not quote internal material or edit files. Flag missing evidence and avoid guessing.',
  ],
  explain: [
    '依据指定目标和可用版本，逐项说明变更前后、适用范围、验收条件和待决定事项。',
    '依據指定目標和可用版本，逐項說明變更前後、適用範圍、驗收條件和待決定事項。',
    '指定の目標と利用可能な版に基づき、変更前後の違い、適用範囲、受け入れ条件、未決事項を説明する。',
    'Use the goal and available version to explain before and after, scope, acceptance criteria and pending decisions.',
  ],
  impact: [
    '根据已确认的变更，说明对自己负责模块的影响、风险、后续动作及未决问题。',
    '根據已確認的變更，說明對自己負責模組的影響、風險、後續動作及未決問題。',
    '確認した変更について、担当範囲への影響、リスク、必要な作業と未解決事項を報告する。',
    'Report the impact on your area, risks, next steps and open questions based on the confirmed changes.',
  ],
  criteria: [
    '接收方逐项复述变更、依据版本和验收条件，给出一个具体例子。主讲对照原要求核查，有偏差请指出并纠正。',
    '接收方逐項複述變更、依據版本和驗收條件，舉一個具體例子。主講對照原要求核查，有偏差請指出並更正。',
    '受け手は変更点、根拠となる版、受け入れ条件を具体例とともに言い直す。説明者は元の要件と照らし、相違があれば訂正する。',
    'Restate the changes, applicable version and acceptance criteria with one example. The presenter checks the original requirements and corrects any discrepancy.',
  ],
}
const locale = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }
export function versionGoal(lang: Lang, doc: RoomKnowledge) {
  return copy.goal[locale[lang]].replace('{doc}', () => knowledgeLabel(doc))
}

export function changeReview(lang: Lang, people: Person[], doc?: RoomKnowledge): WorkflowTemplate {
  const t = (key: keyof typeof copy) => copy[key][locale[lang]]
  return {
    id: 'change-review', name: t(doc ? 'version' : 'name'), rules: t('rules'),
    steps: people.map((person, i) => ({
      ...emptyStep(i ? 1 : 0), agentId: person.id, role: person.profile?.title || t(i ? 'receiver' : 'speaker'),
      name: i ? Array.from(t('receiver') + ' · ' + person.name).slice(0, 64).join('') : t('speaker'),
      instruction: t(i ? 'impact' : 'explain'),
      handoffs: i ? [{ from: 1, mode: 'confirm', rounds: 2, criteria: t('criteria') }] : undefined,
    })),
  }
}
