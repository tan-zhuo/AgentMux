import type { Task } from './overview'

export type TeamMode = 'parallel' | 'pipeline' | 'review'
export type TeamStatus = 'draft' | 'running' | 'review' | 'accepted' | 'failed' | 'cancelled'
export type TaskStatus = 'pending' | 'running' | 'done' | 'failed' | 'blocked' | 'cancelled'
export interface TeamMember {
  agentId: string
  role: string
  projectId?: string
  workspaceId?: string
  serverId?: string
}
export interface TeamRequest {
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

export interface Attempt { result: string; error: string; worktree: string }
export interface TeamTask extends TeamMember, Assignment, Attempt {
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
  roomId?: string
  id: string
  revision: number
  status: TeamStatus
  goal: string
  updatedAt: number
}

export interface TeamRun extends TeamInfo {
  mode: TeamMode
  planner: string
  git: boolean
  base: string
  tasks: TeamTask[]
}

export function eligible(task: Task) {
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
