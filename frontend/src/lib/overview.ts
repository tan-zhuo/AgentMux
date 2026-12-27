import type { Agent, ConnStatus, Project, Server, Snapshot, Workspace } from './types'

export type TaskState = 'waiting' | 'working' | 'review' | 'other'
export interface Task {
  agent: Agent
  project: Project
  workspace: Workspace
  host: Server
  cli: string
  state: TaskState
  disconnected: boolean
}

export interface Filters {
  query: string
  project: string
  workspace?: string
  host: string
  cli: string
  state: TaskState | 'all'
}

export const allTasks: Filters = { query: '', project: '', host: '', cli: '', state: 'all' }

// A removed host or project must not keep filtering the list behind a
// picker that now reads "All". Keep valid filters and the user's search.
export function validFilters(filters: Filters, snapshot: Snapshot, tasks: Task[]): Filters {
  const project = filters.project && snapshot.projects.some(p => p.id === filters.project) ? filters.project : ''
  const host = filters.host && snapshot.servers.some(s => s.id === filters.host) ? filters.host : ''
  const cli = filters.cli && tasks.some(t => t.cli === filters.cli) ? filters.cli : ''
  const workspace = filters.workspace && snapshot.workspaces.some(w => w.id === filters.workspace
    && (!project || w.projectId === project) && (!host || w.serverId === host)) ? filters.workspace : undefined
  if (workspace === filters.workspace && host === filters.host && project === filters.project && cli === filters.cli) return filters
  const next = { ...filters, host, project, cli }
  if (!workspace) delete next.workspace
  return next
}

// 'input' attention is an unread flag. Acknowledging it does not answer the
// question, and a stale flag after a disconnect isn't a live prompt either.
export function taskState(agent: Agent): TaskState {
  if (agent.status === 'running') {
    if (agent.activity === 'input') return 'waiting'
    if (agent.activity === 'working') return 'working'
  }
  if (agent.attention === 'done') return 'review'
  return 'other'
}

const cliNames = new Map([
  ['claude', 'Claude Code'], ['codex', 'Codex'], ['gemini', 'Gemini'], ['grok', 'Grok'],
  ['opencode', 'OpenCode'], ['aider', 'Aider'], ['cursor-agent', 'Cursor CLI'],
])

// Show the executable, never command arguments or environment values.
export function cliName(command: string): string {
  const executable = command.trim().match(/^(?:"([^"]+)"|'([^']+)'|(\S+))/)
  if (!executable || executable[0].includes('=')) return ''
  const binary = (executable[1] || executable[2] || executable[3]).split(/[\\/]/).pop() ?? ''
  const name = binary.replace(/\.(exe|cmd|bat)$/i, '')
  return cliNames.get(name.toLowerCase()) ?? name
}

export function collectTasks(snapshot: Snapshot, connections: Record<string, ConnStatus>): Task[] {
  const projects = new Map(snapshot.projects.map((p) => [p.id, p]))
  const workspaces = new Map(snapshot.workspaces.map((w) => [w.id, w]))
  const servers = new Map(snapshot.servers.map((s) => [s.id, s]))
  const tasks: Task[] = []
  for (const agent of snapshot.agents) {
    const workspace = workspaces.get(agent.workspaceId)
    if (!workspace) continue
    const project = projects.get(workspace.projectId)
    const host = servers.get(workspace.serverId)
    if (!project || !host) continue
    // Only connected hosts are polled. Cached prompts on offline machines
    // should not be presented as if the user could still answer them.
    const disconnected = !connections[host.id]?.connected
    tasks.push({
      agent, project, workspace, host, disconnected, cli: cliName(agent.command),
      state: disconnected ? 'other' : taskState(agent),
    })
  }
  return tasks
}

export function filterTasks(tasks: Task[], filters: Filters) {
  const query = filters.query.trim().toLowerCase()
  const counts = { all: 0, waiting: 0, working: 0, review: 0, other: 0 }
  const groups = new Map<string, Task[]>()
  const waiting: Task[] = []
  for (const task of tasks) {
    const { project, workspace, agent, host, state, cli } = task
    if (filters.project && filters.project !== project.id) continue
    if (filters.host && filters.host !== host.id) continue
    if (filters.workspace && filters.workspace !== workspace.id) continue
    if (filters.cli && filters.cli !== cli) continue
    if (query && ![project.name, workspace.name, workspace.remotePath, agent.name,
      agent.tmuxSession, host.name, host.host, cli].some((s) => s?.toLowerCase().includes(query))) continue

    // Keep sibling status counts meaningful when one of them is selected.
    counts.all++
    counts[state]++
    if (filters.state !== 'all' && filters.state !== state) continue
    if (state === 'waiting') waiting.push(task)
    const group = groups.get(project.id)
    if (group) group.push(task)
    else groups.set(project.id, [task])
  }
  waiting.sort((a, b) => (a.agent.waitingSince ?? Infinity) - (b.agent.waitingSince ?? Infinity))
  return { counts, groups, waiting }
}

/** On phones the oldest prompts get a shortcut above the project list.
 * Don't repeat those rows, drop any extra prompts or hide search behind a
 * long inbox. A status filter always shows the complete grouped result. */
export function phoneTasks(tasks: Task[], filters: Filters) {
  const { counts, groups, waiting } = filterTasks(tasks, filters)
  const queue = filters.state === 'all' ? waiting.slice(0, 3) : []
  const remaining = new Map<string, Task[]>()
  for (const [id, list] of groups) {
    const rest = queue.length ? list.filter(task => !queue.includes(task)) : list
    if (rest.length) remaining.set(id, rest)
  }
  return { counts, waiting, queue, remaining }
}

/** Desktop only lists each agent once. Keep the full reply queue ordered
 * independently from project pinning or collapsing. */
export function desktopTasks(tasks: Task[], filters: Filters, selection?: string) {
  const { counts, groups, waiting } = filterTasks(tasks, filters)
  const remaining = new Map<string, Task[]>()
  for (const [id, list] of groups) {
    const rest = list.filter(task => task.state !== 'waiting')
    if (rest.length) remaining.set(id, rest)
  }
  // Before the user picks a task, prefer the oldest live prompt. The
  // initial snapshot can arrive before the host connection states.
  const selectedTask = selection ? tasks.find(task => task.agent.id === selection
    && groups.get(task.project.id)?.includes(task)) : undefined
  return { counts, waiting, remaining, selectedTask }
}
