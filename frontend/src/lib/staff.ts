import type { ITRole } from './itRoles'
import type { MetricSample } from './types'

export interface StaffHire {
  role?: ITRole
  workspaceId: string
  command: string
  nickname: string
  avatar: string
  departmentId: string
  title: string
  duty: string
  roomId: string
  revision: number
}

export function employeeCode(n: number) {
  return Number.isSafeInteger(n) && n > 0 ? '#' + String(n).padStart(4, '0') : ''
}

export interface Budget { cpu: number; ram: number }
export const defaultBudget: Budget = { cpu: 1, ram: 2 }
export const gib = 1024 ** 3

type Sample = Pick<MetricSample, 'ok' | 'cores' | 'memTotalBytes' | 'cpuPercent' | 'memUsedBytes'>

// Plan for a full load even when already-started clients happen to be idle.
// CPU and used RAM include existing work, so cap by both limits independently
// instead of charging the same worker once as load and again as a reservation.
export function capacity(sample: Sample | undefined, budget: Budget, running: number) {
  if (!sample?.ok || !Number.isSafeInteger(running) || running < 0) return
  const { cpu, ram } = budget
  const { cores, memTotalBytes, cpuPercent, memUsedBytes } = sample
  if (![cpu, ram, cores, memTotalBytes].every(v => Number.isFinite(v) && v > 0)
    || !Number.isFinite(cpuPercent) || cpuPercent < 0 || cpuPercent > 100
    || !Number.isFinite(memUsedBytes) || memUsedBytes < 0 || memUsedBytes > memTotalBytes) return
  const slots = (threads: number, bytes: number) =>
    Math.max(0, Math.floor(Math.min(threads / cpu, bytes / gib / ram)))
  const full = slots(cores * .8, memTotalBytes * .8)
  const idle = slots(cores * (80 - cpuPercent) / 100, memTotalBytes * .8 - memUsedBytes)
  return { full, more: Math.min(idle, Math.max(0, full - running)) }
}

// Match common normalization on the server for immediate feedback. The
// server also applies Unicode case folding and serializes concurrent writes.
export function nicknameKey(value: string) {
  return value.normalize('NFKC').replace(/[\p{Cf}\p{Variation_Selector}]/gu, '').trim().replace(/\s+/gu, ' ').toLowerCase()
}

function nextName(taken: Set<string>, names: readonly string[]) {
  for (let n = 0; n <= taken.size; n++) {
    const name = (names[n % names.length] || 'Agent') + (n < names.length ? '' : '-' + (n + 1))
    if (!taken.has(nicknameKey(name))) return name
  }
  return ''
}

export function suggestName(existing: string[], names: readonly string[]) {
  return nextName(new Set(existing.map(nicknameKey)), names)
}

export function nameIssues(existing: string[], proposed: string[]) {
  const taken = new Set(existing.map(nicknameKey))
  return proposed.map(value => {
    const key = nicknameKey(value)
    if (!key) return 'empty'
    if (/^# *\p{Nd}+$/u.test(key)) return 'code'
    if (key.includes('@')) return 'reserved'
    if (taken.has(key)) return 'taken'
    taken.add(key)
    return ''
  })
}

export const maxBatch = 50
export type HireRow = Pick<StaffHire, 'nickname' | 'title' | 'duty'> & Partial<Pick<StaffHire, 'role' | 'departmentId' | 'command'>>
export interface StaffBatch { count: number; rows: HireRow[] }

// Keep hidden rows if the user reduces the count and then restores it.
// Only the visible prefix participates in validation and saving.
export function resizeBatch(batch: StaffBatch | undefined, count: number, existing: string[], names: readonly string[]): StaffBatch {
  const rows = batch?.rows.slice() ?? []
  const taken = new Set([...existing, ...rows.map(row => row.nickname)].map(nicknameKey))
  if (!Number.isInteger(count) || count < 1 || count > maxBatch) throw new RangeError('invalid staff count')
  while (rows.length < count) {
    const nickname = nextName(taken, names)
    taken.add(nicknameKey(nickname))
    rows.push({ nickname, title: '', duty: '' })
  }
  return { count, rows }
}

export function batchHires(batch: StaffBatch, shared: StaffHire): StaffHire[] {
  return batch.rows.slice(0, batch.count).map(row => ({
    ...shared, ...(shared.roomId && shared.roomId !== 'all' && row.role ? { role: row.role } : {}), nickname: row.nickname.trim(), title: row.title.trim(), duty: row.duty.trim(),
    command: row.command ?? shared.command, departmentId: row.departmentId ?? shared.departmentId,
  }))
}
