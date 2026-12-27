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
export interface RoomDirectory {
  revision: number
  profiles: RoomProfile[]
  groups: RoomGroup[]
  departments: RoomDepartment[]
}
export interface RoomMessage {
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
  leads: boolean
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
      leads: group?.leaderId ? group.leaderId === id : heads.has(id)
        || /^(leader|ceo|vp|组长|組長|主管|リーダー)$/i.test(profile?.title?.trim() ?? ''),
    }
  })
}

const leader = /^(组长|組長|leader|リーダー)$/i

export function matchesMention(people: Person[], query: string) {
  const q = query.toLowerCase().trim()
  if (leader.test(q)) return people.filter(p => p.leads || p.name.toLowerCase() === q)
  return people.filter(p => [p.name, p.agent.name, p.profile?.title, p.department, p.host.name, p.project.name]
    .some(v => v?.toLowerCase().includes(q)))
}

// Pasted mentions require an unambiguous name. Never guess between two hosts.
// The composer also stores explicitly selected IDs independently of labels.
export function parseMentions(text: string, people: Person[]) {
  const ids = new Set<string>()
  const unresolved: string[] = []
  const body = text.replace(/(^|\s)[@＠]([^\s，。！？、,!?;]*)/gu, (_, space: string, token: string) => {
    const candidates = token ? people.filter(p => (leader.test(token) && p.leads)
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
  for (const item of [...a, ...b]) if (item.roomId === room) items.set(item.id, item)
  return [...items.values()].sort((x, y) => x.id - y.id)
}
