import type { Lang } from '../../lib/i18n'

const languages: Record<Lang, number> = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }
const labels = {
  version: ['发起版本核对', '發起版本核對', '版の確認を始める', 'Review this version'],
  change: ['群内需求变更核对', '群組需求變更核對', 'グループで要件変更を確認', 'Review requirement changes'],
  speaker: ['主讲（交出方）', '主講（交出方）', '説明者（引き継ぎ元）', 'Presenter (sender)'],
  choose: ['请选择一位主讲', '請選擇一位主講', '説明者を選択', 'Select one presenter'],
  receivers: ['接收员工', '接收員工', '受け取るメンバー', 'Recipients'],
  pick: ['选择 1–11 人', '選擇 1–11 人', '1〜11 人を選択', 'Choose 1–11'],
  ineligible: ['无法执行群任务', '無法執行群組任務', 'グループタスク対象外', 'Ineligible for group tasks'],
  empty: ['需要至少两名能执行群任务的员工。', '需要至少兩名能執行群組任務的員工。', 'グループタスクを実行できるメンバーが二人以上必要です。', 'At least two members must be eligible for group tasks.'],
  next: ['打开工作流画布', '開啟工作流程畫布', 'キャンバスを開く', 'Open workflow canvas'],
  hint: [
    '默认只读，主讲与每位接收员工分别进行最多 2 轮双向确认。可在画布上编辑流程，核对并确认前不会派发任务。',
    '預設唯讀，主講與每位接收員工分別進行最多 2 輪雙向確認。可在畫布上編輯流程，核對並確認前不會派發任務。',
    '既定では読み取り専用で、説明者と各メンバーが最大 2 回ずつ相互確認します。キャンバスで手順を編集し、内容を確認してからタスクを送ります。',
    'By default, each recipient and the presenter check their understanding in up to two rounds, with read-only access. Edit the workflow on the canvas. Tasks wait for your review and confirmation.',
  ],
} satisfies Record<string, [string, string, string, string]>

export function audienceText(lang: Lang) {
  return (key: keyof typeof labels) => labels[key][languages[lang]]
}
