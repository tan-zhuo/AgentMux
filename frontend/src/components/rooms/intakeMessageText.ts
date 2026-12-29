import type { IntakeItem } from '../../lib/conversation'
import type { Fmt, Lang } from '../../lib/i18n'

const labels = {
  received: ['自动回执', '自動回條', '自動受付', 'Auto-receipt'],
  advice: ['PM 排期建议', 'PM 排程建議', 'PM の日程案', 'PM suggestion'],
  update: ['排期更新', '排程更新', 'スケジュール更新', 'Schedule update'],
  agenda: ['查看排期', '查看排程', '予定を見る', 'View schedule'],
  todos: ['查看待办', '查看待辦', 'ToDo を見る', 'View to-do list'],
  withdraw: ['任务撤回', '任務撤回', '依頼の取り消し', 'Task withdrawn'],
  hold: ['任务暂缓', '任務暫緩', 'タスク保留', 'Task on hold'],
  waiting: [
    '收到，先排进待办。轮到这项工作时，我会在这里同步进展。',
    '收到，先排入待辦。輪到這項工作時，我會在這裡回報進度。',
    '受け付けました。順番が来たら、このグループで進捗を共有します。',
    'Got it, this is in the queue. I’ll post progress here when it’s our turn.',
  ],
  queue: [
    '收到，已排队。我会按顺序处理，在群里汇报进度。',
    '收到，已排隊。我會依序處理，在群組回報進度。',
    '受け付けました。順に対応して、このグループで進捗をお知らせします。',
    'Got it. I’ll take this in turn and report back here.',
  ],
  todo: [
    '收到，已记到我的待办里，等你确认后再开始。',
    '收到，已加入我的待辦事項，等你確認後再開始。',
    '受け付けました。自分の ToDo に追加し、確認を待ってから始めます。',
    'Got it, it’s on my to-do list. I’ll wait for your go-ahead.',
  ],
  groupQueue: [
    '收到，我们会按分工处理，在群里汇报进度。',
    '收到，我們會依分工處理，在群組回報進度。',
    '受け付けました。分担して進め、このグループで進捗をお知らせします。',
    'Got it. We’ll follow the plan and report back here.',
  ],
  groupTodo: [
    '收到，大家都记下了各自的待办，等你确认后再开始。',
    '收到，大家都記下了各自的待辦事項，等你確認後再開始。',
    '各自の ToDo に追加しました。確認を待ってから始めます。',
    'Got it. It’s on our to-do lists. We’ll wait for your go-ahead.',
  ],
  pm: [
    '好的，这件事已经放到 {pm} 的排期清单里了。',
    '好的，這件事已經放到 {pm} 的排程清單裡了。',
    '了解です。{pm} の日程調整リストに追加しました。',
    'Sure, I’ve added this to the scheduling inbox for {pm}.',
  ],
  scheduled: [
    '最早于 {time} 开始。届时若忙，将自动排队。',
    '最早於 {time} 開始。屆時若忙，將自動排隊。',
    '{time} 以降に開始予定です。ほかの作業が進行中の場合は順番を待ちます。',
    'Scheduled to start no earlier than {time}. If work is in progress, this task will wait its turn.',
  ],
  queueNow: ['已确认执行，等待调度。', '已確認執行，等待調度。', '実行が承認されました。順番待ちです。', 'Approved and queued for execution.'],
  cancelled: ['已撤回这项任务。', '已撤回這項任務。', 'この依頼を取り消しました。', 'This task has been withdrawn.'],
  changed: [
    '成员、工作环境或权限有变动，请核对后重新派单。',
    '成員、工作環境或權限有異動，請核對後重新指派。',
    'メンバー、作業環境または権限に変更があります。確認して依頼し直してください。',
    'Members, the workspace or permissions changed. Check the details and assign this task again.',
  ],
  restart: [
    '服务重启，任务已暂停。请重新确认再执行。',
    '服務重新啟動，任務已暫停。請重新確認後再執行。',
    'サービスの再起動で保留になりました。実行前に再確認してください。',
    'The service restarted. Confirm again to resume this task.',
  ],
  disabled: [
    '编排器已关闭。重新启用后，请再次确认任务。',
    '協調器已關閉。重新啟用後，請再次確認任務。',
    'オーケストレーターが無効になりました。有効にしてから再確認してください。',
    'Orchestration was turned off. Re-enable it and confirm this task again.',
  ],
  check: ['请核对任务后再执行。', '請核對任務後再執行。', '実行前に依頼内容を確認してください。', 'Check this task before starting it.'],
} as const

const language = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 } as const

export function intakeJumpText(item: IntakeItem, lang: Lang) {
  return labels[item.run.status === 'todo' ? 'todos' : 'agenda'][language[lang]]
}

// Search and rendering use the same localized receipt, including the date in
// the operator's selected time zone. The only model-authored text is advice.
export function intakeMessageText(item: IntakeItem, lang: Lang, fmt: Pick<Fmt, 'dateTime'>) {
  const index = language[lang]
  const tx = (key: keyof typeof labels) => labels[key][index]
  const { event, intake, run } = item
  switch (event) {
    case 'received': {
      const group = run.tasks.some(t => t.agentId !== run.tasks[0].agentId)
      const body = intake.route === 'pm' ? tx('pm').replace('{pm}', () => intake.pmName ? '@' + intake.pmName : 'PM')
        : intake.route === 'todo' ? tx(group ? 'groupTodo' : 'todo') : tx(intake.waited ? 'waiting' : group ? 'groupQueue' : 'queue')
      return { title: tx('received'), body }
    }
    case 'advice': return { title: tx('advice'), body: intake.advice! }
    case 'scheduled': return { title: tx('update'), body: intake.dueAtMs ?
      tx('scheduled').replace('{time}', fmt.dateTime(intake.dueAtMs / 1000)) : tx('queueNow') }
    case 'cancelled': return { title: tx('withdraw'), body: tx('cancelled') }
    case 'problem': {
      const issue = intake.problem
      return { title: tx('hold'), body: tx(issue === 'changed' || issue === 'restart' || issue === 'disabled' ? issue : 'check') }
    }
  }
}
