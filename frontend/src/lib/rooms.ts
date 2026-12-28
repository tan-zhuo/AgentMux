import { employeeCode } from './staff.ts'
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
export interface RoomGroup {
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
  // Separate array so an older client can never treat a project document as company knowledge.
  projectKnowledge?: RoomKnowledge[]
  knowledge?: RoomKnowledge[]
  revision: number
  profiles: RoomProfile[]
  groups: RoomGroup[]
  departments: RoomDepartment[]
}
export interface RoomReaction { stage?: number; agentId?: string; attempt?: number; emoji: string }
export interface RoomMessage {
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
  id: string
  name: string
  profile?: RoomProfile
  department: string
  knowledge: RoomKnowledge[]
  leads: boolean
}

export function knowledgeLabel(doc: RoomKnowledge) {
  return doc.projectId ? doc.title + ' · v' + doc.version : doc.title
}

export function projectDocumentVersions(person: Person): Record<string, number> {
  return Object.fromEntries(person.knowledge.filter(d => d.projectId).map(d => [d.id, d.version ?? 0]))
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
    return {
      ...a, id, profile, name: profile?.nickname || a.agent.name,
      department: departments.get(profile?.departmentId ?? '') ?? '',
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
  const body = text.replace(/(^|\s)[@＠]([^\s，。！？、,!?;]*)/gu, (_, space: string, token: string) => {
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

export function combineMessages(a: RoomMessage[], b: RoomMessage[], room: string) {
  const items = new Map<number, RoomMessage>()
  for (const item of [...a, ...b]) {
    if (item.roomId !== room) continue
    const prior = items.get(item.id)
    // Team and reaction updates arrive independently, sometimes out of order.
    if (!prior) { items.set(item.id, item); continue }
    const freshest = (prior.reactionRevision ?? 0) > (item.reactionRevision ?? 0) ? prior : item
    const revision = Math.max(prior.runRevision ?? 0, item.runRevision ?? 0)
    items.set(item.id, revision ? { ...freshest, runRevision: revision } : freshest)
  }
  return [...items.values()].sort((x, y) => x.id - y.id)
}
