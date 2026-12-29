import type { WorkflowTemplate } from './workflow'
import type { StaffHire } from './staff'
import type { Bucket, ProjectTeamCount, ProjectOrder, ProjectTrend, OrderFilter } from './projectOverview'
import type { IntakeRoute, Assignment, RoomChatRequest, TeamInfo, TeamRequest, TeamRun } from './team'
import { Call, Events } from '@wailsio/runtime'
import { httpCall, isDesktop, sseOn } from './webTransport'

export { isDesktop }
export { isShellDesktop, getShellOrigin, getBackURL, getRemoteAddr } from './webTransport'
import type {
  Agent,
  ConfigImport,
  ConfigManifest,
  ConnStatus,
  DesktopEndpoint,
  DesktopInApp,
  DesktopOffer,
  DesktopSession,
  Diagnostics,
  ExportOptions,
  Folder,
  LocalHost,
  Probe,
  Project,
  Receipt,
  Server,
  ServerInput,
  ShellInfo,
  Snapshot,
  StartResult,
  TerminalTab,
  TmuxInfo,
  TmuxPane,
  TmuxServerView,
  TmuxSession,
  Tool,
  ToolReport,
  InstallStarted,
  Presence,
  Workspace,
  Listing,
  SearchResult,
  FileContent,
  Transfer,
  MetricSample,
  HardwareInfo,
  UpdateInfo,
  UpdateResult,
  DetachedTab,
  AgentChoice,
  QuickLaunch,
  BroadcastTarget,
  Memory,
  MemoryFilter,
  MemoryHit,
  MemoryQuery,
  MemoryStats,
  ReindexStatus,
  PutResult,
  LLMConfig,
  LLMModel,
  LLMStatus,
  ImportResult,
  Skill,
  SkillFilter,
  SkillMatch,
  SkillQuery,
  SkillStats,
  SkillVersion,
  ToolMeta,
  Approval,
  OrchConfig,
  OrchStatus,
  Run,
  Step,
} from './types'

import type { RoomAttachment, RoomDirectory, RoomMessage } from './rooms'
import { roomRead } from './roomRefresh'

// Wails binds methods as "<go package path>.<Type>.<Method>".
const PKG = 'agentmux/internal/app'

export function call<T>(service: string, method: string, ...args: unknown[]): Promise<T> {
  const name = `${PKG}.${service}.${method}`
  if (isDesktop) return Call.ByName(name, ...args) as unknown as Promise<T>
  return httpCall<T>(name, args)
}

/** A cancelled request can still have reached the server. Never auto-retry a write. */
export async function callWithSignal<T>(signal: AbortSignal, service: string, method: string, ...args: unknown[]): Promise<T> {
  signal.throwIfAborted()
  const name = `${PKG}.${service}.${method}`
  if (!isDesktop) return httpCall<T>(name, args, signal)
  const request = Call.ByName(name, ...args)
  const abort = () => { void request.cancel().catch(() => {}) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    return await request
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

/** Subscribe to a backend event. Returns an unsubscribe function. */
export function on<T>(event: string, cb: (data: T) => void): () => void {
  if (isDesktop) return Events.On(event, (e: { data: T }) => cb(e.data))
  return sseOn(event, cb)
}

export const servers = {
  list: () => call<Server[]>('ServerService', 'List'),
  get: (id: string) => call<Server>('ServerService', 'Get', id),
  save: (input: ServerInput) => call<Server>('ServerService', 'Save', input),
  /** Whether this computer can be added as a host, and whether it already is. */
  localSupport: () => call<LocalHost>('ServerService', 'LocalSupport'),
  /** Adds this computer as a host. Idempotent: there is only one of it. */
  addLocal: (name: string) => call<Server>('ServerService', 'AddLocal', name),
  /** Whether this computer's native Windows side can be added as its own host. */
  localWinSupport: () => call<LocalHost>('ServerService', 'LocalWinSupport'),
  /** Adds the native Windows side of this computer as a host. Idempotent. */
  addLocalWin: (name: string) => call<Server>('ServerService', 'AddLocalWin', name),
  /** The OS this build runs on, for offering only the host flavours it has. */
  platform: () => call<string>('ServerService', 'Platform'),
  remove: (id: string) => call<void>('ServerService', 'Delete', id),
  test: async (id: string) => {
    const probe = await call<Probe>('ServerService', 'Test', id)
    // Keep an already open host detail in sync with a manual connection test.
    if (probe.tmux) window.dispatchEvent(new CustomEvent('agentmux:tmux-check', { detail: { id, info: probe.tmux } }))
    return probe
  },
  connect: (id: string) => call<void>('ServerService', 'Connect', id),
  disconnect: (id: string) => call<void>('ServerService', 'Disconnect', id),
  /** Whether a host is also listening on the SSH port — asked of desktop hosts,
   *  which know nothing about the machine beyond its screen. */
  sshOpen: (id: string) => call<{ open: boolean; error: string }>('ServerService', 'SSHOpen', id),
  connections: () => call<ConnStatus[]>('ServerService', 'Connections'),
  clearHostKey: (id: string) => call<void>('ServerService', 'ClearHostKey', id),
  diagnostics: () => call<Diagnostics>('ServerService', 'Diagnostics'),
}

export const tree = {
  snapshot: () => call<Snapshot>('TreeService', 'Snapshot'),
  saveFolder: (f: Folder) => call<Folder>('TreeService', 'SaveFolder', f),
  deleteFolder: (id: string) => call<void>('TreeService', 'DeleteFolder', id),
  saveProject: (p: Project) => call<Project>('TreeService', 'SaveProject', p),
  deleteProject: (id: string) => call<void>('TreeService', 'DeleteProject', id),
  saveWorkspace: (w: Workspace) => call<Workspace>('TreeService', 'SaveWorkspace', w),
  deleteWorkspace: (id: string) => call<void>('TreeService', 'DeleteWorkspace', id),
  getSetting: (key: string, def: string) => call<string>('TreeService', 'GetSetting', key, def),
  setSetting: (key: string, value: string) => call<void>('TreeService', 'SetSetting', key, value),
}

export const terminal = {
  openShell: (serverId: string, cols: number, rows: number) =>
    call<ShellInfo>('TerminalService', 'OpenShell', serverId, cols, rows),
  openWorkspace: (workspaceId: string, cols: number, rows: number) =>
    call<ShellInfo>('TerminalService', 'OpenWorkspace', workspaceId, cols, rows),
  openCommand: (serverId: string, command: string, cols: number, rows: number) =>
    call<ShellInfo>('TerminalService', 'OpenCommand', serverId, command, cols, rows),
  attachTmux: (serverId: string, session: string, cols: number, rows: number) =>
    call<ShellInfo>('TerminalService', 'AttachTmux', serverId, session, cols, rows),
  attachAgent: (agentId: string, cols: number, rows: number) =>
    call<ShellInfo>('TerminalService', 'AttachAgent', agentId, cols, rows),
  write: (id: string, b64: string) => call<void>('TerminalService', 'Write', id, b64),
  /**
   * Exactly-once keystrokes: the same (writer, seq) retried — because only
   * its acknowledgement was lost — is recognised and not applied again.
   */
  writeSeq: (id: string, writer: string, seq: number, b64: string) =>
    call<void>('TerminalService', 'WriteSeq', id, writer, seq, b64),
  resize: (id: string, cols: number, rows: number) =>
    call<void>('TerminalService', 'Resize', id, cols, rows),
  scrollback: (id: string) => call<string>('TerminalService', 'Scrollback', id),
  close: (id: string) => call<void>('TerminalService', 'Close', id),
  list: () => call<ShellInfo[]>('TerminalService', 'List'),
  loadTabs: () => call<TerminalTab[]>('TerminalService', 'LoadTabs'),
  saveTabs: (tabs: TerminalTab[]) => call<void>('TerminalService', 'SaveTabs', tabs),
}

export const tmux = {
  info: (serverId: string) => call<TmuxInfo>('TmuxService', 'Info', serverId),
  view: (serverId: string) => call<TmuxServerView>('TmuxService', 'View', serverId),
  sessions: (serverId: string) => call<TmuxSession[]>('TmuxService', 'Sessions', serverId),
  panes: (serverId: string) => call<TmuxPane[]>('TmuxService', 'Panes', serverId),
  createSession: (serverId: string, name: string, cwd: string) =>
    call<void>('TmuxService', 'CreateSession', serverId, name, cwd),
  killSession: (serverId: string, name: string) =>
    call<void>('TmuxService', 'KillSession', serverId, name),
  renameSession: (serverId: string, from: string, to: string) =>
    call<void>('TmuxService', 'RenameSession', serverId, from, to),
  sendText: (serverId: string, target: string, text: string, pressEnter: boolean) =>
    call<void>('TmuxService', 'SendText', serverId, target, text, pressEnter),
  sendKey: (serverId: string, target: string, key: string) =>
    call<void>('TmuxService', 'SendKey', serverId, target, key),
  capture: (serverId: string, target: string, lines: number) =>
    call<string>('TmuxService', 'Capture', serverId, target, lines),
}

export const toolkit = {
  catalog: () => call<Tool[]>('ToolkitService', 'Catalog'),
  detect: (serverId: string) => call<ToolReport>('ToolkitService', 'Detect', serverId),
  install: (serverId: string, toolId: string, methodId: string) =>
    call<InstallStarted>('ToolkitService', 'Install', serverId, toolId, methodId),
  installCustom: (serverId: string, label: string, script: string) =>
    call<InstallStarted>('ToolkitService', 'InstallCustom', serverId, label, script),
  verify: (serverId: string, toolId: string) =>
    call<Presence>('ToolkitService', 'Verify', serverId, toolId),
  installedAgents: (serverId: string) =>
    call<AgentChoice[]>('ToolkitService', 'InstalledAgents', serverId),
  installSessionName: () => call<string>('ToolkitService', 'InstallSessionName'),
}

export const files = {
  list: (serverId: string, dir: string) => call<Listing>('FileService', 'List', serverId, dir),
  /** Finds files and folders under dir whose names contain query. */
  search: (serverId: string, dir: string, query: string) =>
    call<SearchResult>('FileService', 'Search', serverId, dir, query),
  listWorkspace: (workspaceId: string) => call<Listing>('FileService', 'ListWorkspace', workspaceId),
  home: (serverId: string) => call<string>('FileService', 'Home', serverId),
  mkdir: (serverId: string, dir: string) => call<void>('FileService', 'Mkdir', serverId, dir),
  rename: (serverId: string, from: string, to: string) =>
    call<void>('FileService', 'Rename', serverId, from, to),
  remove: (serverId: string, target: string, recursive: boolean) =>
    call<void>('FileService', 'Remove', serverId, target, recursive),
  read: (serverId: string, remote: string) =>
    call<FileContent>('FileService', 'Read', serverId, remote),
  write: (serverId: string, remote: string, content: string, expectedModTime: number, crlf: boolean) =>
    call<FileContent>('FileService', 'Write', serverId, remote, content, expectedModTime, crlf),
  download: (serverId: string, remote: string, local: string) =>
    call<Transfer>('FileService', 'Download', serverId, remote, local),
  upload: (serverId: string, local: string, remoteDir: string) =>
    call<Transfer>('FileService', 'Upload', serverId, local, remoteDir),
  cancel: (id: string) => call<void>('FileService', 'Cancel', id),
  transfers: () => call<Transfer[]>('FileService', 'Transfers'),
  clearFinished: () => call<void>('FileService', 'ClearFinished'),
}

export const windows = {
  detach: (tab: DetachedTab, x: number, y: number, width: number, height: number) =>
    call<string>('WindowService', 'Detach', tab, x, y, width, height),
  claim: (token: string) => call<DetachedTab>('WindowService', 'Claim', token),
}

export const update = {
  // The desktop's service also raises the upgrade banner; everywhere else —
  // browser, phone — the check-only service always exists.
  check: () =>
    isDesktop
      ? call<UpdateInfo>('UpdateService', 'Check')
      : call<UpdateInfo>('UpdateCheckService', 'Check'),
  apply: () => call<UpdateResult>('UpdateService', 'Apply'),
  /**
   * The full service's check, which also warms its cached release for a later
   * apply. Only valid where canApply has answered yes.
   */
  bannerCheck: () => call<UpdateInfo>('UpdateService', 'Check'),
  openReleasePage: () => call<void>('UpdateService', 'OpenReleasePage'),
}

export const metrics = {
  sample: (serverId: string) => call<MetricSample>('MetricsService', 'Sample', serverId),
  sampleMany: (serverIds: string[]) => call<MetricSample[]>('MetricsService', 'SampleMany', serverIds),
  hardware: (serverId: string) => call<HardwareInfo>('MetricsService', 'Hardware', serverId),
}

export const agents = {
  list: () => call<Agent[]>('AgentService', 'List'),
  save: (a: Agent) => call<Agent>('AgentService', 'Save', a),
  remove: (id: string) => call<void>('AgentService', 'Delete', id),
  suggestSession: (workspaceId: string, name: string) =>
    call<string>('AgentService', 'SuggestSession', workspaceId, name),
  start: (id: string) => call<StartResult>('AgentService', 'Start', id),
  stop: (id: string) => call<void>('AgentService', 'Stop', id),
  kill: (id: string) => call<void>('AgentService', 'Kill', id),
  restart: (id: string) => call<StartResult>('AgentService', 'Restart', id),
  send: (id: string, message: string, execute: boolean) =>
    call<Receipt>('AgentService', 'Send', id, message, execute),
  broadcast: (ids: string[], message: string, execute: boolean) =>
    call<Receipt[]>('AgentService', 'Broadcast', ids, message, execute),
  broadcastTo: (targets: BroadcastTarget[], message: string, execute: boolean) =>
    call<Receipt[]>('AgentService', 'BroadcastTo', targets, message, execute),
  logs: (id: string, lines: number) => call<string>('AgentService', 'Logs', id, lines),
  launchInDirRequest: (serverId: string, dir: string, command: string, requestId: string) =>
    call<QuickLaunch>('AgentService', 'LaunchInDirRequest', serverId, dir, command, requestId),
  launchInDir: (serverId: string, dir: string, command: string) =>
    call<QuickLaunch>('AgentService', 'LaunchInDir', serverId, dir, command),
  refresh: (serverId: string) => call<Agent[]>('AgentService', 'Refresh', serverId),
  refreshAll: () => call<Agent[]>('AgentService', 'RefreshAll'),
  acknowledge: (id: string) => call<void>('AgentService', 'Acknowledge', id),
}

/**
 * Carrying this installation to another machine.
 *
 * The file is written by the backend rather than assembled here: the secrets it
 * holds are decrypted for exactly as long as it takes to seal them under the
 * passphrase, and that moment belongs on the side of the app that already holds
 * them.
 */
export const config = {
  suggestFilename: () => call<string>('ConfigService', 'SuggestFilename'),
  peek: (path: string) => call<{ recognised: boolean; exportedAt: number }>('ConfigService', 'Peek', path),
  export: (path: string, passphrase: string, options: ExportOptions) =>
    call<ConfigManifest>('ConfigService', 'Export', path, passphrase, options),
  inspect: (path: string, passphrase: string) =>
    call<ConfigManifest>('ConfigService', 'Inspect', path, passphrase),
  import: (path: string, passphrase: string) =>
    call<ConfigImport>('ConfigService', 'Import', path, passphrase),
}

/**
 * A host's screen, opened in this computer's own viewer.
 *
 * The backend forwards a port through the SSH connection it already holds and
 * starts whichever client this machine has, so nothing here knows anything
 * about RDP or VNC beyond their names.
 */
export const desktop = {
  probe: (serverId: string) => call<DesktopOffer>('DesktopService', 'Probe', serverId),
  open: (serverId: string, endpoint: DesktopEndpoint) =>
    call<DesktopSession>('DesktopService', 'Open', serverId, endpoint),
  /** A ticket and a URL for a viewer running inside this app. */
  inApp: (serverId: string, endpoint: DesktopEndpoint) =>
    call<DesktopInApp>('DesktopService', 'InApp', serverId, endpoint),
  close: (serverId: string) => call<void>('DesktopService', 'Close', serverId),
  forget: (serverId: string) => call<void>('DesktopService', 'Forget', serverId),
}

/**
 * Switching the desktop window between its own core and a remote serve.
 *
 * Only the desktop build binds this service; it is the one place where the
 * choice is the Go side's to act on — the window itself has to be re-pointed.
 * The phone shell and a remotely-served page switch by navigation instead.
 */
export const connect = {
  /** The last remote address used, for prefilling the form. */
  remoteAddr: () => call<string>('ConnectService', 'RemoteAddr'),
  /**
   * Asks whether addr is a reachable serve and on what terms — a self-signed
   * https serve comes back as a fingerprint for the user to judge.
   */
  probe: (addr: string) => call<RemoteProbe>('ConnectService', 'ProbeRemote', addr),
  /**
   * Persists the choice and re-points the window at the remote serve. pin is
   * the fingerprint the user agreed to trust, and '' everywhere else.
   */
  remote: (addr: string, pin: string) => call<void>('ConnectService', 'ConnectRemote', addr, pin),
}

/** What probing a remote address found out. */
export interface RemoteProbe {
  ok: boolean
  needsPin: boolean
  fingerprint: string
  error: string
}

/**
 * Serve mode: the desktop app wearing the headless build's HTTP face, so
 * phones and other machines can connect to this very core. Desktop only.
 */
export const serve = {
  config: () => call<ServeConfig>('ServeService', 'Config'),
  start: (cfg: ServeConfig) => call<ServeStatus>('ServeService', 'Start', cfg),
  stop: () => call<ServeStatus>('ServeService', 'Stop'),
  status: () => call<ServeStatus>('ServeService', 'Status'),
}

export interface ServeConfig {
  enabled: boolean
  addr: string
  tls: boolean
}

export interface ServeStatus {
  running: boolean
  addr: string
  tls: boolean
  urls: string[] | null
  token: string
  fingerprint: string
  error: string
}

export const llm = {
  config: () => call<LLMConfig>('LLMService', 'Config'),
  saveConfig: (cfg: LLMConfig) => call<LLMStatus>('LLMService', 'SaveConfig', cfg),
  status: () => call<LLMStatus>('LLMService', 'Status'),
  models: () => call<LLMModel[]>('LLMService', 'Models'),
}

export const memory = {
  list: (filter: MemoryFilter) => call<Memory[]>('MemoryService', 'List', filter),
  count: (filter: MemoryFilter) => call<number>('MemoryService', 'Count', filter),
  search: (query: MemoryQuery) => call<MemoryHit[]>('MemoryService', 'Search', query),
  add: (m: Partial<Memory>) => call<PutResult>('MemoryService', 'Add', m),
  remove: (id: string) => call<void>('MemoryService', 'Delete', id),
  stats: () => call<MemoryStats>('MemoryService', 'Stats'),
  reindex: () => call<void>('MemoryService', 'Reindex'),
  reindexState: () => call<ReindexStatus>('MemoryService', 'ReindexState'),
  cancelReindex: () => call<void>('MemoryService', 'CancelReindex'),
}

export const skills = {
  list: (filter: SkillFilter) => call<Skill[]>('SkillService', 'List', filter),
  get: (id: string) => call<Skill>('SkillService', 'Get', id),
  create: (s: Partial<Skill>) => call<Skill>('SkillService', 'Create', s),
  update: (s: Skill, note: string) => call<Skill>('SkillService', 'Update', s, note),
  remove: (id: string) => call<void>('SkillService', 'Delete', id),
  apply: (id: string, event: string) => call<Skill>('SkillService', 'Apply', id, event),
  versions: (id: string) => call<SkillVersion[]>('SkillService', 'Versions', id),
  rollback: (id: string, version: number) => call<Skill>('SkillService', 'Rollback', id, version),
  match: (q: SkillQuery) => call<SkillMatch[]>('SkillService', 'Match', q),
  stats: () => call<SkillStats>('SkillService', 'Stats'),
  embed: () => call<void>('SkillService', 'Embed'),
  exportJson: (ids: string[]) => call<string>('SkillService', 'ExportJSON', ids),
  exportMarkdown: (ids: string[]) => call<string>('SkillService', 'ExportMarkdown', ids),
  importJson: (data: string) => call<ImportResult>('SkillService', 'ImportJSON', data),
  tools: () => call<ToolMeta[]>('SkillService', 'Tools'),
}

export interface RoomPreview {
  attachments?: RoomAttachment[]
  sticker?: string
  roomId: string
  at: number
  text: string
  agentId?: string
  name?: string
  status?: TeamInfo['status']
}

type WorkflowLibrary = { revision: number; templates: WorkflowTemplate[] }
export type WorkflowCatalog = WorkflowLibrary & { directoryRevision: number; defaults: Record<string, string> }

export const rooms = {
  capacity: (room: string) => call<import('./rooms').RoomCapacityRow[]>('OrchService', 'RoomCapacity', room),
  roleSkills: () => call<import('./rooms').RoleSkill[]>('OrchService', 'RoomRoleSkills'),
  hire: (input: StaffHire) => call<Agent>('OrchService', 'RoomHire', input),
  hireBatch: (rows: StaffHire[]) => call<Agent[]>('OrchService', 'RoomHireBatch', rows),
  archived: () => call<Agent[]>('OrchService', 'RoomArchived'),
  setArchived: (id: string, archived: boolean) => call<Agent>('OrchService', 'RoomSetArchived', id, archived),
  workflows: () => call<WorkflowLibrary>('OrchService', 'RoomWorkflows'),
  saveWorkflows: (revision: number, templates: WorkflowTemplate[]) =>
    call<WorkflowLibrary>('OrchService', 'SaveRoomWorkflows', revision, templates),
  workflowCatalog: () => call<WorkflowCatalog>('OrchService', 'WorkflowCatalog'),
  saveWorkflowCatalog: (revision: number, directoryRevision: number, roomId: string, templates: WorkflowTemplate[], defaultId: string) =>
    call<WorkflowCatalog>('OrchService', 'SaveWorkflowCatalog', revision, directoryRevision, roomId, templates, defaultId),
  resourceTitles: (agentId: string) => call<{ skillTitles: string[]; memoryTitles: string[] }>('OrchService', 'RoomResourceTitles', agentId),
  sticker: (room: string, id: string) => call<RoomMessage>('OrchService', 'RoomSticker', room, id),
  stickerLibrary: () => call<string[]>('OrchService', 'RoomStickerLibrary'),
  stickerImage: (id: string) => call<string>('OrchService', 'RoomStickerImage', id),
  addSticker: (image: string) => call<string>('OrchService', 'RoomAddSticker', image),
  removeSticker: (id: string) => call<void>('OrchService', 'RoomRemoveSticker', id),
  message: (room: string, id: number, owner?: AbortSignal) =>
    roomRead(signal => callWithSignal<RoomMessage>(signal, 'OrchService', 'RoomMessage', room, id), owner),
  react: (message: RoomMessage, agent: string, attempt: number, emoji: string, selected: boolean, stage = 0) =>
    stage ? call<RoomMessage>('OrchService', 'RoomStepReact', message.roomId, message.id, agent, attempt, stage, emoji, selected) :
      call<RoomMessage>('OrchService', 'RoomReact', message.roomId, message.id, agent, attempt, emoji, selected),
  previews: (owner?: AbortSignal) =>
    roomRead(signal => callWithSignal<RoomPreview[]>(signal, 'OrchService', 'RoomPreviews'), owner),
  directory: (owner?: AbortSignal) =>
    roomRead(signal => callWithSignal<RoomDirectory>(signal, 'OrchService', 'RoomDirectory'), owner),
  save: (directory: RoomDirectory) => call<RoomDirectory>('OrchService', 'SaveRoomDirectory', directory),
  messages: (id: string, before = 0, owner?: AbortSignal) =>
    roomRead(signal => callWithSignal<RoomMessage[]>(signal, 'OrchService', 'RoomMessages', id, before), owner),
  post: (id: string, text: string) => call<RoomMessage>('OrchService', 'RoomPost', id, text),
  postFiles: async (room: string, revision: number, text: string, files: { name: string; data: string }[]) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 120_000)
    try {
      return await callWithSignal<RoomMessage>(controller.signal, 'OrchService', 'RoomPostFiles', room, revision, text, files)
    } finally {
      clearTimeout(timer)
    }
  },
  file: (room: string, messageId: number, fileId: string, owner?: AbortSignal) =>
    roomRead(signal => callWithSignal<{ name: string; mime: string; data: string }>(signal, 'OrchService', 'RoomFile', room, messageId, fileId), owner, 90_000),
  chat: (request: RoomChatRequest) => call<TeamRun>('OrchService', 'RoomChat', request),
}

export const teams = {
  plan: (request: TeamRequest) => call<TeamRun>('OrchService', 'TeamPlan', request),
  list: () => call<TeamInfo[]>('OrchService', 'TeamRuns'),
  projectCounts: (signal: AbortSignal) =>
    callWithSignal<ProjectTeamCount[]>(signal, 'OrchService', 'ProjectTeamCounts'),
  projectTrend: (signal: AbortSignal, project: string, days: number, zone: string) =>
    callWithSignal<ProjectTrend>(signal, 'OrchService', 'ProjectTeamTrend', project, days, zone),
  projectDetails: (signal: AbortSignal, project: string, room: string, filter: OrderFilter, zone: string) =>
    callWithSignal<ProjectOrder[]>(signal, 'OrchService', 'ProjectTeamDetails', project, room,
      filter.bucket || '', filter.date || '', !!filter.stale, zone),
  projectList: (signal: AbortSignal, project: string, room: string, bucket: Bucket) =>
    callWithSignal<(TeamInfo & {projectId: string})[]>(signal, 'OrchService', 'ProjectTeams', project, room, bucket),
  get: (id: string, owner?: AbortSignal) =>
    roomRead(signal => callWithSignal<TeamRun>(signal, 'OrchService', 'TeamGet', id), owner),
  patch: (r: TeamRun, index: number) => call<string>('OrchService', 'TeamPatch', r.id, r.revision, index),
  submit: (r: TeamRun, tasks: Assignment[], route: IntakeRoute, pmId: string) =>
    call<TeamRun>('OrchService', 'TeamSubmit', r.id, r.revision, tasks, route, pmId),
  workload: (agentId: string) =>
    call<{roomId: string; assigned: number; forPM: number}[]>('OrchService', 'TeamWorkload', agentId),
  inbox: (room: string) => call<TeamRun[]>('OrchService', 'TeamInbox', room),
  schedule: (r: TeamRun, action: 'queue' | 'schedule' | 'cancel', due = 0) =>
    call<TeamRun>('OrchService', 'TeamSchedule', r.id, r.revision, action, due),
  advice: (r: TeamRun) => call<TeamRun>('OrchService', 'TeamPMAdvice', r.id, r.revision),
  start: (r: TeamRun, tasks: Assignment[]) => call<TeamRun>('OrchService', 'TeamStart', r.id, r.revision, tasks),
  retry: (r: TeamRun, index: number, feedback: string) =>
    call<TeamRun>('OrchService', 'TeamRetry', r.id, r.revision, index, feedback),
  cancel: (id: string) => call<void>('OrchService', 'TeamCancel', id),
  accept: (r: TeamRun) => call<TeamRun>('OrchService', 'TeamAccept', r.id, r.revision),
}

export const orch = {
  config: () => call<OrchConfig>('OrchService', 'Config'),
  saveConfig: (cfg: OrchConfig) => call<OrchConfig>('OrchService', 'SaveConfig', cfg),
  status: () => call<OrchStatus>('OrchService', 'Status'),
  start: (goal: string, projectId: string) => call<Run>('OrchService', 'Start', goal, projectId),
  stop: () => call<void>('OrchService', 'Stop'),
  decide: (id: string, approved: boolean, note: string) =>
    call<void>('OrchService', 'Decide', id, approved, note),
  runs: (limit: number) => call<Run[]>('OrchService', 'Runs', limit),
  steps: (runId: string) => call<Step[]>('OrchService', 'Steps', runId),
  pending: () => call<Approval[]>('OrchService', 'Pending'),
}

/** Turns a backend error into something worth showing a user. */
export function errText(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  return JSON.stringify(e)
}
