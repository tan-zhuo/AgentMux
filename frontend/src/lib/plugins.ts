import { call } from './api'
import type { ITRole } from './itRoles'

export interface PluginPreset {
  kind: string
  name: string
  protocol: 'mcp' | 'ai' | 'rest'
  endpoint: string
  model: string
  needsKey: boolean
  roles: ITRole[]
  docs: string
}

export interface PluginConnection {
  id: string
  kind: string
  name: string
  endpoint: string
  model: string
  roles: ITRole[]
  tools: string[]
  hasKey: boolean
  enabled: boolean
}

export function createConnection(p: PluginPreset): PluginConnection {
  return {
    id: '', kind: p.kind, name: p.name, endpoint: p.endpoint, model: p.model ?? '',
    tools: [], roles: p.roles ?? [], hasKey: false, enabled: true,
  }
}

export interface PluginTool {
  name: string
  description: string
  schema: Record<string, unknown>
  readOnly: boolean
}

export interface PluginEvent {
  at: number
  name: string
  action: 'save' | 'delete' | 'run'
  tool: string
  agentId: string
  ok: boolean
}

export interface PluginState {
  revision: number
  presets: PluginPreset[]
  connections: PluginConnection[]
  history: PluginEvent[]
}

// Credentials only travel as a separate write-only argument, never as connection metadata.
export const plugins = {
  list: (room: string) => call<PluginState>('OrchService', 'RoomPlugins', room),
  probe: (room: string, revision: number, connection: PluginConnection, key: string) =>
    call<PluginTool[]>('OrchService', 'PluginProbe', room, revision, connection, key),
  save: (room: string, revision: number, connection: PluginConnection, key: string) =>
    call<PluginState>('OrchService', 'PluginSave', room, revision, connection, key),
  remove: (room: string, revision: number, id: string) =>
    call<PluginState>('OrchService', 'PluginDelete', room, revision, id),
  generate: (room: string, revision: number, id: string, agent: string, tool: string, args: string) =>
    call<string>('OrchService', 'PluginGenerate', room, revision, id, agent, tool, args, tool),
  run: (room: string, revision: number, id: string, agent: string, tool: string, args: string) =>
    call<string>('OrchService', 'PluginRun', room, revision, id, agent, tool, args),
}
