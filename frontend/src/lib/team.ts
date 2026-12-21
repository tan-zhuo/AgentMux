import type { Task } from './overview'

export type TeamMode = 'parallel' | 'pipeline' | 'review'
export type TeamStatus = 'draft' | 'running' | 'review' | 'accepted' | 'failed' | 'cancelled'
export type TaskStatus = 'pending' | 'running' | 'done' | 'failed' | 'blocked' | 'cancelled'
export interface TeamMember { agentId: string; role: string }
export interface TeamRequest {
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
  return ['local', 'ssh'].includes(task.host.kind)
    && ['claude', 'gemini', 'codex'].includes(task.agent.command.trim())
    && task.workspace.remotePath.startsWith('/')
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

export function canPlan(req: TeamRequest, available: Task[]) {
  const ids = new Set(req.members.map((m) => m.agentId))
  return !!req.goal.trim() && ids.size === req.members.length && ids.size >= 2 && ids.size <= 12
    && (['manual', 'ollama'].includes(req.planner) || ids.has(req.planner))
    && req.members.every((m) => available.some((a) => a.agent.id === m.agentId))
}
