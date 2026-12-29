import { call } from './api'

export type PersonalProvider = 'codex' | 'claude'
export type APIProvider = 'openai' | 'anthropic'
export type Provider = PersonalProvider | APIProvider

export interface CloudInput {
  provider: Provider
  name: string
  agentId: string
  environmentId: string
  repository: string
  branch: string
  identity: string
}

export interface CloudAccount extends Omit<CloudInput, 'identity'> {
  id: string
  label: string
  status: string
  mode: string
  checkedAt: number
  projectMismatch: boolean
  taskId: string
}

export interface CloudState {
  revision: number
  desktop: boolean
  accounts: CloudAccount[]
}

export interface CloudIdentity {
  installed: boolean
  signedIn: boolean
  identity: string
  label: string
  cloudMode: string
}

export interface CloudEnvironments {
  items: {id: string; name: string; status: string}[]
  hasMore: boolean
}

export interface CloudSpec {
  name: string
  python: string[]
  npm: string[]
  system: string[]
}

// Personal identity is an opaque check value. Only the developer paths use
// a secret, passed separately and never returned in the account snapshot.
export const cloudAccounts = {
  list: (room: string) => call<CloudState>('CloudService', 'List', room),
  inspect: (provider: PersonalProvider) => call<CloudIdentity>('CloudService', 'Inspect', provider),
  login: (provider: PersonalProvider) => call<CloudIdentity>('CloudService', 'Login', provider),
  discover: (provider: APIProvider, key: string) => call<CloudEnvironments>('CloudService', 'Discover', provider, key),
  connect: (room: string, revision: number, input: CloudInput, key: string) =>
    call<CloudState>('CloudService', 'Connect', room, revision, input, key),
  provision: (room: string, revision: number, input: CloudInput, key: string, spec: CloudSpec) =>
    call<CloudState>('CloudService', 'Provision', room, revision, input, key, spec),
  refresh: (room: string, revision: number, id: string) =>
    call<CloudState>('CloudService', 'Refresh', room, revision, id),
  disconnect: (room: string, revision: number, id: string) =>
    call<CloudState>('CloudService', 'Disconnect', room, revision, id),
  boot: (room: string, revision: number, id: string) =>
    call<CloudState>('CloudService', 'Boot', room, revision, id),
}
