import type { Lang } from '../../lib/i18n'

const labels = {
  inbox: ['交接收件箱', '交接收件匣', '引き継ぎ受信箱', 'Handoff inbox'],
  person: ['筛选交接成员', '篩選交接成員', 'メンバーで絞り込み', 'Filter by participant'],
  state: ['筛选交接状态', '篩選交接狀態', '状態で絞り込み', 'Filter by handoff status'],
  team: ['全部成员', '全部成員', '全メンバー', 'All members'],
  all: ['全部状态', '全部狀態', 'すべての状態', 'All statuses'],
  other: ['无需确认', '無需確認', '確認不要', 'No confirmation required'],
  pending: ['待处理', '待處理', '対応待ち', 'Pending'],
  attention: ['需介入', '需介入', '要対応', 'Needs attention'],
  confirmed: ['已确认', '已確認', '確認済み', 'Confirmed'],
  approved: ['主管已通过', '主管已通過', '責任者承認済み', 'Approved by reviewer'],
  reviewing: ['待主管复核', '待主管複核', '責任者の承認待ち', 'Awaiting review'],
  confirming: ['确认中', '確認中', '確認中', 'Confirming'],
  clarifying: ['待答复', '待答覆', '回答待ち', 'Awaiting reply'],
  answered: ['已答复', '已答覆', '回答済み', 'Answered'],
  direct: ['无需确认', '無需確認', '確認不要', 'No confirmation required'],
  dispute: ['存在分歧', '存在分歧', '認識の相違', 'Disagreement'],
  blocked: ['交接受阻', '交接受阻', '引き継ぎ停止', 'Handoff blocked'],
  incomplete: ['未获确认', '未獲確認', '未確認', 'Unconfirmed'],
  show: ['再看 {n} 项', '再看 {n} 項', 'さらに {n} 件を表示', 'Show {n} more'],
  empty: ['没有符合条件的交接', '沒有符合條件的交接', '該当する引き継ぎはありません', 'No matching handoffs'],
  jump: ['在群聊中查看', '在群聊中查看', '会話を表示', 'Show in chat'],
  round: ['第 {n} 轮', '第 {n} 輪', '第 {n} ラウンド', 'Round {n}'],
  attempt: ['第 {n} 次执行', '第 {n} 次執行', '{n} 回目の実行', 'Attempt {n}'],
  restate: ['复述理解', '複述理解', '認識の共有', 'Readback'],
  confirm: ['上游确认', '上游確認', '引き渡し元が確認', 'Sender confirmed'],
  correct: ['纠正细节', '修正細節', '訂正', 'Correction'],
  approve: ['主管同意', '主管同意', '責任者承認', 'Approved'],
  question: ['追问', '追問', '追加質問', 'Question'],
  answer: ['答复', '答覆', '回答', 'Answer'],
  report: ['交付报告', '交付報告', '引き継ぎ報告', 'Source report'],
  waiting: ['正在与 {name} 核对交接', '正在與 {name} 核對交接', '{name} と引き継ぎを確認中', 'Checking the handoff with {name}'],
  checking: ['正在核对交接', '正在核對交接', '引き継ぎを確認中', 'Checking the handoff'],
  recovery: [
    '交接未通过。请核对双方的对话和规则，在任务详情补充说明后重试。',
    '交接未通過。請核對雙方的對話和規則，在任務詳情補充說明後重試。',
    '引き継ぎが完了していません。会話とルールを確認し、タスク詳細で補足して再試行してください。',
    'Handoff incomplete. Check the conversation and rules, then add guidance and retry in task details.',
  ],
} as const

export function handoffText(lang: Lang) {
  const i = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  return (key: keyof typeof labels, value?: number | string) => labels[key][i].replace(/\{(?:n|name)\}/, () => String(value))
}
