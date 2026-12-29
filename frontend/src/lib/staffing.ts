import { itRole, type ITRole } from './itRoles.ts'

export interface StaffingSkill {
  id: string
  name: string
  kind: 'role' | 'personal'
  status: 'ready' | 'inactive' | 'unavailable' | 'private'
}

export interface Candidate {
  id: string
  agentId: string
  name: string
  provider: string
  role: string
  title: string
  skills: StaffingSkill[]
  load?: number
  active: number
  assigned: number
  waiting: number
  blocked: number
  eligible: boolean
  stamp: string
}

export interface Staffing {
  revision: number
  techId: string
  pmId: string
  techCLI: string
  techHost: string
  techPath: string
  people: Candidate[]
}

export interface StaffingSlot {
  name: string
  role: string
  id: string
  allowed?: string[]
  readOnly?: boolean
}

export type StaffingMode = 'local' | 'cloud' | 'workflow'

// Account IDs and employee IDs are separate namespaces, even for a linked
// employee. Never substitute a linked employee for a missing cloud binding.
export function staffingStamp(data: Staffing | undefined, id: string, cloud: boolean): string {
  return data?.people.find(p => p.id === id && !!p.provider === cloud)?.stamp ?? ''
}

export function normalizeRole(role: string): ITRole | '' {
  return itRole(role) ?? (role.trim() === 'テスト' ? 'qa' : '')
}

export function candidateRole(person: Candidate) {
  return normalizeRole(person.role || person.title || '')
}

// Never rely on a private Skill name from the server, even when a stale
// client incorrectly marks a cloud worker's local references as available.
export function visibleSkills(person: Candidate): StaffingSkill[] {
  return (person.skills ?? []).map(skill => {
    if (skill.status === 'unavailable') return { ...skill, name:'', id:'' }
    if (skill.status === 'private' || person.provider && skill.kind === 'personal') {
      return { ...skill, name:'', id:'', status:'private' }
    }
    return skill
  })
}

export function inspectCandidate(person: Candidate, role: string) {
  const target = normalizeRole(role)
  const assigned = candidateRole(person)
  const skills = visibleSkills(person)
  const usable = skills.filter(s => s.status === 'ready')
  const unavailable = skills.some(s => s.status === 'inactive' || s.status === 'unavailable')
  const mismatch = !!target && assigned !== target
  const hasPreset = usable.some(s => s.kind === 'role')
  return {
    skills, usable, unavailable, mismatch, hasPreset, target,
    warning: !person.eligible || mismatch || !usable.length || unavailable || person.blocked > 0,
  }
}

// The server total also includes orders awaiting this manager’s scheduling.
// Summing the fields would double-count a manager who owns a step as well.
export function openAssignments(p: Candidate) {
  return p.load ?? (p.active + p.assigned + p.waiting)
}

// Project roles take precedence over a job title. Avoid rewarding the sheer
// number of personal Skills, which says nothing about fitness for this task.
export function compareStaff(people: Candidate[], slots: StaffingSlot[], index: number, mode: StaffingMode) {
  const slot = slots[index]
  const cloud = mode === 'cloud'
  const pool = people.filter(p => !!p.provider === cloud)
  const allowed = slot.allowed && new Set(slot.allowed)
  const occupied = new Set(mode === 'workflow' ? [] : slots.flatMap((s,i) => i === index || !s.id ? [] : [s.id]))
  const linked = new Set(cloud ? pool.filter(p => occupied.has(p.id) && p.agentId).map(p => p.agentId) : [])
  return pool.filter(p => p.eligible && (!allowed || allowed.has(p.id)) && !occupied.has(p.id) &&
    !(cloud && p.agentId && linked.has(p.agentId)))
    .map(person => {
      const check = inspectCandidate(person, slot.role)
      const roleFit = !check.target ? 0 : check.mismatch ? 2 : person.role ? 0 : 1
      const skillFit = check.target && !check.mismatch && check.hasPreset ? 0 : check.usable.length ? 1 : 2
      return { person, check, roleFit, skillFit }
    })
    .sort((a,b) => a.roleFit - b.roleFit || a.skillFit - b.skillFit ||
      Number(a.check.unavailable) - Number(b.check.unavailable) ||
      a.person.blocked - b.person.blocked ||
      openAssignments(a.person) - openAssignments(b.person) ||
      a.person.active - b.person.active || a.person.name.localeCompare(b.person.name))
}
