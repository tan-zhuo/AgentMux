import { create } from 'zustand'
import { allTasks, type Filters, type Task } from '../../lib/overview'
import { useAppStore, type RightPanel } from '../../store/useAppStore'

type Page = 'rooms' | 'projects' | 'tasks' | 'team' | 'hosts'
type UtilityPage = 'settings' | 'accounts'
export type TeamView = 'library' | 'history' | 'advanced'
interface DesktopNav {
  page: Page
  teamView: TeamView
  inspect: boolean
  filters: Filters
  focusedProject: string
  teamProject: string
  teamAgent: string
  hostId: string
  focusedHost: string
  settingsSection: string
  teamVisited: boolean
  collapsed: boolean
  focus: boolean
  utility: UtilityPage | null
  toolsFromTerminal: boolean
  utilityFromTerminal: boolean
  toggleFocus: () => void
}

// Selection in the resource tree must not retarget a live terminal. Settings
// and account access each leave the current workspace in place underneath.
export const useDesktopNav = create<DesktopNav>((set) => ({
  page: 'rooms',
  teamView: 'library',
  inspect: false,
  filters: allTasks,
  focusedProject: '',
  teamProject: '',
  teamAgent: '',
  hostId: '',
  focusedHost: '',
  settingsSection: 'general',
  teamVisited: false,
  collapsed: false,
  focus: false,
  utility: null,
  toolsFromTerminal: false,
  utilityFromTerminal: false,
  toggleFocus: () => set(s => ({ focus: !s.focus })),
}))

function show(page: Page) {
  useDesktopNav.setState({ page, focus: false, utility: null, toolsFromTerminal: false })
  useAppStore.setState({ toolPage: null, overview: true })
}

export function openRooms() { show('rooms') }
export function openProject(id: string) {
  useDesktopNav.setState({ focusedProject: id })
  show('projects')
}
export function openProjects() { openProject('') }

export function openOverview(filters?: Filters) {
  if (filters) useDesktopNav.setState({ filters, inspect: false })
  show('tasks')
}

export function openTeam(projectId: string, teamAgent = '', teamView: TeamView = 'advanced') {
  useDesktopNav.setState({ teamProject: projectId, teamAgent, teamVisited: true, teamView })
  show('team')
}

export function openHosts(hostId?: string) {
  if (hostId) useDesktopNav.setState({ hostId })
  show('hosts')
}

// A request to reveal a specific row clears filters. Keep them intact when
// returning from a sibling tab to the host that was already visible.
export function openHostList(serverId?: string) {
  const { page, focusedHost } = useDesktopNav.getState()
  openHosts(page === 'hosts' && serverId === focusedHost ? undefined : serverId)
}

function openUtility(utility: UtilityPage, settingsSection = 'general') {
  const store = useAppStore.getState()
  useDesktopNav.setState(s => ({
    utility, settingsSection, focus: false,
    // A second click, or a switch between the two pages, keeps the caller.
    utilityFromTerminal: !store.overview || (!!s.utility && s.utilityFromTerminal),
  }))
  store.setOverview(true)
}

export function openSettings(section = 'general') { openUtility('settings', section) }
export function openAccountAccess() { openUtility('accounts') }

export function closeUtility() {
  const { utility, utilityFromTerminal } = useDesktopNav.getState()
  if (!utility) return
  useDesktopNav.setState({ utility: null, utilityFromTerminal: false })
  if (utilityFromTerminal) useAppStore.getState().setOverview(false)
}

export function openTools(panel?: RightPanel) {
  const { overview, toolPage } = useAppStore.getState()
  useDesktopNav.setState(s => ({
    utility: null, focus: false,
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
