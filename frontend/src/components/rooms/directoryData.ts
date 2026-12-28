import type { Task } from '../../lib/overview'
import { participants } from '../../lib/rooms.ts'
import type { RoomDepartment, RoomDirectory, RoomProfile } from '../../lib/rooms'
import type { Memory, Skill } from '../../lib/types'

export function emptyProfile(agentId: string): RoomProfile {
  return { agentId, nickname: '', avatar: '', title: '', duty: '', departmentId: '', managerId: '', skillIds: [], memoryIds: [] }
}

export function roster(tasks: Task[], directory: RoomDirectory) {
  return participants(tasks, directory, 'all').map(person => ({
    ...person,
    profile: person.profile ?? emptyProfile(person.id),
    parentId: person.profile?.managerId ?? '',
  }))
}

export type Person = ReturnType<typeof roster>[number]
type Node = { id: string; parentId: string }

// The same hierarchy works for departments and reporting lines. Keep IDs
// authoritative even when two departments or agents have identical names.
function byParent<T extends Node>(items: T[]) {
  const children = new Map<string, T[]>()
  for (const item of items) {
    const list = children.get(item.parentId) ?? []
    list.push(item)
    children.set(item.parentId, list)
  }
  return children
}

export function hierarchy<T extends Node>(items: T[]) {
  const children = byParent(items)
  const rows: Array<{ item: T; depth: number }> = []
  const seen = new Set<string>()
  // If a snapshot changes during editing, don't hide or duplicate orphans.
  const roots = [...(children.get('') ?? []), ...items]
  const stack = roots.reverse().map(item => ({ item, depth: 0 }))
  while (stack.length) {
    const row = stack.pop()!
    if (seen.has(row.item.id)) continue
    seen.add(row.item.id)
    rows.push(row)
    const branch = children.get(row.item.id) ?? []
    for (let i = branch.length - 1; i >= 0; i--) stack.push({ item: branch[i], depth: row.depth + 1 })
  }
  return rows
}

export function descendants(items: Node[], id: string) {
  const result = new Set<string>()
  if (!id) return result
  const children = byParent(items)
  result.add(id)
  for (const parent of result) {
    for (const child of children.get(parent) ?? []) result.add(child.id)
  }
  return result
}

export function saveDepartment(directory: RoomDirectory, department: RoomDepartment, members: string[]): RoomDirectory {
  const ids = new Set(members)
  const profiles = new Map(directory.profiles.map(p => [p.agentId, p]))
  for (const [agentId, p] of profiles) {
    if (p.departmentId === department.id && !ids.has(agentId)) profiles.set(agentId, { ...p, departmentId: '' })
  }
  for (const agentId of ids) {
    profiles.set(agentId, { ...(profiles.get(agentId) ?? emptyProfile(agentId)), departmentId: department.id })
  }
  const exists = directory.departments.some(d => d.id === department.id)
  return { ...directory, profiles: [...profiles.values()], departments: exists
    ? directory.departments.map(d => d.id === department.id ? department : d)
    : [...directory.departments, department] }
}

export function removeDepartment(directory: RoomDirectory, department: RoomDepartment): RoomDirectory {
  const departments = directory.departments.filter(d => d.id !== department.id)
    .map(d => d.parentId === department.id ? { ...d, parentId: department.parentId } : d)
  const profiles = directory.profiles.map(p => p.departmentId === department.id ? { ...p, departmentId: '' } : p)
  const knowledge = directory.knowledge?.filter(doc => doc.departmentId !== department.id)
  return { ...directory, departments, profiles, ...(knowledge && { knowledge }) }
}

export function canUseSkill(skill: Skill, projectId: string, agentCommand: string) {
  if (skill.status !== 'active') return false
  if (skill.scope === 'global') return true
  if (skill.scope === 'project') return skill.projectIds?.includes(projectId) ?? false
  const command = agentCommand.trim().match(/^(?:"([^"]+)"|'([^']+)'|([^"'\s]\S*))/)
  const path = command?.[1] || command?.[2] || command?.[3] || ''
  const binary = path.split(/[\\/]/).at(-1)?.replace(/\.(cmd|bat|exe)$/i, '').toLowerCase()
  return skill.scope === 'agent_type' && !!binary && !!skill.agentTypes?.some(type => type.toLowerCase() === binary)
}

export function canUseMemory(m: Memory, projectId: string, agentId: string) {
  return m.scope === 'global' || (m.scope === 'project' && m.projectId === projectId)
    || (m.scope === 'agent' && m.agentId === agentId)
}
