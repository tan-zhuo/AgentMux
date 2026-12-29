import type { Delivery } from './delivery'
import type { Task } from './overview'
import type { TFunc } from './i18n'

export type TeamMode = 'parallel' | 'pipeline' | 'review'
export type IntakeRoute = 'queue' | 'todo' | 'pm'
export interface TeamIntake {
  route: IntakeRoute
  waited?: boolean
  atMs: number
  pmId?: string
  pmName?: string
  pmSkill?: string
  pmHost?: string
  pmPath?: string
  pmCli?: string
  advice?: string
  adviceAtMs?: number
  scheduledAtMs?: number
  dueAtMs?: number
  problem?: 'restart' | 'disabled' | 'changed'
  problemAtMs?: number
  cancelledAtMs?: number
}
export type TeamStatus = 'todo' | 'queued' | 'scheduling' | 'scheduled' | 'draft' | 'running' | 'review' | 'accepted' | 'failed' | 'cancelled'
export type TaskStatus = 'pending' | 'running' | 'done' | 'failed' | 'blocked' | 'cancelled'
export interface TeamMember {
  skillStamp?: string
  files?: Record<string, number>
  lookup?: boolean
  projectDocs?: Record<string, number>
  agentId: string
  role: string
  projectId?: string
  workspaceId?: string
  serverId?: string
}
export interface HandoffRule {
  from: number
  mode: 'direct' | 'clarify' | 'confirm' | 'review'
  rounds?: number
  criteria?: string
  reviewerId?: string
}
export interface ReturnRule { to: number; limit: number; criteria?: string }
export interface HandoffTurn {
  from: number
  to: number
  kind: 'restate' | 'correct' | 'confirm' | 'approve' | 'dispute' | 'blocked'
  text: string
  round: number
  atMs: number
  source: number
  sourceAttempt: number
}
export interface WorkflowSpec {
  name: string
  rules: string
  clarify?: boolean
  maxQuestions?: number
  maxRepairs?: number
  steps: { name: string; gate: boolean; repairTo?: number[]; departmentId?: string; handoffs?: HandoffRule[]; returnRules?: ReturnRule[] }[]
}
export interface TeamRequest {
  workflow?: WorkflowSpec
  roomId?: string
  directoryRevision?: number
  assignments?: Assignment[]
  goal: string
  planner: string
  mode: TeamMode
  git: boolean
  members: TeamMember[]
}

export interface Assignment {
  instruction: string
  dependsOn: number[]
  readOnly: boolean
}

export interface RoomReplyRef { stage?: number; runId: string; agentId: string; attempt: number }
export interface RoomChatRequest {
  roomId: string
  directoryRevision: number
  goal: string
  member: TeamMember
  hostName: string
  path: string
  cli: string
  replyTo?: RoomReplyRef
}

export interface Clarification { step: number; question: string; answer: string; questionAtMs?: number; answerAtMs?: number }
export interface Attempt {
  sources?: {id: string; version: number; number: number}[]
  dialogue?: HandoffTurn[]
  exchange?: Clarification
  exchanges?: Clarification[]
  repair?: { step: number; round: number; attempt: number }
  result: string
  error: string
  worktree: string
  attempt?: number
  endedAtMs?: number
  status?: TaskStatus
}
export interface TeamTask extends TeamMember, Assignment, Attempt {
  stage?: number
  activeStep?: number
  agentName: string
  hostName: string
  path: string
  cli: string
  status: TaskStatus
  attempt: number
  feedback: string
  patchBytes: number
  startedAt: number
  endedAt: number
  previous: Attempt[] | null
}

export interface TeamInfo {
  chat?: boolean
  roomId?: string
  id: string
  revision: number
  status: TeamStatus
  goal: string
  updatedAt: number
}

export interface TeamRun extends TeamInfo {
  delivery?: Delivery
  intake?: TeamIntake
  workflow?: WorkflowSpec
  replyTo?: RoomReplyRef & { author: string; text: string }
  mode: TeamMode
  planner: string
  git: boolean
  base: string
  tasks: TeamTask[]
}

export function awaitingWork(run: TeamRun) {
  return !!run.intake && ['queued', 'todo', 'scheduling', 'scheduled'].includes(run.status)
}

export function attemptExchanges(attempt: Attempt) {
  return attempt.exchanges?.length ? attempt.exchanges : attempt.exchange ? [attempt.exchange] : []
}

export function workflowFailure(reason: string, t: TFunc) {
  if (reason.includes('room: project_mismatch')) return t('room.projectMismatch')
  if (reason === 'team: interrupted') return t('team.interrupted')
  if (reason === 'team: not_started') return t('team.notStarted')
  if (reason === 'knowledge: invalid_query') return t('room.badQuery')
  if (reason === 'knowledge: context_full') return t('room.noSpace')
  if (reason?.includes('knowledge: changed')) return t('room.filesChanged')
  if (reason === 'workflow return limit reached for this connection') return t('room.wReturnLimit')
  const handoff = reason?.match(/^handoff failed: (#\d+ → #\d+): (.+)$/)
  if (handoff) {
    const messages = new Map([
      ['confirmation limit reached without agreement', t('room.wNoAgreement')],
      ['reviewer disputed the handoff', t('room.wDisputed')],
      ['a participant reported a blocker', t('room.wBlockedTurn')],
      ['invalid handoff response or reference', t('room.wInvalidTurn')],
      ['private content in handoff message', t('room.wPrivateTurn')],
      ['source report is empty or truncated', t('room.wIncompleteReport')],
    ])
    const detail = handoff[2].includes('target changed') ? t('desk.targetChanged') : messages.get(handoff[2])
    return handoff[1] + ' · ' + (detail || handoff[2])
  }
  if (reason?.startsWith('workflow review requires')) return t('room.wGateFailed')
  if (reason === 'workflow automatic repair limit reached') return t('room.wRepairLimit')
  if (reason === 'workflow question limit reached') return t('room.wQuestionLimit')
  if (reason === 'handoff answer exceeds 2000 characters') return t('room.wLongAnswer')
  if (reason === 'duplicate handoff question') return t('room.wQuestionRepeated')
  return reason
}

// A workflow worker yields to a direct predecessor during a clarification.
// No second worker is active on the asking host until the answer returns.
export function executingAgent(run: TeamRun, task: TeamTask) {
  if (task.activeStep) return run.tasks[task.activeStep - 1]?.agentId ?? task.agentId
  if (task.exchange && !task.exchange.answer) return run.tasks[task.exchange.step - 1]?.agentId ?? task.agentId
  return task.agentId
}

export function eligible(task: Task) {
  if ('roomProject' in task && task.roomProject && task.roomProject !== task.project.id) return false
  const dir = task.workspace.remotePath.replace(/\/+$/, '')
  return ['local', 'ssh'].includes(task.host.kind)
    && ['claude', 'gemini', 'codex'].includes(task.agent.command.trim())
    && dir.startsWith('/') && !dir.includes('//')
    && !/[\r\n]/.test(dir) && !dir.includes(String.fromCharCode(0))
    && !dir.split('/').some(part => part === '..' || part === '.')
}

export function reuseTeam(run: TeamRun): TeamRequest {
  return {
    goal: run.goal, mode: run.mode, git: run.git, planner: run.planner,
    members: run.tasks.map(({ agentId, role }) => ({ agentId, role })),
  }
}

export function assignment({ instruction, dependsOn, readOnly }: TeamTask): Assignment {
  return { instruction, dependsOn, readOnly }
}

export type AssignmentDrafts = ReadonlyMap<string, { revision: number; assignments: Assignment[] }>

// Instructions and permissions apply to a specific plan. A newer revision
// must never inherit edits meant for the previous assignment list.
export function assignmentsFor(run: TeamRun, drafts: AssignmentDrafts): Assignment[] {
  const draft = drafts.get(run.id)
  return run.status === 'draft' && draft?.revision === run.revision
    ? draft.assignments
    : run.tasks.map(assignment)
}

export function canPlan(req: TeamRequest, available: Task[]) {
  const ids = new Set(req.members.map((m) => m.agentId))
  return !!req.goal.trim() && ids.size === req.members.length && ids.size >= 2 && ids.size <= 12
    && (['manual', 'ollama'].includes(req.planner) || ids.has(req.planner))
    && req.members.every((m) => available.some((a) => a.agent.id === m.agentId))
}

export function initialTeam(choices: Task[], projectId?: string, agentId?: string): TeamRequest {
  // With no project filter, only preselect when the choice is unambiguous.
  const anchor = choices.find(a => a.agent.id === agentId && (!projectId || a.project.id === projectId))
  const project = projectId || anchor?.project.id
  const same = project ? choices.filter(a => a.project.id === project)
    : choices.every(a => a.project.id === choices[0].project.id) ? choices : []
  // An unsupported entry must not silently target another agent. A large
  // project still preselects its entry, leaving the other seats to the user.
  const shortlist = same.length <= 3 ? same : []
  const selected = !agentId ? shortlist : anchor ? [anchor, ...shortlist.filter(a => a !== anchor)] : []
  const members = selected.map(a => ({ agentId: a.agent.id, role: '' }))
  while (members.length < 2) members.push({ agentId: '', role: '' })
  return { goal: '', mode: 'review', planner: members[0].agentId || 'manual', git: false, members }
}

// The backend resets the selected task and its transitive dependants. IDs
// are 1-based and may only refer to earlier tasks.
export function retryNumbers(tasks: Pick<Assignment, 'dependsOn'>[], number: number) {
  const selected = new Set<number>([number])
  tasks.forEach((task, i) => {
    if (task.dependsOn.some(d => selected.has(d))) selected.add(i + 1)
  })
  return [...selected]
}

// A retry may reach an earlier writer via an approved QA return. Include
// these conditional targets in the permission confirmation as well.
export function possibleReturns(run: TeamRun, numbers: number[], left: number) {
  const selected = new Set(numbers)
  const targets: number[] = []
  for (let i = 0; i < left; i++) {
    const before = selected.size
    for (const n of [...selected]) {
      for (const destination of run.workflow?.steps[n - 1].repairTo ?? []) {
        for (const s of retryNumbers(run.tasks, destination)) {
          if (!selected.has(s)) targets.push(s)
          selected.add(s)
        }
      }
    }
    if (selected.size === before) break
  }
  return targets.sort((a, b) => a - b)
}

// The mode describes a preset only. Editing the dependency links can remove
// the review entirely, so don't label an independent result a joint summary.
export function hasReview(mode: TeamMode, assignments: Assignment[]) {
  const last = assignments.at(-1)
  return mode === 'review' && assignments.length > 1 && last?.dependsOn.length === assignments.length - 1
}

export function sharedWorkspace(selected: (Task | undefined)[]) {
  const seen = new Set<string>()
  for (const task of selected) {
    if (!task) continue
    const key = JSON.stringify([task.host.id, task.workspace.remotePath.replace(/\/+$/, '')])
    if (seen.has(key)) return true
    seen.add(key)
  }
  return false
}
