import type { RoomMessage } from './rooms'
import { awaitingWork, attemptExchanges, type HandoffTurn, type RoomReplyRef, type TeamRun, type TeamTask } from './team.ts'

export type PublicTurn = Omit<HandoffTurn, 'kind'> & { kind: HandoffTurn['kind'] | 'question' | 'answer' }

export interface IntakeItem {
  key: string
  at: number
  kind: 'intake'
  event: 'received' | 'advice' | 'scheduled' | 'problem' | 'cancelled'
  openAgenda?: boolean
  message: RoomMessage
  run: TeamRun
  intake: NonNullable<TeamRun['intake']>
}

export type ConversationItem =
  | IntakeItem
  | { key: string; at: number; kind: 'delivery'; run: TeamRun; event: import('./delivery').DeliveryEvent; latest: boolean }
  | { key: string; at: number; kind: 'post'; message: RoomMessage; run?: TeamRun }
  | { key: string; at: number; kind: 'dialogue'; run: TeamRun; task: TeamTask; turn: PublicTurn; earlier: boolean }
  | { key: string; at: number; kind: 'answer'; message: RoomMessage; run: TeamRun; task: TeamTask; earlier: boolean; isAttempt: boolean }

export function replyKey(ref: RoomReplyRef) {
  return [ref.runId, ref.agentId, ref.attempt].join('/') + (ref.stage ? '/step/' + ref.stage : '')
}

// These are public messages recorded by the coordinator. Never reconstruct
// dialogue from report text or represent an unrecorded response as a receipt.
function publicTurns(run: TeamRun, task: TeamTask) {
  if (!run.workflow || !task.stage || !task.attempt) return []
  const key = replyKey({ runId: run.id, agentId: task.agentId, attempt: task.attempt, stage: task.stage })
  const turns: { key: string; turn: PublicTurn }[] = []
  const append = (suffix: string, turn: PublicTurn) => {
    if (turn.text && run.tasks[turn.from - 1] && run.tasks[turn.to - 1] && task.dependsOn?.includes(turn.source)) {
      turns.push({ key: key + '/' + suffix, turn })
    }
  }
  task.dialogue?.forEach((turn, index) => append('turn/' + index, turn))
  const rounds = new Map<number, number>()
  for (const [i, exchange] of attemptExchanges(task).entries()) {
    const source = exchange.step
    const round = (rounds.get(source) ?? 0) + 1
    rounds.set(source, round)
    // Older questions do not identify an upstream attempt or exact time.
    const pair = { source, round, sourceAttempt: 0 }
    append('question/' + i, { ...pair, kind: 'question', from: task.stage, to: source,
      atMs: exchange.questionAtMs || 0, text: exchange.question })
    append('answer/' + i, { ...pair, kind: 'answer', from: source, to: task.stage,
      atMs: exchange.answerAtMs || 0, text: exchange.answer })
  }
  return turns
}

// Receipts are run-level facts. Even a workflow with repeated assignees or
// retries has only one intake. No receipt counts as an answer or a handoff.
function intakeItems(run: TeamRun, message: RoomMessage) {
  const rows: IntakeItem[] = []
  const intake = run.intake
  if (!intake || run.chat || !run.tasks.length || !(intake.atMs > 0)) return rows
  const add = (event: IntakeItem['event'], at?: number) => {
    if (at && at > 0) rows.push({
      kind: 'intake', event, message, run, intake, at: Math.max(message.createdAt, intake.atMs, at),
      key: 'intake/' + run.id + '/' + event + '/' + at,
    })
  }
  add('received', intake.atMs)
  if (intake.route === 'pm' && intake.pmId && intake.advice?.trim()) add('advice', intake.adviceAtMs)
  add('scheduled', intake.scheduledAtMs)
  if (intake.problem) add('problem', intake.problemAtMs)
  add('cancelled', intake.cancelledAtMs)
  // Only the latest update offers a shortcut while work is on the agenda.
  const latest = rows.at(-1)
  if (latest && !intake.cancelledAtMs && awaitingWork(run)) {
    latest.openAgenda = true
  }
  return rows
}

// A worker can finish after a newer user message. Keep that actual ordering
// on reload and never turn an in-flight reply into an extra transcript row.
export function conversationItems(messages: RoomMessage[], runs: Map<string, TeamRun>) {
  const items: ConversationItem[] = []
  for (const message of messages) {
    const found = runs.get(message.runId)
    const run = found?.roomId === message.roomId && found?.id === message.runId ? found : undefined
    const start = message.createdAt
    items.push({ key: 'post/' + message.id, at: start, kind: 'post', message, run })
    if (!run || run.status === 'draft') continue
    if (run.delivery) {
      run.delivery.events.forEach((event, i, rows) => items.push({
        key: 'delivery/' + run.id + '/' + i, kind: 'delivery', run, event, at: Math.max(start, event.at), latest: i === rows.length - 1,
      }))
      continue
    }
    const receipts = intakeItems(run, message)
    items.push(...receipts)
    const received = receipts.reduce((at, r) => Math.max(at, r.at), start)
    // A task can hand a defect back to an earlier step within the same second.
    // Keep its active typing indicator after the report that triggered it.
    const latest = run.tasks.reduce((at, t) => Math.max(at, t.endedAtMs || 0, t.previous?.at(-1)?.endedAtMs || 0), received)
    for (const task of run.tasks) {
      const key = (attempt: number) => replyKey({ runId: run.id, agentId: task.agentId, attempt, stage: task.stage })
      const showTurns = (attempt: TeamTask, earlier: boolean, anchor: number) => {
        let at = anchor
        for (const entry of publicTurns(run, attempt)) {
          const time = Math.max(start, entry.turn.atMs || anchor)
          items.push({ ...entry, at: time, kind: 'dialogue', run, task: attempt, earlier })
          at = Math.max(at, time)
        }
        return at
      }
      for (const old of task.previous ?? []) {
        // Legacy records have no time or attempt. They remain in task details.
        if (!old.attempt || !old.endedAtMs) continue
        // Older cancelled attempts can have neither an answer nor an error.
        const prior: TeamTask = { ...task, ...old, attempt: old.attempt, activeStep: undefined, sources: old.sources, dialogue: old.dialogue,
          exchange: old.exchange, exchanges: old.exchanges, repair: old.repair,
          status: old.status || (old.error ? 'failed' : old.result ? 'done' : 'cancelled') }
        const at = showTurns(prior, true, Math.max(start, old.endedAtMs))
        items.push({ key: key(old.attempt), at, kind: 'answer', message, run, task: prior, earlier: true, isAttempt: true })
      }
      // Pending dependencies are described on the progress tab. Only show
      // the member as typing after the scheduler has started that worker.
      if (task.status === 'pending') continue
      // Withdrawing an unstarted order is a single system update. No member
      // actually ran, so don't render a wall of cancelled worker responses.
      if (run.intake?.cancelledAtMs && task.status === 'cancelled' && !task.attempt) continue
      const ended = task.endedAtMs || task.endedAt * 1000
      const anchor = ended || (task.status === 'running' ? Math.max(latest + 1, task.startedAt * 1000) : run.updatedAt)
      // Retrying an upstream task leaves downstream attempt numbers untouched until
      // those workers start. A skipped worker must not take the old reply's ID.
      const isAttempt = task.attempt > 0 && (task.status === 'running' || (task.status !== 'blocked' && ended > 0))
      const id = key(task.attempt)
      const at = isAttempt ? showTurns(task, false, Math.max(start, anchor)) : Math.max(start, anchor)
      items.push({ key: isAttempt ? id : id + '/state', at, kind: 'answer',
        message, run, task, earlier: false, isAttempt })
    }
  }
  return items.sort((a, b) => a.at - b.at)
}

export function replyState(ref: RoomReplyRef, run?: TeamRun) {
  const task = run?.tasks.find(t => t.agentId === ref.agentId && (ref.stage || 0) === (t.stage || 0))
  if (!run || run.id !== ref.runId || !task) return { state: 'missing' } as const
  if (run.status === 'running' && task.attempt <= ref.attempt && ['pending', 'running'].includes(task.status)) {
    return { state: 'waiting' } as const
  }
  if (task.status !== 'done' || task.attempt !== ref.attempt || !task.result?.trim()) {
    return { state: 'missing' } as const
  }
  return { state: 'ready', text: task.result.trim() } as const
}

export type InboxState = 'pending' | 'confirmed' | 'attention' | 'other'
export interface InboxRow {
  key: string
  target: string
  state: InboxState
  detail: 'pending' | 'confirming' | 'clarifying' | 'confirmed' | 'approved' | 'reviewing' |
    'dispute' | 'blocked' | 'incomplete' | 'answered' | 'direct'
  source: TeamTask
  receiver: TeamTask
  reviewerId?: string
  latest?: PublicTurn
  run: TeamRun
}

// One row per individual link in the current attempt. A downstream CLI
// returning text is not an acknowledgement. A supervisor can only approve
// an already confirmed handoff, and a retried report needs fresh evidence.
function receipt(run: TeamRun, source: TeamTask, receiver: TeamTask, turns: PublicTurn[]): Pick<InboxRow, 'state' | 'detail'> {
  const rule = run.workflow!.steps[receiver.stage! - 1].handoffs?.find(h => h.from === source.stage)
  const last = turns.at(-1)
  if (last?.kind === 'blocked' || last?.kind === 'dispute') return { state: 'attention', detail: last.kind }
  const check = last?.kind === 'approve' ? turns.at(-2) : last
  const readback = last?.kind === 'approve' ? turns.at(-3) : turns.at(-2)
  const confirmed = check?.kind === 'confirm' && check.from === source.stage && check.to === receiver.stage &&
    readback?.kind === 'restate' && readback.from === receiver.stage && readback.to === source.stage &&
    check.sourceAttempt === source.attempt && readback.sourceAttempt === source.attempt && readback.round === check.round
  const stopped = [source, receiver].some(task => ['blocked', 'failed', 'cancelled'].includes(task.status))
  if (rule?.mode === 'confirm' || rule?.mode === 'review') {
    if (confirmed && source.status === 'done') {
      if (rule.mode === 'confirm' && last === check) return { state: 'confirmed', detail: 'confirmed' }
      if (rule.mode === 'review' && last?.kind === 'approve' && last.round === check.round && last.to === receiver.stage &&
        last.sourceAttempt === source.attempt && rule.reviewerId &&
        run.tasks[last.from - 1]?.agentId === rule.reviewerId) return { state: 'confirmed', detail: 'approved' }
    }
    if (stopped || receiver.status === 'done') return { state: 'attention', detail: 'incomplete' }
    return { state: 'pending', detail: confirmed ? 'reviewing' : receiver.status === 'pending' ? 'pending' : 'confirming' }
  }
  if (stopped) return { state: 'attention', detail: 'blocked' }
  if (last?.kind === 'answer') return { state: 'other', detail: 'answered' }
  if (last?.kind === 'question') return { state: 'pending', detail: 'clarifying' }
  if (receiver.status === 'done') return { state: 'other', detail: 'direct' }
  return { state: 'pending', detail: 'pending' }
}

export function handoffInbox(messages: RoomMessage[], runs: Map<string, TeamRun>, focus: string[] = []) {
  const rows: InboxRow[] = []
  for (const message of messages) {
    const run = runs.get(message.runId)
    if (run?.roomId !== message.roomId || !run?.workflow || run.status === 'draft') continue
    // A queued, held or withdrawn order has not produced a handoff yet.
    if (run.intake && !run.tasks.some(task => task.attempt > 0)) continue
    for (const receiver of run.tasks) {
      if (!receiver.stage || !run.workflow.steps[receiver.stage - 1]) continue
      const entries = publicTurns(run, receiver)
      for (const step of receiver.dependsOn ?? []) {
        const source = run.tasks[step - 1]
        if (!source?.stage) continue
        const reviewerId = run.workflow.steps[receiver.stage - 1].handoffs?.find(h => h.from === step)?.reviewerId
        if (focus.length && !focus.some(id => id === source.agentId || id === receiver.agentId || id === reviewerId)) continue
        const pair = entries.filter(e => e.turn.source === step)
        const latest = pair.at(-1)
        const id = replyKey({ runId: run.id, agentId: source.agentId, stage: source.stage, attempt: source.attempt })
        const target = latest ? 'rw-' + latest.key : source.status === 'done' ? 'rw-answer-' + id : 'rw-post/' + message.id
        rows.push({ key: [run.id, step, receiver.stage].join('/'), source, receiver, reviewerId, target, run,
          latest: latest?.turn, ...receipt(run, source, receiver, pair.map(e => e.turn)) })
      }
    }
  }
  return rows
}
