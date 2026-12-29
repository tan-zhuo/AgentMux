import { create } from 'zustand'
import { agents as agentApi, errText, isDesktop, servers, terminal, tree, windows } from '../lib/api'
import { matchesTab } from '../lib/tabRouting'
import { confirmAction } from './useConfirm'
import { useDialogs } from './useDialogs'
import { t } from './useI18n'
import type {
  Agent,
  BroadcastTarget,
  ConnState,
  ConnStatus,
  Diagnostics,
  Snapshot,
  TerminalTab,
} from '../lib/types'

export type TabKind = 'shell' | 'tmux' | 'agent' | 'command' | 'files' | 'editor' | 'desktop'
export type TabStatus = 'pending' | 'opening' | 'open' | 'closed' | 'error'

/** A terminal tab in the UI. shellId is the live backend PTY, absent when the
 *  tab is restored from disk but not yet attached. */
export interface Tab {
  id: string
  title: string
  kind: TabKind
  serverId: string
  workspaceId: string
  agentId: string
  tmuxSession: string
  /** For kind 'command' the remote command this PTY runs; for kind 'files' the
   *  directory the browser is showing; for kind 'editor' the file being edited;
   *  for kind 'desktop' the endpoint, as "rdp:3389". */
  command?: string
  /** An editor tab with edits that are not on the server yet. Closing one asks
   *  first, because the alternative is losing work to a stray click on an X. */
  dirty?: boolean
  /** Take over this already-open PTY instead of starting a new one. Set when a
   *  tab is torn out of another window. */
  adoptShellId?: string
  shellId?: string
  status: TabStatus
  error?: string
}

export type Selection =
  | { kind: 'none' }
  | { kind: 'server'; id: string }
  | { kind: 'project'; id: string }
  | { kind: 'workspace'; id: string }
  | { kind: 'agent'; id: string }

export interface Toast {
  id: string
  tone: 'info' | 'ok' | 'warn' | 'error'
  text: string
}

/** Which way a split divides. Two or three panes divide along this axis alone;
 *  from four up it decides whether the grid is wider than tall or the reverse,
 *  and means nothing at all when the grid comes out square. */
export type SplitAxis = 'cols' | 'rows'

/** The most panes at once: a 3×3 wall.
 *
 *  Nothing technical stops more — a pane is a tab, and tabs are unlimited — but
 *  a tenth pane would push the grid to 4×4, where a terminal on a laptop screen
 *  is about forty columns wide and stops being readable. */
export const MAX_PANES = 9

export type RightPanel =
  | 'detail'
  | 'broadcast'
  | 'tmux'
  | 'toolkit'
  | 'metrics'
  | 'memory'
  | 'skills'
  | 'orchestrator'

const emptySnapshot: Snapshot = {
  folders: [],
  projects: [],
  servers: [],
  workspaces: [],
  agents: [],
}

/** Pane width limits, for the widths as stored. What a panel is actually given
 *  on a particular window — and how far its splitter will go — is decided by
 *  the fit in lib/panes.ts, which keeps room for a usable terminal. */
export const SIDEBAR_DEFAULT = 336
export const SIDEBAR_MIN = 200
export const SIDEBAR_MAX = 620
export const RIGHT_DEFAULT = 416
export const RIGHT_MIN = 300
export const RIGHT_MAX = 760

function clampPane(w: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, w)))
}

/** Identity for a broadcast recipient, which is either an agent or a session. */
export function targetKey(t: BroadcastTarget): string {
  return t.agentId ? `agent:${t.agentId}` : `session:${t.serverId}:${t.session}`
}

let tabSeq = 0
const nextTabId = () => `tab-${Date.now().toString(36)}-${tabSeq++}`

/** Acknowledgements already sent but not yet reflected in a poll, so a slow
 *  round trip does not fire the same one every 5 seconds. */
const acksInFlight = new Set<string>()

/**
 * Clears an agent's attention mark once a person has actually looked at it.
 * Optimistic: the badge goes down immediately, the backend catches up. Called
 * from everywhere "looked at it" happens — focusing the agent's terminal tab,
 * dismissing the flag in the detail panel — so no path leaves a stale badge.
 */
export function acknowledgeAgent(agentId: string) {
  if (!agentId || acksInFlight.has(agentId)) return
  const { snapshot } = useAppStore.getState()
  const agent = snapshot.agents.find((a) => a.id === agentId)
  if (!agent?.attention) return
  acksInFlight.add(agentId)
  useAppStore.setState((s) => ({
    snapshot: {
      ...s.snapshot,
      agents: s.snapshot.agents.map((a) => (a.id === agentId ? { ...a, attention: '' } : a)),
    },
  }))
  void agentApi
    .acknowledge(agentId)
    .catch(() => {})
    .finally(() => acksInFlight.delete(agentId))
}

/**
 * Show `id` in the focused pane and focus it.
 *
 * Every path that changes the focused tab goes through this — clicking the
 * strip, opening a tab, restoring a layout — because the alternative is four
 * copies of the same three lines, and the one that gets missed leaves a pane
 * showing a tab that no longer exists.
 */
function focusIntoPane(paneIds: string[], activeTabId: string | null, id: string): string[] {
  if (paneIds.includes(id)) return paneIds
  const at = paneIds.indexOf(activeTabId ?? '')
  if (at === -1) return [id]
  const next = [...paneIds]
  next[at] = id
  return next
}

/** Put `id` in a pane of its own, alongside the panes already on screen.
 *  Returns the list unchanged when the tab is already visible or the grid is
 *  full, so every caller can hand its result straight to `set`. */
function addPane(paneIds: string[], id: string): string[] {
  if (paneIds.includes(id) || paneIds.length >= MAX_PANES) return paneIds
  return [...paneIds, id]
}

/** The pane count is remembered, not the tabs in them: on the next start the
 *  same shape comes back, filled by whatever reattaches. */
function savePaneCount(n: number) {
  // Never zero: a window with no tabs still opens with one pane next time.
  void tree.setSetting('paneCount', String(Math.max(1, n))).catch(() => {})
}

/** Drop panes whose tab is gone, and make sure the focused tab is on screen. */
function reconcilePanes(
  tabs: Tab[],
  paneIds: string[],
  activeTabId: string | null,
): { paneIds: string[]; activeTabId: string | null } {
  const live = new Set(tabs.map((t) => t.id))
  const panes = paneIds.filter((id) => live.has(id))
  const active =
    activeTabId && live.has(activeTabId) ? activeTabId : (panes[0] ?? tabs.at(-1)?.id ?? null)
  if (!active) return { paneIds: [], activeTabId: null }
  return { paneIds: panes.includes(active) ? panes : [active], activeTabId: active }
}

/**
 * Compares the agent fields the UI actually renders. `lastSeen` is excluded on
 * purpose: the backend stamps it on every poll, so including it would report a
 * change every few seconds and make the comparison pointless.
 */
function sameAgents(a: Agent[], b: Agent[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      x.id !== y.id ||
      x.status !== y.status ||
      x.activity !== y.activity ||
      x.attention !== y.attention ||
      x.waitingSince !== y.waitingSince ||
      x.pid !== y.pid ||
      x.progressText !== y.progressText ||
      x.name !== y.name ||
      x.command !== y.command ||
      x.tmuxSession !== y.tmuxSession ||
      x.workspaceId !== y.workspaceId
    ) {
      return false
    }
  }
  return true
}

/**
 * Brings the tabs attached to an agent back in step with it, so a rename reaches
 * the tab strip and the torn-out windows instead of stopping at the tree. Only
 * agent tabs are touched: an editor tab titles itself from its file, and a shell
 * from nothing anyone can rename.
 *
 * The session travels with the title. It is what a tab reattaches to, and a tab
 * left holding the name a session used to have would open a second, empty one
 * beside the work.
 *
 * Returns the same array when nothing moved, so callers can compare by
 * reference and skip both the re-render and the layout write.
 */
function syncAgentTabs(tabs: Tab[], agents: Agent[]): Tab[] {
  let changed = false
  const next = tabs.map((t) => {
    if (t.kind !== 'agent' || !t.agentId) return t
    const agent = agents.find((a) => a.id === t.agentId)
    if (!agent) return t
    const title = agent.name || t.title
    const tmuxSession = agent.tmuxSession || t.tmuxSession
    if (title === t.title && tmuxSession === t.tmuxSession) return t
    changed = true
    return { ...t, title, tmuxSession }
  })
  return changed ? next : tabs
}

// A deletion can arrive from another window or device. Clear stale resource
// references on a complete tree refresh, while keeping live PTYs and direct
// tmux-session recipients independent of the removed employee definitions.
function reconcileTree(s: AppState, snapshot: Snapshot) {
  const projects = new Set(snapshot.projects.map(p => p.id))
  const workspaces = new Set(snapshot.workspaces.map(w => w.id))
  const agents = new Set(snapshot.agents.map(a => a.id))
  const selected = s.selection
  const missing = selected.kind === 'project' && !projects.has(selected.id)
    || selected.kind === 'workspace' && !workspaces.has(selected.id)
    || selected.kind === 'agent' && !agents.has(selected.id)
  const targets = s.broadcastTargets.filter(t => !t.agentId || agents.has(t.agentId))
  let expanded = s.expanded
  for (const key of Object.keys(expanded)) {
    const ids = key.startsWith('p:') ? projects : key.startsWith('w:') ? workspaces : undefined
    if (ids && !ids.has(key.slice(2))) {
      if (expanded === s.expanded) expanded = { ...expanded }
      delete expanded[key]
    }
  }
  return {
    selection: missing ? { kind: 'none' as const } : selected,
    broadcastTargets: targets.length === s.broadcastTargets.length ? s.broadcastTargets : targets,
    expanded,
  }
}

interface AppState {
  snapshot: Snapshot
  connections: Record<string, ConnStatus>
  connState: Record<string, ConnState>
  diagnostics: Diagnostics | null
  loading: boolean
  loadError: string

  tabs: Tab[]
  activeTabId: string | null
  /** True in a window holding a single torn-out tab. Such a window must not
   *  write the persisted layout: its one tab is not the main window's list. */
  detached: boolean
  overview: boolean
  toolPage: RightPanel | null
  setOverview: (show: boolean) => void

  selection: Selection
  /** Tabs currently on screen, in pane order. Always contains activeTabId,
   *  which is the pane holding keyboard focus. One entry means no split. */
  paneIds: string[]
  splitAxis: SplitAxis
  /** True while the focused pane fills the area and the rest of the split is
   *  hidden — for reading something a nine-way grid made too small. It follows
   *  the focus rather than pinning one tab, and is deliberately not persisted:
   *  a zoom is attention, and attention is not a layout. */
  paneZoom: boolean
  rightPanel: RightPanel
  sidebarOpen: boolean
  rightOpen: boolean
  sidebarWidth: number
  rightWidth: number
  search: string
  expanded: Record<string, boolean>
  broadcastTargets: BroadcastTarget[]
  toasts: Toast[]
  paletteOpen: boolean

  loadAll: () => Promise<void>
  refreshSnapshot: () => Promise<void>
  refreshConnections: () => Promise<void>
  applyAgents: (agents: Agent[]) => void
  applyConnState: (s: ConnState) => void

  /**
   * Which half of the tree is on screen. Projects and servers are two ways of
   * looking at the same fleet, and showing both at once means each gets half a
   * phone. Remembered, because whichever one somebody works in is the one they
   * want back.
   */
  sidebarTab: 'projects' | 'servers'
  setSidebarTab: (tab: 'projects' | 'servers') => void
  /** Open or close every project and workspace at once. */
  setAllExpanded: (keys: string[], open: boolean) => void
  /**
   * Servers ticked for an action that applies to several at once. Not
   * persisted: a selection is a sentence somebody is in the middle of saying.
   */
  selectedServers: string[]
  toggleServerSelected: (id: string) => void
  clearServerSelection: () => void
  /**
   * What a host was last found to serve as a desktop: true when a probe (or a
   * successful opening) found one, false when nothing answered. A host that is
   * absent has not been asked, and is offered the door.
   *
   * Not persisted, and dropped when a host reconnects — somebody who installs
   * xrdp and comes back should not be told for ever that their machine has no
   * desktop, and a session is the longest this may go stale.
   */
  desktopSupport: Record<string, boolean>
  setDesktopSupport: (serverId: string, has: boolean) => void

  select: (s: Selection) => void
  /** Split into the next tab that is not on screen. False when there is no
   *  such tab, or the grid is already full. */
  splitPane: () => boolean
  /** What ⌘\ and the split control do: split instantly when there is an
   *  obvious tab for the new pane, and otherwise ask what to put in it. */
  requestSplit: () => void
  /** Show an already-open tab in a pane of its own and focus it. */
  splitWith: (tabId: string) => void
  closePane: (tabId: string) => void
  /** Move keyboard focus to the next (+1) or previous (-1) pane. */
  focusPane: (delta: number) => void
  /** Fill the area with the focused pane, or put the split back. */
  toggleZoom: () => void
  setSplitAxis: (axis: SplitAxis) => void
  setRightPanel: (p: RightPanel) => void
  toggleSidebar: () => void
  toggleRight: () => void
  setSidebarWidth: (w: number, commit?: boolean) => void
  setRightWidth: (w: number, commit?: boolean) => void
  setSearch: (q: string) => void
  toggleExpanded: (key: string) => void
  setExpanded: (key: string, open: boolean) => void
  setPaletteOpen: (open: boolean) => void

  toggleBroadcastTarget: (target: BroadcastTarget) => void
  setBroadcastTargets: (targets: BroadcastTarget[]) => void
  isBroadcastTarget: (target: BroadcastTarget) => boolean

  openTab: (
    spec: Omit<Tab, 'id' | 'status'> & { id?: string },
    opts?: { newPane?: boolean },
  ) => string
  setTabState: (id: string, patch: Partial<Tab>) => void
  moveTab: (from: number, to: number) => void
  detachTab: (id: string, x: number, y: number, width: number, height: number) => Promise<void>
  closeTab: (id: string) => Promise<void>
  setActiveTab: (id: string) => void
  persistTabs: () => Promise<void>
  restoreTabs: () => Promise<void>

  toast: (tone: Toast['tone'], text: string) => void
  dismissToast: (id: string) => void
}

// Use one host resolution for the tools page, the nav highlight and the
// terminal dock. The resource selection may differ from the live session.
export function selectedServerId({ selection, snapshot }: Pick<AppState, 'selection' | 'snapshot'>): string {
  if (selection.kind === 'server') return selection.id
  const workspaceId = selection.kind === 'agent' ? snapshot.agents.find(a => a.id === selection.id)?.workspaceId
    : selection.kind === 'workspace' ? selection.id : undefined
  return workspaceId ? snapshot.workspaces.find(w => w.id === workspaceId)?.serverId ?? '' : ''
}

export const useAppStore = create<AppState>((set, get) => ({
  snapshot: emptySnapshot,
  connections: {},
  connState: {},
  diagnostics: null,
  loading: true,
  loadError: '',

  tabs: [],
  activeTabId: null,
  detached: false,
  overview: true,
  toolPage: null,
  setOverview(overview) {
    set({ overview })
    if (!overview) {
      const { tabs, activeTabId } = get()
      const active = tabs.find((t) => t.id === activeTabId)
      if (active?.kind === 'agent') acknowledgeAgent(active.agentId)
    }
  },

  selection: { kind: 'none' },
  paneIds: [],
  splitAxis: 'cols',
  paneZoom: false,
  rightPanel: 'detail',
  sidebarOpen: false,
  rightOpen: true,
  sidebarWidth: SIDEBAR_DEFAULT,
  rightWidth: RIGHT_DEFAULT,
  search: '',
  expanded: {},
  broadcastTargets: [],
  toasts: [],
  paletteOpen: false,

  async loadAll() {
    set({ loading: true, loadError: '' })
    try {
      const [snapshot, diagnostics, panel, sideW, rightW, tab] = await Promise.all([
        tree.snapshot(),
        servers.diagnostics().catch(() => null),
        tree.getSetting('rightPanel', 'detail').catch(() => 'detail'),
        tree.getSetting('sidebarWidth', String(SIDEBAR_DEFAULT)).catch(() => String(SIDEBAR_DEFAULT)),
        tree.getSetting('rightWidth', String(RIGHT_DEFAULT)).catch(() => String(RIGHT_DEFAULT)),
        tree.getSetting('sidebarTab', 'projects').catch(() => 'projects'),
      ])
      const known: RightPanel[] = [
        'detail', 'broadcast', 'tmux', 'toolkit', 'metrics', 'memory', 'skills', 'orchestrator',
      ]
      set({
        snapshot,
        diagnostics,
        loading: false,
        rightPanel: known.includes(panel as RightPanel) ? (panel as RightPanel) : 'detail',
        sidebarWidth: clampPane(Number(sideW) || SIDEBAR_DEFAULT, SIDEBAR_MIN, SIDEBAR_MAX),
        rightWidth: clampPane(Number(rightW) || RIGHT_DEFAULT, RIGHT_MIN, RIGHT_MAX),
        sidebarTab: tab === 'servers' ? 'servers' : 'projects',
      })
      await get().refreshConnections()
      await get().restoreTabs()
    } catch (e) {
      set({ loading: false, loadError: errText(e) || t('common.loadFailed') })
    }
  },

  async refreshSnapshot() {
    try {
      const snapshot = await tree.snapshot()
      let synced = false
      set((s) => {
        const tabs = syncAgentTabs(s.tabs, snapshot.agents)
        synced = tabs !== s.tabs
        return { snapshot, tabs, loadError: '', ...reconcileTree(s, snapshot) }
      })
      if (synced) void get().persistTabs()
      // A newly added local host has no SSH connection event of its own.
      if (snapshot.servers.some((server) => !get().connections[server.id])) {
        await get().refreshConnections()
      }
    } catch (e) {
      get().toast('error', errText(e))
    }
  },

  async refreshConnections() {
    try {
      const list = await servers.connections()
      const map: Record<string, ConnStatus> = {}
      for (const c of list) map[c.serverId] = c
      set({ connections: map })
    } catch {
      /* connection view is best-effort */
    }
  },

  applyAgents(list) {
    // A folder launch in another client can create a project and workspace
    // together. Agent events only include the agents, not their parents.
    const { snapshot, loading } = get()
    if (!loading) {
      const known = new Set(snapshot.workspaces.map((w) => w.id))
      if (list.some((a) => !known.has(a.workspaceId))) void get().refreshSnapshot()
    }
    let synced = false
    set((s) => {
      const tabs = syncAgentTabs(s.tabs, list)
      synced = tabs !== s.tabs
      // Replacing the array unconditionally would hand every subscriber a new
      // snapshot object on each poll, even when nothing about the agents moved.
      if (!synced && sameAgents(s.snapshot.agents, list)) return s
      return { snapshot: { ...s.snapshot, agents: list }, tabs }
    })
    if (synced) void get().persistTabs()
    if (get().overview) return
    // A mark raised for the agent whose terminal is already in the focused
    // pane is telling someone to look at what they are looking at.
    const { tabs, activeTabId } = get()
    const active = tabs.find((t) => t.id === activeTabId)
    if (active?.kind === 'agent' && active.agentId) acknowledgeAgent(active.agentId)
  },

  desktopSupport: {},
  sidebarTab: 'projects',
  selectedServers: [],

  setSidebarTab(sidebarTab) {
    set({ sidebarTab })
    void tree.setSetting('sidebarTab', sidebarTab).catch(() => {})
  },

  setAllExpanded(keys, open) {
    set((s) => {
      const next = { ...s.expanded }
      for (const k of keys) next[k] = open
      return { expanded: next }
    })
  },

  toggleServerSelected(id) {
    set((s) => ({
      selectedServers: s.selectedServers.includes(id)
        ? s.selectedServers.filter((x) => x !== id)
        : [...s.selectedServers, id],
    }))
  },

  clearServerSelection() {
    set((s) => (s.selectedServers.length ? { selectedServers: [] } : s))
  },

  setDesktopSupport(serverId, has) {
    set((s) =>
      s.desktopSupport[serverId] === has
        ? s
        : { desktopSupport: { ...s.desktopSupport, [serverId]: has } },
    )
  },

  applyConnState(cs) {
    set((s) => {
      const connected = cs.state === 'connected'
      const prev = s.connections[cs.serverId]
      const prevState = s.connState[cs.serverId]
      const stateUnchanged =
        prevState?.state === cs.state && prevState?.detail === cs.detail
      if (stateUnchanged && prev?.connected === connected) return s

      // A fresh connection is a fresh chance to serve a desktop: forget what
      // the last probe found so the menu asks again rather than staying grey.
      const desktopSupport = { ...s.desktopSupport }
      if (connected && !prev?.connected) delete desktopSupport[cs.serverId]

      return {
        desktopSupport,
        connState: { ...s.connState, [cs.serverId]: cs },
        connections: {
          ...s.connections,
          [cs.serverId]: {
            serverId: cs.serverId,
            connected,
            leases: prev?.leases ?? 0,
          },
        },
      }
    })
  },

  select(selection) {
    set({ selection })
  },
  setRightPanel(rightPanel) {
    // Outside a terminal these tools are pages. Keep the terminal dock and
    // active session untouched when inspecting a host or running a command.
    if (get().overview) {
      set({ toolPage: rightPanel })
      return
    }
    set({ overview: false, rightPanel, rightOpen: true })
    // Remembered across restarts: whichever panel you work in is almost always
    // the one you want back.
    void tree.setSetting('rightPanel', rightPanel).catch(() => {})
  },
  toggleSidebar() {
    set((s) => ({ sidebarOpen: !s.sidebarOpen }))
  },
  toggleRight() {
    set((s) => ({ rightOpen: !s.rightOpen }))
  },

  // While a splitter is being dragged the width changes on every pointer move,
  // so only the final value is written to the settings table.
  setSidebarWidth(w, commit) {
    const next = clampPane(w, SIDEBAR_MIN, SIDEBAR_MAX)
    set({ sidebarWidth: next })
    if (commit) void tree.setSetting('sidebarWidth', String(next)).catch(() => {})
  },
  setRightWidth(w, commit) {
    const next = clampPane(w, RIGHT_MIN, RIGHT_MAX)
    set({ rightWidth: next })
    if (commit) void tree.setSetting('rightWidth', String(next)).catch(() => {})
  },
  setSearch(search) {
    set({ search })
  },
  toggleExpanded(key) {
    set((s) => ({ expanded: { ...s.expanded, [key]: !s.expanded[key] } }))
  },
  setExpanded(key, open) {
    set((s) => ({ expanded: { ...s.expanded, [key]: open } }))
  },
  setPaletteOpen(paletteOpen) {
    set({ paletteOpen })
  },

  toggleBroadcastTarget(target) {
    const key = targetKey(target)
    set((s) => ({
      broadcastTargets: s.broadcastTargets.some((t) => targetKey(t) === key)
        ? s.broadcastTargets.filter((t) => targetKey(t) !== key)
        : [...s.broadcastTargets, target],
    }))
  },
  setBroadcastTargets(broadcastTargets) {
    set({ broadcastTargets })
  },
  isBroadcastTarget(target) {
    const key = targetKey(target)
    return get().broadcastTargets.some((t) => targetKey(t) === key)
  },

  openTab(spec, opts) {
    // Opening an agent's terminal is the "click in and look" its badge asked for.
    if (spec.kind === 'agent' && spec.agentId) acknowledgeAgent(spec.agentId)
    // `newPane` is how the split picker opens things: the tab arrives beside
    // what is already on screen instead of replacing it. Silently ignored once
    // the grid is full, because the tab is still worth opening.
    const newPane = !!opts?.newPane && get().paneIds.length < MAX_PANES
    if (newPane) set({ paneZoom: false })
    // Re-focus an equivalent tab instead of stacking duplicates.
    const existing = get().tabs.find(tab => matchesTab(tab, spec))
    if (existing) {
      set((s) => ({
        overview: false,
        activeTabId: existing.id,
        paneIds: newPane
          ? addPane(s.paneIds, existing.id)
          : focusIntoPane(s.paneIds, s.activeTabId, existing.id),
      }))
      if (newPane) savePaneCount(get().paneIds.length)
      return existing.id
    }

    const id = spec.id ?? nextTabId()
    const tab: Tab = { ...spec, id, status: 'pending' }
    set((s) => ({
      overview: false,
      tabs: [...s.tabs, tab],
      activeTabId: id,
      paneIds: newPane ? addPane(s.paneIds, id) : focusIntoPane(s.paneIds, s.activeTabId, id),
    }))
    if (newPane) savePaneCount(get().paneIds.length)
    void get().persistTabs()
    return id
  },

  setTabState(id, patch) {
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }))
  },

  moveTab(from, to) {
    set((s) => {
      if (from === to || from < 0 || to < 0 || from >= s.tabs.length || to >= s.tabs.length) {
        return s
      }
      const tabs = [...s.tabs]
      const [moved] = tabs.splice(from, 1)
      tabs.splice(to, 0, moved)
      return { tabs }
    })
    void get().persistTabs()
  },

  async detachTab(id, x, y, width, height) {
    // Tearing a tab into its own native window only exists on the desktop; in
    // a browser the drop quietly does nothing.
    if (!isDesktop) return
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab) return
    if (tab.dirty) {
      get().setActiveTab(id)
      get().toast('info', t('tab.saveBeforeDetach'))
      return
    }
    try {
      await windows.detach(
        {
          title: tab.title,
          kind: tab.kind,
          serverId: tab.serverId,
          workspaceId: tab.workspaceId,
          agentId: tab.agentId,
          tmuxSession: tab.tmuxSession,
          command: tab.command ?? '',
          // Hand over the live PTY so the new window continues the same
          // session rather than opening a second one beside it.
          shellId: tab.shellId ?? '',
        },
        x,
        y,
        width,
        height,
      )
    } catch (e) {
      get().toast('error', errText(e))
      return
    }
    // A last edit may have arrived while the native window was opening.
    if (get().tabs.find(t => t.id === id)?.dirty) return
    // The tab now lives in the other window. Drop it here without closing the
    // shell, which the new window has taken over.
    const panesBefore = get().paneIds.length
    set((s) => {
      const tabs = s.tabs.filter((t) => t.id !== id)
      const active = s.activeTabId === id ? null : s.activeTabId
      const panes = reconcilePanes(tabs, s.paneIds, active)
      return { tabs, ...panes, paneZoom: panes.paneIds.length > 1 && s.paneZoom }
    })
    // Closing the tab a pane was showing collapses the split, and the collapsed
    // layout is the one worth coming back to.
    if (get().paneIds.length !== panesBefore) savePaneCount(get().paneIds.length)
    void get().persistTabs()
  },

  async closeTab(id) {
    const tab = get().tabs.find((t) => t.id === id)
    if (tab?.dirty) {
      get().setActiveTab(id)
      const ok = await confirmAction({
        title: t('tab.closeUnsaved.title', { name: tab.title.replace(/ •$/, '') }),
        message: t('tab.closeUnsaved.message'),
        tone: 'warning',
        confirmLabel: t('tab.closeUnsaved.discard'),
        cancelLabel: t('tab.closeUnsaved.keepEditing'),
      })
      if (!ok) return
    }
    if (tab?.shellId) {
      try {
        await terminal.close(tab.shellId)
      } catch {
        /* already gone */
      }
    }
    const panesBefore = get().paneIds.length
    set((s) => {
      const tabs = s.tabs.filter((t) => t.id !== id)
      const active = s.activeTabId === id ? null : s.activeTabId
      const panes = reconcilePanes(tabs, s.paneIds, active)
      return { tabs, ...panes, paneZoom: panes.paneIds.length > 1 && s.paneZoom }
    })
    // Closing the tab a pane was showing collapses the split, and the collapsed
    // layout is the one worth coming back to.
    if (get().paneIds.length !== panesBefore) savePaneCount(get().paneIds.length)
    void get().persistTabs()
  },

  setActiveTab(activeTabId) {
    // Choosing a tab that is already on screen focuses its pane. Choosing any
    // other one replaces what the focused pane is showing — which is what makes
    // a split usable with one tab strip rather than one per pane.
    set((s) => ({
      activeTabId,
      paneIds: activeTabId ? focusIntoPane(s.paneIds, s.activeTabId, activeTabId) : [],
    }))
    // Focusing an agent's terminal is looking at it: its badge has done its job.
    const tab = get().tabs.find((t) => t.id === activeTabId)
    if (tab?.kind === 'agent' && tab.agentId) acknowledgeAgent(tab.agentId)
  },

  splitPane() {
    const s = get()
    if (s.paneIds.length >= MAX_PANES) return false
    // A pane shows a tab, and there is one shell per tab, so a split cannot
    // conjure a second view of the same terminal. The next tab not already on
    // screen is the one that wants showing.
    const next = s.tabs.find((t) => !s.paneIds.includes(t.id))
    if (!next) return false
    get().splitWith(next.id)
    return true
  },

  requestSplit() {
    if (get().paneIds.length >= MAX_PANES) {
      get().toast('info', `${MAX_PANES} panes is the limit — close one before adding another`)
      return
    }
    // Nothing spare to show means the pane needs a session started for it, and
    // that is a question rather than a default: which host, which directory.
    if (!get().splitPane()) useDialogs.getState().open({ kind: 'split' })
  },

  splitWith(tabId) {
    // Asking for another pane is asking to see it beside the others, so a zoom
    // that would hide it on arrival ends here.
    set({ paneZoom: false })
    set((s) => {
      const paneIds = addPane(s.paneIds, tabId)
      // A full grid cannot take another pane, and focusing a tab that is not on
      // screen would leave the keyboard talking to something invisible. Show it
      // in the focused pane instead.
      if (!paneIds.includes(tabId)) {
        return { paneIds: focusIntoPane(s.paneIds, s.activeTabId, tabId), activeTabId: tabId }
      }
      return { paneIds, activeTabId: tabId }
    })
    savePaneCount(get().paneIds.length)
  },

  closePane(tabId) {
    set((s) => {
      if (s.paneIds.length <= 1) return {}
      const paneIds = s.paneIds.filter((id) => id !== tabId)
      // Closing a pane hides a tab; it does not close it. The shell stays
      // attached and the tab stays in the strip.
      const activeTabId = s.activeTabId === tabId ? paneIds[0] : s.activeTabId
      // One pane left is the un-split state, where a zoom means nothing.
      return { paneIds, activeTabId, paneZoom: paneIds.length > 1 && s.paneZoom }
    })
    savePaneCount(get().paneIds.length)
  },

  focusPane(delta) {
    const s = get()
    if (s.paneIds.length < 2) return
    const at = s.paneIds.indexOf(s.activeTabId ?? '')
    const next = s.paneIds[(at + delta + s.paneIds.length) % s.paneIds.length]
    // Zoomed, this steps through the panes one at a time at full size, which is
    // the other half of being able to read a crowded grid.
    if (next) set({ activeTabId: next })
  },

  toggleZoom() {
    set((s) => (s.paneIds.length > 1 ? { paneZoom: !s.paneZoom } : { paneZoom: false }))
  },

  setSplitAxis(splitAxis) {
    void tree.setSetting('splitAxis', splitAxis).catch(() => {})
    set({ splitAxis })
  },

  async persistTabs() {
    // A detached window holds one tab. Writing that as "the layout" would wipe
    // everything the main window has open the next time it starts.
    if (get().detached) return
    const tabs = get().tabs
    const payload: TerminalTab[] = tabs.map((t, i) => ({
      id: t.id,
      title: t.title,
      serverId: t.serverId,
      workspaceId: t.workspaceId,
      agentId: t.agentId,
      tmuxSession: t.tmuxSession,
      kind: t.kind,
      command: t.command ?? '',
      sort: i,
    }))
    try {
      await terminal.saveTabs(payload)
    } catch {
      /* layout persistence is best-effort */
    }
  },

  async restoreTabs() {
    // Startup can finish after a user has already opened their first tab.
    const initial = get().tabs
    if (initial.length) return
    try {
      const saved = await terminal.loadTabs()
      // tmux and agent tabs reattach to work that is still running remotely; a
      // file browser reopens at the directory you left it in, and an editor at
      // the file. A plain shell has no state to come back to, so it is not
      // restored.
      const restorable = saved.filter(
        (t) =>
          t.kind === 'tmux' || t.kind === 'agent' || t.kind === 'files' || t.kind === 'editor',
      )
      if (!restorable.length) return

      const [axis, count] = await Promise.all([
        tree.getSetting('splitAxis', 'cols'),
        tree.getSetting('paneCount', '1'),
      ])
      const panes = Math.min(Math.max(Number(count) || 1, 1), MAX_PANES)

      if (get().tabs !== initial) return
      set((s) => ({
        // The saved title and session are what the tab held when it was
        // written; the agent may have been renamed since, and the tree is the
        // authority on both.
        tabs: syncAgentTabs(
          restorable.map((t) => ({
            id: t.id,
            title: t.title,
            kind: t.kind as TabKind,
            serverId: t.serverId,
            workspaceId: t.workspaceId,
            agentId: t.agentId,
            tmuxSession: t.tmuxSession,
            command: t.command,
            status: 'pending' as TabStatus,
          })),
          s.snapshot.agents,
        ),
        activeTabId: restorable[0].id,
        // The split comes back with the same shape, filled by whatever
        // reattached. Restoring which tab was in which pane would be restoring
        // a snapshot of attention, which nobody misses.
        paneIds: restorable.slice(0, panes).map((t) => t.id),
        splitAxis: axis === 'rows' ? 'rows' : 'cols',
      }))
    } catch {
      /* nothing to restore */
    }
  },

  toast(tone, text) {
    const id = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    set((s) => ({ toasts: [...s.toasts, { id, tone, text }] }))
    setTimeout(() => get().dismissToast(id), tone === 'error' ? 9000 : 4500)
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },
}))

/** Refresh agent status for a server after an action that changes it. */
export async function refreshServerAgents(serverId: string) {
  try {
    const list = await agentApi.refresh(serverId)
    useAppStore.getState().applyAgents(list)
  } catch (e) {
    useAppStore.getState().toast('error', errText(e))
  }
}
