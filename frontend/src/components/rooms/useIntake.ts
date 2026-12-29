import { CalendarClock, ListTodo, Play } from 'lucide-react'
import { itRole } from '../../lib/itRoles'
import { useState } from 'react'
import type { Person } from '../../lib/rooms'
import { eligible, type IntakeRoute } from '../../lib/team'
import { useI18n, useT } from '../../store/useI18n'

const labels = {
  title: ['接单方式', '接單方式', '依頼方法', 'Dispatch'],
  queue: ['确认执行', '確認執行', '実行', 'Run'],
  todo: ['先记待办', '先記待辦', 'ToDo', 'To-do'],
  pm: ['PM 排期', 'PM 排程', 'PM に依頼', 'Ask PM'],
  queueHint: [
    '系统先在群里回复「收到」。服务空闲时自动执行，忙时排队。',
    '確認後自動執行。服務忙碌時先在群組裡回覆收件，空閒後按順序開始。',
    '確認後に自動実行します。処理中の場合はグループに受付を通知し、空き次第順番に開始します。',
    'Start automatically after approval. If busy, acknowledge in the group and run when the server is free.',
  ],
  todoHint: [
    '系统先在群里回复「收到」，再加入执行人的待办。确认开工前不会执行。',
    '先在群組裡回覆收件，記入執行人的待辦。再次確認前不會執行。',
    'グループに受付を通知し、担当者の ToDo に追加します。再確認まで実行しません。',
    'Acknowledge in the group and add to each assignee’s to-do list. Wait for approval before running.',
  ],
  pmHint: [
    '系统在群里回复「收到」，将任务转入这位 PM 的排期收件箱。可另请 PM 给出建议，确认前不会执行。',
    '先在群組裡回覆收件，送到所選 PM 的排程收件匣。可另請 PM 提供建議，確認前不會執行。',
    'グループに受付を通知し、指定した PM の受信箱に送ります。日程の提案は別途依頼でき、確認まで実行しません。',
    'Acknowledge in the group and send to this PM’s scheduling inbox. Ask for advice separately. Work waits for approval.',
  ],
  noPM: [
    '请先在本群添加一名能接单且未参与本次分工的成员，或选择「先记待办」。',
    '請先在本群組加入一位能接單且未參與本次分工的成員，或選擇「先記待辦」。',
    '今回の担当者以外に、実行可能なメンバーをこのグループに追加するか、ToDo を選択してください。',
    'Add another eligible group member outside this assignment, or choose To-do.',
  ],
  choose: ['选择排期负责人', '選擇排程負責人', '日程調整の担当者を選択', 'Choose a scheduling PM'],
  todoSubmit: ['加入待办', '加入待辦', 'ToDo に追加', 'Add to to-do list'],
  pmSubmit: ['交给 PM 排期', '交給 PM 排程', 'PM に送る', 'Send to PM'],
} as const

export const intakeIcons = { queue: Play, todo: ListTodo, pm: CalendarClock }
export const intakeRoutes: IntakeRoute[] = ['queue', 'todo', 'pm']

function priority(person: Person) {
  if (itRole(person.profile?.title ?? '') === 'pm') return 2
  return person.leads ? 1 : 0
}

export function useIntake(roster: Person[], owners: Person[]) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const tx = (key: keyof typeof labels) => labels[key][{ zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]]
  const [route, setRoute] = useState<IntakeRoute>('queue')
  const [selected, pick] = useState('')
  const assigned = new Set(owners.map(p => p.id))
  const projectPM = roster.find(p => p.projectRole === 'pm')
  const choices = projectPM ? [projectPM].filter(eligible)
    : roster.filter(p => !assigned.has(p.id) && eligible(p)).sort((a, b) => priority(b) - priority(a))
  // Keep an explicit recipient if the roster or workflow changes during review.
  // Never silently send an existing selection to a replacement.
  const pm = choices.find(p => p.id === selected)
  function choose(next: IntakeRoute) {
    if (next === 'pm' && !selected) pick(choices[0]?.id ?? '')
    setRoute(next)
  }
  return {
    route, choices, choose, pm, pick, tx, Icon: intakeIcons[route],
    pmId: route === 'pm' && pm ? pm.id : '',
    valid: route !== 'pm' || !!pm,
    label: route === 'queue' ? t('room.review') : tx(route === 'todo' ? 'todoSubmit' : 'pmSubmit'),
  }
}
