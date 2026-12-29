import type { Task } from './overview'
import type { RoomGroup } from './rooms'
import type { TeamInfo, TeamStatus } from './team'
import type { Snapshot } from './types'

const empty = () => ({ all:0, working:0, waiting:0, review:0, other:0, offline:0 })

export type ProjectTeamCount = { projectId: string; roomId: string; status: TeamStatus; count: number }
export const buckets = ['pending','running','review','accepted','failed','cancelled'] as const
export type Bucket = typeof buckets[number] | ''
export type ProjectTrend = { days: {date:string; created:number; accepted:number}[]; stale:number }
export type ProjectOrder = TeamInfo & {projectId:string; createdAt:number}
export type OrderFilter = { bucket?:Bucket; date?:string; stale?:boolean }
export type Orders = ReturnType<typeof emptyOrders>
export type Activity = ReturnType<typeof empty>
export function orderStage(status: TeamStatus) {
  return status === 'running' || status === 'review' || status === 'accepted' ||
    status === 'failed' || status === 'cancelled' ? status : 'pending'
}
export function acceptance(counts?: Orders) {
  if (!counts || counts.all === counts.cancelled) return '–'
  return Math.round(100 * counts.accepted / (counts.all - counts.cancelled)) + '%'
}

const emptyOrders = () => ({ all:0, pending:0, running:0, review:0, accepted:0, failed:0, cancelled:0 })

export function projectOrders(counts: ProjectTeamCount[], groups: RoomGroup[], projects: Snapshot['projects']) {
  const totals = emptyOrders()
  const byProject = new Map(projects.map(p => [p.id, emptyOrders()]))
  const linked = new Map(groups.map(g => [g.id, g.projectId]))
  for (const { projectId, roomId, status, count } of counts) {
    const row = byProject.get(projectId)
    if (!row || linked.get(roomId) !== projectId) continue
    const key = orderStage(status)
    row.all += count
    totals.all += count
    row[key] += count
    totals[key] += count
  }
  return { byProject, totals }
}

// The unit here is one configured agent. Group orders are separate records:
// a workflow may assign several stages to the same person.
export function projectOverview(snapshot: Snapshot, tasks: Task[], groups: RoomGroup[]) {
  const totals = empty()
  const rows = snapshot.projects.map((project, i) => ({
    project, tone:i%5, counts:empty(), groups:[] as RoomGroup[], workspaces:0,
    terms:[project.name, project.description],
  }))
  const byProject = new Map(rows.map(row => [row.project.id, row]))
  for (const group of groups) {
    const row = group.projectId && byProject.get(group.projectId)
    if (row) { row.groups.push(group); row.terms.push(group.name) }
  }
  for (const ws of snapshot.workspaces) {
    const row = byProject.get(ws.projectId)
    if (!row) continue
    row.workspaces++
    row.terms.push(ws.name, ws.remotePath)
  }
  for (const task of tasks) {
    const row = byProject.get(task.project.id)
    if (!row) continue
    row.terms.push(task.agent.name, task.cli)
    const state = task.disconnected ? 'offline' : task.state
    row.counts.all++
    totals.all++
    row.counts[state]++
    totals[state]++
  }
  return { rows, totals }
}
