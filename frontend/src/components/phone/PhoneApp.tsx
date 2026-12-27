import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ellipsis, MessageCircleMore, PanelsTopLeft, Server, SquareTerminal } from 'lucide-react'
import { collectTasks } from '../../lib/overview'
import { isDesktopKind } from '../../lib/types'
import { useAppStore, type RightPanel } from '../../store/useAppStore'
import { useConfirm } from '../../store/useConfirm'
import { useContextMenu } from '../../store/useContextMenu'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { useTermKeys } from '../../store/useTermKeys'
import { TaskDetail } from '../desktop/TaskDetail'
import { closeTools, useDesktopNav } from '../desktop/navigation'
import { TeamCenter } from '../TeamCenter'
import { LoadFailure } from '../LoadFailure'
import { RoomHub } from '../rooms/RoomHub'
import { useChannels } from '../rooms/useChannels'
import { PhoneResources } from './PhoneResources'
import { PhoneHome } from './PhoneHome'
import { PhoneSessions, PhoneTerminal } from './PhoneSessions'
import { SettingsPage } from '../SettingsPage'
import { ToolPage } from '../ToolPage'
import { PhoneTools } from './PhoneTools'
import './phone.css'

const destinations = [
  ['rooms', MessageCircleMore, 'room.title'],
  ['home', PanelsTopLeft, 'phone.tasks'],
  ['sessions', SquareTerminal, 'overview.terminal'],
  ['resources', Server, 'phone.resources'],
  ['more', Ellipsis, 'common.more'],
] as const
type Page = (typeof destinations)[number][0] | 'team'

function setTool(toolPage: RightPanel | null) {
  if (!toolPage) useDesktopNav.setState({ toolsFromTerminal: false })
  useAppStore.setState({ toolPage })
}

export function PhoneApp() {
  const t = useT()
  const [page, setPage] = useState<Page>('rooms')
  const tool = useAppStore(s => s.toolPage)
  const [settings, setSettings] = useState(false)
  const [section, setSection] = useState('general')
  const [agentId, setAgentId] = useState('')
  const [entry, setEntry] = useState<{ project: string; agent: string; from: Page }>()
  const openSettings = () => { setSection('general'); setSettings(true) }
  useEffect(() => {
    const model = () => { setSection('model'); setSettings(true) }
    window.addEventListener('agentmux:model-settings', model)
    return () => window.removeEventListener('agentmux:model-settings', model)
  }, [])
  const [teamVisited, setTeamVisited] = useState(false)
  const loadError = useAppStore(s => s.loadError)
  const snapshot = useAppStore(s => s.snapshot)
  const connections = useAppStore(s => s.connections)
  const overview = useAppStore(s => s.overview)
  const activeId = useAppStore(s => s.activeTabId)
  const fileOrigin = useRef<string | null>(null)
  function leaveSession() {
    const store = useAppStore.getState()
    const origin = fileOrigin.current
    if (origin && store.tabs.some(tab => tab.id === origin)) store.setActiveTab(origin)
    else store.setOverview(true)
  }
  const tasks = useMemo(() => collectTasks(snapshot, connections), [snapshot, connections])
  const task = tasks.find(a => a.agent.id === agentId)
  function inspect(id: string) {
    useAppStore.getState().select({ kind: 'agent', id })
    setAgentId(id)
  }
  const waiting = tasks.filter(a => a.state === 'waiting').length
  const hosts = snapshot.servers.filter(s => !isDesktopKind(s.kind))
  const first = !hosts.length ? 'server' : !snapshot.projects.length ? 'project'
    : !snapshot.workspaces.length ? 'workspace' : 'agent'
  const createLabel = t(({ server: 'server.addHost', project: 'project.new', workspace: 'workspace.new', agent: 'agent.new' } as const)[first])

  function create() {
    const open = useDialogs.getState().open
    if (first === 'workspace') open({ kind: first, projectId: snapshot.projects[0].id })
    else if (first === 'agent') open({ kind: first, workspaceId: snapshot.workspaces[0].id })
    else open({ kind: first })
  }

  const navigate = useCallback((next: Page) => {
    setTool(null)
    setSettings(false)
    setAgentId('')
    if (next === 'team') {
      setTeamVisited(true)
      setEntry(undefined)
    }
    setPage(next)
    useAppStore.getState().setOverview(true)
  }, [])

  // Commands and shared editors already request a specific panel or open a
  // tab. Route those requests to full pages, keeping the caller underneath.
  useEffect(() => {
    useAppStore.setState({ rightOpen: false, sidebarOpen: false })
    return useAppStore.subscribe((s, prev) => {
      // An editor opened from a directory returns to that exact listing.
      // Opening the same editor from Sessions returns to Sessions.
      if (s.overview) fileOrigin.current = null
      else if (s.activeTabId !== prev.activeTabId) {
        const from = prev.tabs.find(tab => tab.id === prev.activeTabId)
        const to = s.tabs.find(tab => tab.id === s.activeTabId)
        fileOrigin.current = !prev.overview && from?.kind === 'files' && to?.kind === 'editor' ? from.id : null
      }
      if (s.toolPage && s.toolPage !== prev.toolPage) setSettings(false)
      if (s.rightOpen && !prev.rightOpen) {
        setTool(s.rightPanel)
        useAppStore.setState({ rightOpen: false, overview: true })
      } else if (s.sidebarOpen && !prev.sidebarOpen) {
        useAppStore.setState({ sidebarOpen: false, overview: true })
        setSettings(false)
        setAgentId('')
        setPage('resources')
        setTool(null)
      } else if (!s.overview && !s.activeTabId) {
        useAppStore.setState({ overview: true })
        setSettings(false)
        setAgentId('')
        setPage('sessions')
        setTool(null)
      }
    })
  }, [])

  // Android Back dismisses only the top layer. At the root, let Android
  // background the activity rather than traversing the WebView's login URLs.
  useEffect(() => {
    function back(e: Event) {
      if (e.defaultPrevented) return
      const menu = useContextMenu.getState()
      const confirm = useConfirm.getState()
      const keys = useTermKeys.getState()
      const dialogs = useDialogs.getState()
      const store = useAppStore.getState()
      const sheet = document.querySelector<HTMLDialogElement>('dialog[open]')
      const find = document.querySelector<HTMLButtonElement>('.ph-terminal [data-close-find]')
      if (menu.open) menu.hide()
      else if (confirm.request) confirm.settle(false)
      else if (keys.textView) keys.closeTextView()
      else if (store.paletteOpen) store.setPaletteOpen(false)
      else if (dialogs.dialog) dialogs.close()
      else if (sheet) sheet.close()
      else if (!store.overview && find) find.click()
      else if (!store.overview) leaveSession()
      else if (settings) setSettings(false)
      else if (tool) closeTools()
      else if (task) setAgentId('')
      else if (window.dispatchEvent(new Event('phone:back', { cancelable: true }))) {
        if (page === 'rooms') return
        if (page === 'team' && entry) {
          setPage(entry.from)
          setAgentId(entry.agent)
        } else setPage('rooms')
      }
      e.preventDefault()
    }
    const home = () => navigate('home')
    window.addEventListener('phone:home', home)
    window.addEventListener('agentmux:back', back)
    return () => {
      window.removeEventListener('phone:home', home)
      window.removeEventListener('agentmux:back', back)
    }
  }, [tool, page, settings, navigate, task, entry])

  const focused = !overview && !!activeId
  const covered = focused || !!tool || settings || !!task
  const channels = useChannels(page === 'rooms' && !covered)
  return (
    <div className="phone-app">
      <div className="ph-pages" inert={covered} hidden={covered}>
        <div className="ph-page" hidden={page !== 'rooms'}>
          {loadError ? <LoadFailure error={loadError} /> : <RoomHub channels={channels} tasks={tasks} active={page === 'rooms' && !covered} inspect={inspect}
            create={create} createLabel={createLabel} advanced={() => navigate('team')} />}
        </div>
        <div className="ph-page" hidden={page !== 'home'}>
          <PhoneHome inspect={inspect} onSettings={openSettings} tasks={tasks} create={create} createLabel={createLabel} />
        </div>
        {teamVisited && <div className="ph-page" hidden={page !== 'team'}>
          <TeamCenter phone linked={channels.linked} projectId={entry?.project} agentId={entry?.agent} active={page === 'team' && !covered} tasks={tasks} create={create} createLabel={createLabel} />
        </div>}
        {page === 'sessions' && <PhoneSessions />}
        <div className="ph-page" hidden={page !== 'resources'}>
          <PhoneResources active={!covered && page === 'resources'} inspect={inspect} onTools={() => navigate('more')} />
        </div>
        {page === 'more' && <PhoneTools onSettings={openSettings} open={setTool} />}
      </div>
      {!focused && settings && <SettingsPage phone initial={section} back={() => setSettings(false)} />}
      {!focused && tool && <div hidden={settings} className="ph-page"><ToolPage phone panel={tool} back={closeTools} /></div>}
      {!focused && !settings && !tool && task && <div className="ph-control">
        <TaskDetail phone task={task} back={() => setAgentId('')} onTeam={() => {
          navigate('team')
          setEntry({ project: task.project.id, agent: task.agent.id, from: page })
        }} />
      </div>}
      {!focused && <nav className="ph-nav" aria-label={t('overview.menu')}>
        {destinations.map(([key, Icon, label]) => (
          <button key={key} aria-current={page === key || (page === 'team' && key === 'rooms') ? 'page' : undefined} onClick={() => navigate(key)}>
            <span><Icon size={22} strokeWidth={page === key ? 2.2 : 1.8} />
              {key === 'home' && waiting > 0 && <i aria-label={t('overview.waiting')} />}
            </span>
            {t(label)}
          </button>
        ))}
      </nav>}
      <PhoneTerminal back={leaveSession} focused={focused} onSessions={() => navigate('sessions')}
        onAgent={id => {
          setSettings(false)
          setTool(null)
          inspect(id)
          useAppStore.getState().setOverview(true)
        }} />
    </div>
  )
}
