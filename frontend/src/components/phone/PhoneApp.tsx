import { useMessageLabels } from '../rooms/messageLabels'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ellipsis, FolderKanban, MessageCircleMore, Network, Server } from 'lucide-react'
import { collectTasks, type Filters } from '../../lib/overview'
import { isDesktopKind } from '../../lib/types'
import { useAppStore, type RightPanel } from '../../store/useAppStore'
import { useConfirm } from '../../store/useConfirm'
import { useContextMenu } from '../../store/useContextMenu'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { useTermKeys } from '../../store/useTermKeys'
import { TaskDetail } from '../desktop/TaskDetail'
import { closeTools, useDesktopNav, type TeamView } from '../desktop/navigation'
import { Collaboration } from '../rooms/Collaboration'
import { TeamCenter } from '../TeamCenter'
import { LoadFailure } from '../LoadFailure'
import { AccountAccess } from '../rooms/AccountAccess'
import { RoomHub } from '../rooms/RoomHub'
import { useSearchNavigation } from '../useSearchNavigation'
import { useChannels } from '../rooms/useChannels'
import { ProjectDashboard } from '../ProjectDashboard'
import { PhoneResources } from './PhoneResources'
import { PhoneHome } from './PhoneHome'
import { PhoneSessions, PhoneTerminal } from './PhoneSessions'
import { SettingsPage } from '../SettingsPage'
import { ToolPage } from '../ToolPage'
import { PhoneMore, PhoneTools } from './PhoneTools'
import './phone.css'
import './phoneLayout.css'

const destinations = [
  ['rooms', MessageCircleMore, 'room.title'],
  ['home', FolderKanban, 'overview.projects'],
  ['team', Network, 'team.short'],
  ['resources', Server, 'phone.resources'],
  ['more', Ellipsis, 'common.more'],
] as const
type Page = (typeof destinations)[number][0] | 'sessions' | 'tools' | 'accounts'

const pinKey = 'agentmux.overview.pins'
function readPins(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(pinKey) ?? '[]')
    if (Array.isArray(value)) return value.filter(v => typeof v === 'string')
  } catch { /* Private browsing. */ }
  return []
}

function setTool(toolPage: RightPanel | null) {
  if (!toolPage) useDesktopNav.setState({ toolsFromTerminal: false })
  useAppStore.setState({ toolPage })
}

export function PhoneApp() {
  const t = useT()
  const [page, setPage] = useState<Page>('rooms')
  const [chat, showChat] = useState(false)
  const [chatOrigin, setChatOrigin] = useState<'home' | 'team' | 'resources'>()
  const [accessOrigin, setAccessOrigin] = useState<'more' | 'resources'>('more')
  const [projectId, chooseProject] = useState('')
  const [projectTasks, showTasks] = useState<Filters>()
  const [fromDashboard, setFromDashboard] = useState(false)
  const [pins, setPins] = useState(readPins)
  function togglePin(id: string) {
    const next = pins.includes(id) ? pins.filter(p => p !== id) : [...pins, id]
    setPins(next)
    try { localStorage.setItem(pinKey, JSON.stringify(next)) } catch { /* Session only. */ }
  }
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
  const [teamView, setTeamView] = useState<TeamView>('library')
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

  const navigate = useCallback((destination: Page | 'inbox', origin?: 'home' | 'team' | 'resources') => {
    const next = destination === 'inbox' ? 'rooms' : destination
    if (next === 'rooms') {
      setChatOrigin(origin)
      showChat(destination !== 'inbox')
    }
    if (next === 'accounts') setAccessOrigin(origin === 'resources' ? origin : 'more')
    setTool(null)
    setSettings(false)
    setAgentId('')
    setFromDashboard(false)
    if (next === 'home') showTasks(undefined)
    // The host list has no target. Don't reuse a previous workspace or terminal.
    if (next === 'tools') useAppStore.getState().select({ kind: 'none' })
    if (next === 'team') {
      setTeamVisited(true)
      setTeamView('library')
      setEntry(undefined)
    }
    setPage(next)
    useAppStore.getState().setOverview(true)
  }, [])

  const leaveChat = useCallback(() => {
    showChat(false)
    if (chatOrigin) setPage(chatOrigin)
    setChatOrigin(undefined)
  }, [chatOrigin])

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
        setPage('resources')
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
      else if (page === 'sessions' || page === 'tools') setPage('resources')
      else if (window.dispatchEvent(new Event('phone:back', { cancelable: true }))) {
        if (fromDashboard && page === 'team') navigate('home')
        else if (page === 'rooms') {
          if (!chat) return
          leaveChat()
        } else if (page === 'home' && projectTasks) showTasks(undefined)
        else if (page === 'accounts') setPage(accessOrigin)
        else if (page === 'team' && entry) {
          setPage(entry.from)
          setAgentId(entry.agent)
        } else { setPage('rooms'); showChat(false) }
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
  }, [tool, page, settings, navigate, task, entry, projectTasks, fromDashboard, chat, leaveChat, accessOrigin])

  const focused = !overview && !!activeId
  const covered = focused || !!tool || settings || !!task
  const channels = useChannels(!covered && (page === 'rooms' || page === 'accounts' || page === 'team' || page === 'home'))
  const tx = useMessageLabels()
  const root = !covered && page !== 'accounts' && page !== 'tools' && page !== 'sessions' && !(page === 'rooms' && (chat || channels.edit))
  useSearchNavigation(channels,{ navigate,project:chooseProject,advanced:()=>setTeamView('advanced'),settings:openSettings })
  return (
    <div className="phone-app">
      <div className="ph-pages" inert={covered} hidden={covered}>
        <div className="ph-page" hidden={page !== 'rooms'}>
          {loadError ? <LoadFailure error={loadError} /> : <RoomHub mobile={{ chat, open: () => { setChatOrigin(undefined); showChat(true) }, back: leaveChat }}
            channels={channels} tasks={tasks} active={page === 'rooms' && !covered} inspect={inspect}
            create={create} createLabel={createLabel} advanced={run => { navigate('team'); if (run) setTeamView('advanced') }} />}
        </div>
        <div className="ph-page" hidden={page !== 'home'}>
          {projectTasks ?
            <PhoneHome inspect={inspect} onSettings={openSettings} tasks={tasks} initial={projectTasks} back={() => showTasks(undefined)}
              pins={pins} togglePin={togglePin} /> :
            page === 'home' && <ProjectDashboard active={!covered} projectId={projectId} choose={chooseProject} onInspect={inspect} tasks={tasks} channels={channels} onTasks={showTasks} pins={pins} togglePin={togglePin}
              onChat={id => { channels.pick(id); navigate('rooms', 'home') }}
              onRun={run => { channels.link(run); navigate('team'); setTeamView('advanced'); setFromDashboard(true) }} />}
        </div>
        {teamVisited && <div className="ph-page" hidden={page !== 'team'}>
          <Collaboration view={teamView} choose={setTeamView} channels={channels} tasks={tasks} active={page === 'team' && !covered} openChat={() => navigate('rooms', 'team')}>
            <TeamCenter phone linked={channels.linked} projectId={entry?.project} agentId={entry?.agent} active={page === 'team' && !covered && teamView === 'advanced'} tasks={tasks} create={create} createLabel={createLabel} />
          </Collaboration>
        </div>}
        {page === 'sessions' && <PhoneSessions back={() => navigate('resources')} />}
        <div className="ph-page" hidden={page !== 'resources'}>
          <PhoneResources active={!covered && page === 'resources'} inspect={inspect}
            onAccounts={()=>navigate('accounts','resources')} onGroup={id=>{channels.pick(id);navigate('rooms','resources')}} onTools={() => navigate('tools')} onSessions={() => navigate('sessions')} />
        </div>
        {page === 'tools' && <PhoneTools open={setTool} back={() => navigate('resources')} />}
        {page === 'more' && <PhoneMore open={setTool} onSettings={openSettings} onAccess={() => navigate('accounts')} />}
        {page === 'accounts' && !covered && <div className="ph-page">
          <AccountAccess channels={channels} onBack={() => navigate(accessOrigin)} />
        </div>}
      </div>
      {!focused && settings && <SettingsPage phone section={section} choose={setSection} back={() => setSettings(false)} />}
      {!focused && tool && <div hidden={settings} className="ph-page"><ToolPage phone panel={tool} back={closeTools} /></div>}
      {!focused && !settings && !tool && task && <div className="ph-control">
        <TaskDetail phone task={task} back={() => setAgentId('')} onTeam={() => {
          navigate('team')
          setTeamView('advanced')
          setEntry({ project: task.project.id, agent: task.agent.id, from: page })
        }} />
      </div>}
      {root && <nav className="ph-nav" aria-label={t('overview.menu')}>
        {destinations.map(([key, Icon, label]) => (
          <button key={key} aria-current={page === key ? 'page' : undefined} onClick={() => { if (key === 'home') chooseProject(''); navigate(key === 'rooms' ? 'inbox' : key) }}>
            <span><Icon size={22} strokeWidth={page === key ? 2.2 : 1.8} />
              {key === 'home' && waiting > 0 && <i aria-label={t('overview.waiting')} />}
            </span>
            {key === 'rooms' ? tx('rooms') : t(label)}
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
