import { callWithSignal } from './api'

export interface HostCloudGroup {
  id: string
  name: string
  projectId?: string
  projectName?: string
}

export interface HostCloudEnvironment {
  id: string
  roomId: string
  name: string
  provider: 'openai' | 'anthropic' | 'codex'
  environmentId: string
  member?: string
  status: string
  checkedAt: number
  setupStatus?: string
  repositoryNote?: string
  branchNote?: string
  repo?: { provider: 'github' | 'gitlab'; repository: string; base: string }
}

export interface HostCloudSnapshot {
  desktop: boolean
  count: number
  groups: HostCloudGroup[]
  environments: HostCloudEnvironment[]
}

// Number of saved group/environment links. This is not a measure of capacity.
export const loadHostCloud = (signal: AbortSignal) =>
  callWithSignal<HostCloudSnapshot>(signal, 'CloudService', 'HostCloud')
