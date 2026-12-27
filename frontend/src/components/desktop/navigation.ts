import { create } from 'zustand'
import { allTasks, type Filters, type Task } from '../../lib/overview'
import { useAppStore, type RightPanel } from '../../store/useAppStore'

type Page = 'rooms' | 'tasks' | 'team' | 'hosts'
interface DesktopNav {
  page: Page
  inspect: boolean
  filters: Filters
  teamProject: string
  teamAgent: string
  hostId: string
  focusedHost: string
  settingsSection: string
  teamVisited: boolean
  collapsed: boolean
  focus: boolean
  settings: boolean
  toolsFromTerminal: boolean
  settingsFromTerminal: boolean
  toggleFocus: () => void
}

// Selection in the resource tree must not retarget a live terminal. Settings
// also keeps its caller, so transfer and update flows can return in place.
export const useDesktopNav = create<DesktopNav>((set) => ({
  page: 'rooms',
  inspect: false,
  filters: allTasks,
  teamProject: '',
  teamAgent: '',
  hostId: '',
  focusedHost: '',
  settingsSection: 'general',
  teamVisited: false,
  collapsed: false,
  focus: false,
  settings: false,
  toolsFromTerminal: false,
  settingsFromTerminal: false,
  toggleFocus: () => set(s => ({ focus: !s.focus })),
}))

function show(page: Page) {
  useDesktopNav.setState({ page, focus: false, settings: false, toolsFromTerminal: false })
  useAppStore.setState({ toolPage: null, overview: true })
}

export function openRooms() { show('rooms') }

export function openOverview(filters?: Filters) {
  if (filters) useDesktopNav.setState({ filters, inspect: false })
  show('tasks')
}

export function openTeam(projectId: string, teamAgent = '') {
  useDesktopNav.setState({ teamProject: projectId, teamAgent, teamVisited: true })
  show('team')
}

export function openHosts(hostId?: string) {
  if (hostId) useDesktopNav.setState({ hostId })
  show('hosts')
}

export function openSettings(settingsSection = 'general') {
  if (useDesktopNav.getState().settings && useAppStore.getState().overview) return
  useDesktopNav.setState({ settings: true, settingsSection, settingsFromTerminal: !useAppStore.getState().overview, focus: false })
  useAppStore.getState().setOverview(true)
}

export function closeSettings() {
  const { settingsFromTerminal } = useDesktopNav.getState()
  useDesktopNav.setState({ settings: false })
  if (settingsFromTerminal) useAppStore.getState().setOverview(false)
}

export function openTools(panel?: RightPanel) {
  const { overview, toolPage } = useAppStore.getState()
  useDesktopNav.setState(s => ({
    settings: false, focus: false,
    toolsFromTerminal: !overview || (!!toolPage && s.toolsFromTerminal),
  }))
  useAppStore.setState(s => ({ toolPage: panel ?? s.toolPage ?? 'metrics', overview: true }))
}

export function hostTool(serverId: string, panel: 'detail' | 'metrics' | 'tmux' | 'toolkit') {
  useAppStore.getState().select({ kind: 'server', id: serverId })
  openTools(panel)
}

export function closeTools() {
  const { toolsFromTerminal } = useDesktopNav.getState()
  useDesktopNav.setState({ toolsFromTerminal: false })
  useAppStore.setState({ toolPage: null })
  if (toolsFromTerminal) useAppStore.getState().setOverview(false)
}

export function openTask({ agent, workspace }: Task) {
  const store = useAppStore.getState()
  if (store.overview) useAppStore.setState({ rightPanel: 'detail' })
  store.select({ kind: 'agent', id: agent.id })
  store.openTab({
    kind: 'agent', title: agent.name, serverId: workspace.serverId, workspaceId: workspace.id,
    agentId: agent.id, tmuxSession: agent.tmuxSession,
  })
}
