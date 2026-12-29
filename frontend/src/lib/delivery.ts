import { call } from './api'
import type { CloudAccount, CloudState } from './cloudAccounts'
import type { TeamRun } from './team'

export interface DeliveryRepo {
  provider: 'github' | 'gitlab'
  repository: string
  base: string
}
export interface DeliveryEvent {
  at: number
  kind: string
  accountId: string
  name: string
  body: string
  sha: string
  round: number
}
export interface Delivery extends DeliveryRepo {
  branch: string
  baseSha: string
  head: string
  number: number
  url: string
  paths: string[]
  round: number
  maxRepairs: number
  requireCI: boolean
  autoAccept: boolean
  includeOnboarding?: boolean
  ci: string
  phase: string
  events: DeliveryEvent[]
}
export type DeliveryAction = 'accept' | 'return' | 'recheck' | 'cancel'
export interface DeliveryOptions extends CloudState {
  repo?: DeliveryRepo
  onboarding?: string
}
export interface DeliveryWorker {
  skillStamp?: string
  accountId: string
  model: string
}
export interface DeliveryInput {
  goal: string
  developer: DeliveryWorker
  reviewers: DeliveryWorker[]
  paths: string[]
  maxRepairs: number
  requireCI: boolean
  autoAccept: boolean
  includeOnboarding?: boolean
}

export function workerBlock(a: CloudAccount, state: DeliveryOptions) {
  const { desktop, repo } = state
  if (a.projectMismatch) return 'mismatch'
  if (repo && a.repository && a.repository.toLowerCase() !== repo.repository.toLowerCase()) return 'wrongRepo'
  if ((a.provider === 'codex' || a.provider === 'claude') && !desktop) return 'desktop'
  if (a.provider === 'codex' && (a.mode !== 'codex-env' || !a.environmentId || !a.repository || repo?.provider === 'gitlab')) return 'codexEnv'
  if (!['linked','ready','configured','connected','task-ready','task-applied'].includes(a.status)) return 'unavailable'
}

export function sameWorker(a: CloudAccount, b: CloudAccount) {
  return a.id === b.id || (!!a.agentId && a.agentId === b.agentId)
}

// The repository credential is write-only. Never put it in a run, room message or URL.
export const delivery = {
  act: (id: string, revision: number, action: DeliveryAction, feedback: string) =>
    call<TeamRun>('CloudService', 'DeliveryAction', id, revision, action, feedback),
  options: (room: string) => call<DeliveryOptions>('CloudService', 'DeliveryOptions', room),
  saveRepo: (room: string, revision: number, repo: DeliveryRepo, token: string) =>
    call<DeliveryOptions>('CloudService', 'DeliveryRepo', room, revision, repo, token),
  forget: (room: string, revision: number) => call<DeliveryOptions>('CloudService', 'DeliveryForget', room, revision),
  start: (room: string, revision: number, input: DeliveryInput) => call<TeamRun>('CloudService', 'DeliveryStart', room, revision, input),
}

// Rebuild the expected URL from the run snapshot, including the repository and
// proposal number. Never launch arbitrary event text in the system browser.
export function proposalURL(d: Delivery) {
  if (!Number.isSafeInteger(d.number) || d.number<=0 || !['github','gitlab'].includes(d.provider)) return
  const parts = d.repository.split('/')
  if (parts.length<2 || d.provider==='github' && parts.length!==2 ||
      parts.some(p=>!/^[-A-Za-z0-9_.]+$/.test(p) || p==='.' || p==='..')) return
  const expected = 'https://'+d.provider+'.com/'+d.repository+(d.provider==='github'?'/pull/':'/-/merge_requests/')+d.number
  if (d.url===expected) return expected
}
