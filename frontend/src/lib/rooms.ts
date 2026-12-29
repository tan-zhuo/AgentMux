import type { LibraryFile } from './libraryFiles'
import { codeSpans } from './chatCode.ts'
import { employeeCode } from './staff.ts'
import { itRoles, type ITRole } from './itRoles.ts'
import type { Task } from './overview'
import type { Assignment } from './team'

export interface RoomProfile {
  agentId: string
  nickname: string
  avatar: string
  departmentId: string
  managerId: string
  title: string
  duty: string
  skillIds: string[]
  memoryIds: string[]
}
export interface RoleSkill {
  role: ITRole
  id: string
  name: string
  trigger: string
  steps: string[]
  constraints: string[]
  sources: string[]
}
export interface RoomCapacityRow {
  agentId: string
  active: number
  assigned: number
  scheduled: number
  forPM: number
  roomDone: number
  roomOpen: number
  roomBlocked: number
  roomReview: number
}
// Workload counts cover all groups. Only the current group's unresolved
// jobs may include their title, timing, individual stage or blocker.
export interface WorkboardItem {
  forPM: boolean
  runId: string
  goal: string
  status: string
  state: 'active' | 'waiting' | 'blocked' | 'review' | 'done'
  reason: 'running' | 'handoff' | 'dependency' | 'queued' | 'todo' | 'scheduling' | 'scheduled' |
    'overdue' | 'schedule_failed' | 'failed' | 'upstream_failed' | 'ci_failed' | 'ci_missing' |
    'ci_pending' | 'changes' | 'repair' | 'review' | 'acceptance' | 'finished'
  phase: string
  ci: string
  round: number
  updatedAt: number
  dueAtMs: number
  done: number
  total: number
}
export interface WorkboardRow extends RoomCapacityRow {
  name: string
  provider: string
  waiting: number
  load: number
  blocked: number
  overdue: number
  items: WorkboardItem[]
}
export interface RoomGroup {
  projectId?: string
  roles?: Partial<Record<ITRole, string[]>>
  roleSkills?: Partial<Record<ITRole, string>>
  id: string
  name: string
  topic: string
  leaderId: string
  memberIds: string[]
}
export interface RoomDepartment { id: string; name: string; parentId: string }
export interface RoomKnowledge {
  projectId?: string
  version?: number
  editedAt?: number
  history?: RoomKnowledge[]
  id: string
  title: string
  body: string
  departmentId: string
  enabled: boolean
}
export interface RoomDirectory {
  files?: LibraryFile[]
  // Separate array so an older client can never treat a project document as company knowledge.
  projectKnowledge?: RoomKnowledge[]
  knowledge?: RoomKnowledge[]
  revision: number
  profiles: RoomProfile[]
  groups: RoomGroup[]
  departments: RoomDepartment[]
}
export interface RoomReaction { stage?: number; agentId?: string; attempt?: number; emoji: string }
export interface RoomAttachment { id: string; name: string; size: number; mime: string }
export interface RoomMessage {
  attachments?: RoomAttachment[]
  assistant?: { setupRoom?:string; setupId?:string; id:string; name:string; role:import('./itRoles').ITRole|'assistant'; avatar?:string; joined?:string[]; joinedIds?:string[] }
  sticker?: string
  reactions?: RoomReaction[]
  reactionRevision?: number
  id: number
  roomId: string
  text: string
  runId: string
  runRevision?: number
  createdAt: number
}
export const emptyDirectory: RoomDirectory = { revision: 0, profiles: [], groups: [], departments: [] }

export function newRoomId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const a = crypto.getRandomValues(new Uint8Array(16))
  a[6] = 0x40 | (a[6] & 15)
  a[8] = 0x80 | (a[8] & 63)
  return Array.from(a, (n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0')).join('')
}

export interface Person extends Task {
  projectRole?: ITRole
  roleSkill?: string
  roomProject?: string
  id: string
  name: string
  profile?: RoomProfile
  department: string
  files: LibraryFile[]
  knowledge: RoomKnowledge[]
  leads: boolean
}

export function knowledgeLabel(doc: RoomKnowledge) {
  return doc.projectId ? doc.title + ' · v' + doc.version : doc.title
}

export function fileApproval(p: Person, lookup: boolean) {
  return { files: Object.fromEntries(p.files.map(f => [f.id, f.version])), lookup: lookup && !!p.files.length }
}

export function approvedFiles(p: Person, m: {files?: Record<string, number>; lookup?: boolean}, lookup: boolean) {
  return !!m.lookup === (lookup && !!p.files.length) && p.files.length === Object.keys(m.files ?? {}).length &&
    p.files.every(f => m.files?.[f.id] === f.version)
}

export function projectDocumentVersions(person: Person): Record<string, number> {
  return Object.fromEntries(person.knowledge.filter(d => d.projectId).map(d => [d.id, d.version ?? 0]))
}

export function workflowBindings(group?: RoomGroup) {
  return Object.fromEntries(itRoles.flatMap(role => {
    const ids = group?.roles?.[role]
    return ids?.length ? [[role, ids.length === 1 ? ids[0] : '']] : []
  }))
}

export function participants(tasks: Task[], directory: RoomDirectory, roomId: string): Person[] {
  const group = directory.groups.find(g => g.id === roomId)
  const ids = new Set(group?.memberIds)
  const profiles = new Map(directory.profiles.map(p => [p.agentId, p]))
  const departments = new Map(directory.departments.map(d => [d.id, d.name]))
  const heads = new Set([...directory.groups.map(g => g.leaderId), ...directory.profiles.map(p => p.managerId)])
  return tasks.filter(a => roomId === 'all' || ids.has(a.agent.id)).map(a => {
    const id = a.agent.id
    const profile = profiles.get(id)
    const role = Object.entries(group?.roles ?? {}).find(([, members]) => members.includes(id))?.[0] as ITRole | undefined
    return {
      ...(group?.projectId ? {roomProject: group.projectId} : {}),
      ...(role ? { projectRole: role, roleSkill: group?.roleSkills?.[role] } : {}),
      ...a, id, profile, name: profile?.nickname || a.agent.name,
      department: departments.get(profile?.departmentId ?? '') ?? '',
      files: (directory.files ?? []).filter(f => f.enabled && (
        (f.scope === 'company' && f.scopeId === '') ||
        (f.scope === 'department' && !!f.scopeId && f.scopeId === profile?.departmentId) ||
        (f.scope === 'project' && !!f.scopeId && f.scopeId === a.project.id))),
      knowledge: [
        ...(directory.knowledge ?? []).filter(doc => doc.enabled && !doc.projectId && (!doc.departmentId || doc.departmentId === profile?.departmentId)),
        ...(directory.projectKnowledge ?? []).filter(doc => doc.enabled && doc.projectId && doc.projectId === a.project.id && !doc.departmentId),
      ],
      leads: group?.leaderId ? group.leaderId === id : heads.has(id)
        || /^(leader|ceo|vp|组长|組長|主管|リーダー)$/i.test(profile?.title?.trim() ?? ''),
    }
  })
}

const leader = /^(组长|組長|leader|リーダー)$/i

export function matchesMention(people: Person[], query: string) {
  const q = query.toLowerCase().trim()
  if (/^#[0-9]+$/.test(q)) {
    const exact = people.filter(p => p.agent.employeeNo === Number(q.slice(1)))
    if (exact.length) return exact
  }
  if (leader.test(q)) return people.filter(p => p.leads || p.name.toLowerCase() === q)
  return people.filter(p => [p.name, employeeCode(p.agent.employeeNo), p.agent.name, p.profile?.title, p.department, p.host.name, p.project.name]
    .some(v => v?.toLowerCase().includes(q)))
}

// Pasted mentions require an unambiguous name. Never guess between two hosts.
// The composer also stores explicitly selected IDs independently of labels.
export function parseMentions(text: string, people: Person[]) {
  const ids = new Set<string>()
  const unresolved: string[] = []
  const code = codeSpans(text)
  let span = 0
  const body = text.replace(/(^|\s)[@＠]([^\s\x60，。！？、,!?;]*)/gu, (match, space: string, token: string, offset: number) => {
    const at = offset + space.length
    while (span < code.length && at >= code[span].end) span++
    if (span < code.length && at >= code[span].start) return match
    const candidates = /^#[0-9]+$/.test(token) ? people.filter(p => p.agent.employeeNo === Number(token.slice(1))) :
      token ? people.filter(p => (leader.test(token) && p.leads)
      || p.name.toLowerCase() === token.toLowerCase()) : []
    if (candidates.length === 1) ids.add(candidates[0].id)
    else unresolved.push(token)
    return space
  }).trim()
  return { body, ids: [...ids], unresolved }
}

export interface Step {
  id: string
  instruction: string
  readOnly: boolean
  needs: string[]
}

// Keep dependencies attached to stable IDs when a member changes position.
// Reject an invalid move instead of silently dropping or retargeting an edge.
export function assignments(steps: Step[], goal: string): Assignment[] | null {
  const positions = new Map(steps.map((s, i) => [s.id, i + 1]))
  if (!steps.length || steps.length > 12 || positions.size !== steps.length || !goal.trim()) return null
  const result: Assignment[] = []
  for (const [i, step] of steps.entries()) {
    const dependsOn = step.needs.map(id => positions.get(id) ?? 0).sort((a, b) => a - b)
    if (dependsOn.some(n => !n || n > i) || new Set(dependsOn).size !== dependsOn.length) return null
    result.push({ dependsOn, instruction: step.instruction.trim() || goal.trim(), readOnly: step.readOnly })
  }
  return result
}

// The message body and author never change. Reactions and linked reports
// have separate revisions and can be received out of order.
function newerMessage(a: RoomMessage, b: RoomMessage) {
  const row = (a.reactionRevision ?? 0) >= (b.reactionRevision ?? 0) ? a : b
  const revision = Math.max(a.runRevision ?? 0, b.runRevision ?? 0)
  return revision > (row.runRevision ?? 0) ? { ...row, runRevision: revision } : row
}

function orderedMessages(rows: RoomMessage[], room: string) {
  if (rows.every((row, i) => row.roomId === room && (!i || row.id > rows[i - 1].id))) return rows
  const items = new Map<number, RoomMessage>()
  for (const row of rows) {
    if (row.roomId !== room) continue
    const prior = items.get(row.id)
    items.set(row.id, prior ? newerMessage(prior, row) : row)
  }
  return [...items.values()].sort((x, y) => x.id - y.id)
}

// Keep object identity for unchanged rows. A normal poll of the latest page
// must not allocate/sort the full history or invalidate the timeline memo.
export function combineMessages(a: RoomMessage[], b: RoomMessage[], room: string) {
  const old = orderedMessages(a, room)
  const incoming = orderedMessages(b, room)
  if (!old.length) return incoming.length ? incoming : old
  let i = 0
  let changed: RoomMessage[] | undefined
  for (const update of incoming) {
    while (i < old.length && old[i].id < update.id) {
      changed?.push(old[i])
      i++
    }
    const matched = old[i]?.id === update.id
    const value = matched ? newerMessage(old[i], update) : update
    if (value !== old[i]) changed ??= old.slice(0, i)
    changed?.push(value)
    if (matched) i++
  }
  if (!changed) return old
  for (; i < old.length; i++) changed.push(old[i])
  return changed
}
