import type { RoomDirectory, RoomMessage } from '../../lib/rooms'
import type { TeamRun } from '../../lib/team'

export type RoomSearchTarget = {
  kind: 'message' | 'task' | 'knowledge' | 'file' | 'workflow' | 'employee' | 'room'
  id: string
  roomId?: string
  scopeStamp?: string
  scope?: 'company' | 'department' | 'project'
  scopeId?: string
  part?: number
  version?: number
}

export type RoomDestination = {
  target: RoomSearchTarget
  room: string
  serial: number
  message?: RoomMessage
  run?: TeamRun
}

const missing = {
  zh: '搜索结果已更新或不可用，请重新搜索。',
  'zh-Hant': '搜尋結果已更新或無法使用，請重新搜尋。',
  ja: '検索結果が変更されたか利用できません。もう一度検索してください。',
  en: 'This result has changed or is no longer available. Search again.',
}

export function missingResult(lang: keyof typeof missing) { return missing[lang] }

// Resolve against a freshly read directory before selecting a room or asking
// for its data. A deleted group is never a reason to fall back to "all".
export function searchRoom(hit: RoomSearchTarget, directory: RoomDirectory) {
  if (!hit.id) return
  const { kind, id } = hit
  if ((kind === 'message' || kind === 'task') && !hit.roomId) return
  if (kind === 'message' && (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) return
  const room = kind === 'room' ? id : hit.roomId || 'all'
  if (room !== 'all') {
    const group = directory.groups.find(g => g.id === room)
    if (!group) return
    const stamp = 'scopeStamp' in group ? group.scopeStamp : ''
    if ((kind === 'message' || kind === 'task' || kind === 'workflow' || hit.scopeStamp != null)
      && (hit.scopeStamp ?? '') !== (stamp ?? '')) return
    if (kind === 'employee' && !group.memberIds.includes(id)) return
  } else if (hit.scopeStamp) return
  if (kind === 'file' || kind === 'knowledge') {
    const scope = hit.scope, key = hit.scopeId ?? ''
    if (scope !== 'company' && scope !== 'department' && scope !== 'project') return
    if (scope === 'company' ? !!key : !key) return
    if (scope === 'department' && !directory.departments.some(d => d.id === key)) return
    if (kind === 'knowledge') {
      const docs = scope === 'project' ? directory.projectKnowledge : directory.knowledge
      if (!docs?.some(d => d.id === id && (d.projectId ?? '') === (scope === 'project' ? key : '')
        && (d.departmentId ?? '') === (scope === 'department' ? key : '')
        && (!hit.version || d.version === hit.version))) return
    } else if (hit.part != null && (!Number.isSafeInteger(hit.part) || hit.part < 1)) return
  }
  return room
}
