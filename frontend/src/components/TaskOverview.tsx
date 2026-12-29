import clsx from 'clsx'
import {
  ArrowLeft, ChevronDown, ChevronRight, ChevronsLeft, Clock3, Folder,
  FolderTree, Layers, LayoutDashboard, Menu, MessageCircleMore, Network, PanelLeft, Pin, Plus,
  RefreshCw, Search, Server, Settings, ShieldCheck, X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyEvent, type ReactNode } from 'react'
import { agents, errText } from '../lib/api'
import type { TFunc } from '../lib/i18n'
import { allTasks, collectTasks, desktopTasks, validFilters, type Filters, type Task } from '../lib/overview'
import { isDesktopKind } from '../lib/types'
import type { NavigationPanes } from '../lib/panes'
import { usePanelWidth } from '../lib/usePanelWidth'
import { Splitter } from './Splitter'
import { useViewport } from '../lib/useCompact'
import { selectedServerId, useAppStore } from '../store/useAppStore'
import { useConfirm } from '../store/useConfirm'
import { useTermKeys } from '../store/useTermKeys'
import { useDialogs } from '../store/useDialogs'
import { useT } from '../store/useI18n'
import { SelfAvatar } from './rooms/RoomParts'
import { useMessageLabels } from './rooms/messageLabels'
import { useAccountText } from './rooms/accountText'
import { AccountAccess } from './rooms/AccountAccess'
import { Collaboration } from './rooms/Collaboration'
import { RoomHub } from './rooms/RoomHub'
import { useChannels } from './rooms/useChannels'
import { LoadFailure } from './LoadFailure'
import { TeamCenter } from './TeamCenter'
import { CliMark } from './desktop/CliMark'
import { Hosts } from './desktop/Hosts'
import { useSearchNavigation } from './useSearchNavigation'
import { HostViews } from './desktop/HostViews'
import { statusLabel } from '../lib/agentStatus'
import { TaskDetail } from './desktop/TaskDetail'
import { SettingsPage } from './SettingsPage'
import { DesktopTools } from './ToolPage'
import { closeUtility, openAccountAccess, openHostList, openHosts, openOverview, openProject, openProjects, openRooms, openSettings, openTask, openTeam, openTools, useDesktopNav } from './desktop/navigation'
import { ProjectDashboard } from './ProjectDashboard'
import { useProjectLabels } from './projectText'
import './desktop/desktop.css'
import './desktop/dock.css'

const pinKey = 'agentmux.overview.pins'

function loadPins(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(pinKey) ?? '[]')
    if (Array.isArray(ids)) return ids.filter(id => typeof id === 'string')
  } catch { /* Storage can be disabled in the webview. */ }
  return []
}

function elapsed(t: TFunc, now: number, since?: number | null) {
  if (!since) return t('overview.waiting')
  const n = Math.floor((now / 1000 - since) / 60)
  if (n < 1) return t('overview.now')
  return n < 60 ? t('overview.minutes', { n }) : t('overview.hours', { n: Math.floor(n / 60) })
}

function TaskRow({ task, now, selected, choose }: {
  task: Task; now: number; selected: boolean; choose: (keyboard: boolean) => void
}) {
  const t = useT()
  const { agent, cli, state, host, workspace, project } = task
  const waiting = state === 'waiting'
  return (
    <button className="d-task" data-state={state} aria-pressed={selected}
      title={`${agent.name} · ${cli} · ${host.name} · ${workspace.remotePath}`}
      data-agent={agent.id} onClick={e => choose(e.detail === 0)} onDoubleClick={() => openTask(task)}>
      <CliMark cli={cli} />
      <span className="d-task-name">{agent.name}<small>{waiting && project.name}<span className="d-compact-context">{[waiting && project.name, cli, workspace.name].filter(Boolean).join(' · ')}</span></small></span>
      <span className="d-cli">{cli || t('overview.other')}</span>
      <span className="d-machine">{workspace.name || workspace.remotePath}</span>
      <span className="d-state" title={statusLabel(task, t)}>
        {waiting ? <Clock3 size={14} /> : <i className="d-dot" />}
        <span className="truncate">{waiting ? elapsed(t, now, agent.waitingSince) : statusLabel(task, t)}</span>
      </span>
    </button>
  )
}

function Picker({ value, items, onChange, label }: {
  value: string; items: { id: string; name: string }[]; onChange: (value: string) => void; label: string
}) {
  return <label className="d-picker">
    <span className="truncate">{items.find(item => item.id === value)?.name ?? label}</span>
    <ChevronDown size={15} />
    <select value={value} aria-label={label} onChange={e => onChange(e.target.value)}>
      <option value="">{label}</option>
      {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  </label>
}

export function WorkspaceHeader() {
  const t = useT()
  const tab = useAppStore(s => s.tabs.find(item => item.id === s.activeTabId))
  const snapshot = useAppStore(s => s.snapshot)
  const tree = useAppStore(s => s.sidebarOpen)
  const toggle = useAppStore(s => s.toggleSidebar)
  const host = snapshot.servers.find(h => h.id === tab?.serverId)
  const workspace = snapshot.workspaces.find(w => w.id === tab?.workspaceId)
  const project = snapshot.projects.find(p => p.id === workspace?.projectId)
  const page = useDesktopNav(s => s.page)
  const tool = useAppStore(s => s.toolPage)
  const origin = tool ? t(`tools.${tool}`) : page === 'rooms' ? t('room.title') : page === 'hosts' ? t('hosts.title') : page === 'team' ? t('team.short') : page === 'projects' ? t('overview.projects') : ''
  const back = origin ? t('control.return', { page: origin }) : t('desk.home')
  return <header className="d-header d-work-header">
    <HostViews view="terminal" serverId={tab?.serverId} />
    {host && <div className="d-crumb" aria-label={t('desk.resourcePath')}>
      {project && <><Folder size={14} aria-label={t('workspace.project')} /><button title={project.name} onClick={() => openProject(project.id)}>{project.name}</button><ChevronRight size={14} /></>}
      <Server size={14} aria-label={t('overview.hosts')} /><button title={host.name} onClick={() => openHosts(host.id)}>{host.name}</button>
      {workspace && <><ChevronRight size={14} /><Layers size={14} aria-label={t('control.workspace')} /><button title={workspace.remotePath}
        onClick={() => openOverview({ ...allTasks, project: workspace.projectId, host: host.id, workspace: workspace.id })}>{workspace.name || workspace.remotePath}</button></>}
    </div>}
    <button className="d-btn" title={t('title.toggleSidebar')} aria-pressed={tree} onClick={toggle}>
      <FolderTree size={16} /><span>{t('desk.tree')}</span>
    </button>
    {(page !== 'hosts' || tool) && <button className="d-btn" aria-label={back} onClick={() => origin ? useAppStore.getState().setOverview(true) : openOverview()}>
      <LayoutDashboard size={16} /><span>{back}</span>
    </button>}
  </header>
}

// Record focus before a modal mounts. Keep every background control,
// including xterm's hidden textarea, inert until the last sheet closes.
function useDesktopShell() {
  const shell = useRef<HTMLDivElement>(null)
  const dialog = useDialogs(s => !!s.dialog)
  const palette = useAppStore(s => s.paletteOpen)
  const confirm = useConfirm(s => !!s.request)
  const text = useTermKeys(s => !!s.textView)
  const blocked = dialog || palette || confirm || text
  useLayoutEffect(() => {
    const root = shell.current
    if (!root || !blocked) return
    const previous = document.activeElement
    root.inert = true
    return () => {
      root.inert = false
      // React may restore the closing sheet's selection during the commit.
      queueMicrotask(() => {
        if (!root.inert && previous instanceof HTMLElement && root.contains(previous)) {
          previous.focus({ preventScroll: true })
        }
      })
    }
  }, [blocked])
  return shell
}

/** One navigation rail for the whole desktop, including the active terminal.
 * Keep both the filtered list and the workspace mounted when switching views. */
export function TaskOverview({ layout, children }: { layout: NavigationPanes; children: ReactNode }) {
  const { rail, menu: strip, projects: projectPane } = layout
  const projectText = useProjectLabels()
  const t = useT()
  const overview = useAppStore(s => s.overview)
  const snapshot = useAppStore(s => s.snapshot)
  const loading = useAppStore(s => s.loading)
  const loadError = useAppStore(s => s.loadError)
  const connections = useAppStore(s => s.connections)
  const openDialog = useDialogs(s => s.open)
  const shell = useDesktopShell()
  const { page, filters: requested, teamVisited, teamView, teamProject, teamAgent, utility, settingsSection, collapsed, focus } = useDesktopNav()
  const tool = useAppStore(s => s.toolPage)
  const active = !overview ? 'terminal' : utility ?? (tool ? 'tools' : page)
  const inHosts = active === 'hosts' || active === 'terminal' || active === 'tools'
  const toolHost = useAppStore(s => active === 'tools' ? selectedServerId(s) : '')
  const home = active === 'tasks'
  const dashboard = active === 'projects'
  const accounts = active === 'accounts'
  const channels = useChannels(active === 'rooms' || dashboard || accounts || active === 'team')
  useSearchNavigation(channels)
  const access = useAccountText()
  const tx = useMessageLabels()
  const docked = !!rail && projectPane && (active === 'tools' || active === 'terminal' || home || (active === 'team' && teamView === 'advanced'))
  const focusedProject = useDesktopNav(s => s.focusedProject)
  useEffect(() => {
    const model = () => openSettings('model')
    window.addEventListener('agentmux:model-settings', model)
    return () => window.removeEventListener('agentmux:model-settings', model)
  }, [])
  const available = useViewport(width => width - rail)
  const hostWidth = useViewport(width=>width-(rail ? strip.value : 0))
  const narrow = available < 720
  const inspector = usePanelWidth('taskDetail', 292, Math.min(640, available - 408),
    Math.max(328, Math.round(available * .34)))
  const [pins, setPins] = useState(loadPins)
  const [closed, setClosed] = useState<string[]>([])
  const [selection, select] = useState('')
  const inspect = useDesktopNav(s => s.inspect)
  const setInspect = (value: boolean) => useDesktopNav.setState({ inspect: value })
  const tab = useAppStore(s => s.tabs.find(item => item.id === s.activeTabId))
  const activeSpace = active === 'terminal' ? snapshot.workspaces.find(w => w.id === tab?.workspaceId) : undefined
  const focusedHost = useDesktopNav(s => s.focusedHost)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)
  const drawer = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const tasks = useMemo(() => collectTasks(snapshot, connections), [snapshot, connections])
  const filters = loading ? requested : validFilters(requested, snapshot, tasks)
  useEffect(() => {
    if (filters !== requested) useDesktopNav.setState({ filters })
  }, [filters, requested])
  const { counts, remaining, waiting, selectedTask } = useMemo(
    () => desktopTasks(tasks, filters, selection), [tasks, filters, selection],
  )
  const projects = useMemo(() => {
    const totals = new Map<string, number>()
    for (const { project } of tasks) totals.set(project.id, (totals.get(project.id) ?? 0) + 1)
    return snapshot.projects.map((p, index) => ({
      ...p, size: totals.get(p.id) ?? 0, pinned: pins.includes(p.id), tone: index % 3,
    })).sort((a, b) => Number(b.pinned) - Number(a.pinned))
  }, [tasks, snapshot.projects, pins])
  const hosts = snapshot.servers.filter(s => !isDesktopKind(s.kind))
  const online = hosts.filter(h => connections[h.id]?.connected)
  const clis = [...new Set(tasks.filter(task => !filters.project || task.project.id === filters.project)
    .map(task => task.cli).filter(Boolean))].sort()
  const selected = projects.find(p => p.id === filters.project)
  const current = selectedTask ?? waiting[0] ?? remaining.get(projects.find(p => remaining.has(p.id))?.id ?? '')?.[0]
  const scoped = snapshot.workspaces.filter(w => (!filters.project || filters.project === w.projectId)
    && (!filters.host || filters.host === w.serverId))
  const workspace = scoped.find(w => w.id === filters.workspace)
  const filtering = !!(filters.workspace || filters.cli || filters.host || filters.query || filters.state !== 'all')
  const showDetail = home && current && (!narrow || inspect)
  const waitingCount = tasks.filter(task => task.state === 'waiting').length

  useEffect(() => {
    if (!home || !waiting.length) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(timer)
  }, [home, waiting.length])

  useEffect(() => {
    if (rail > 0) drawer.current?.close()
  }, [rail])

  useEffect(() => {
    if (!home) return
    function shortcuts(e: KeyboardEvent) {
      if (e.key !== '/' && e.key !== 'Escape') return
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open], [aria-modal=true]:not([inert]), [role=menu]:not([inert])')) return
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target instanceof HTMLElement && e.target.closest('textarea,input,select,[contenteditable]'))) {
        e.preventDefault()
        setInspect(false)
        // The search field is display:none while inspecting a narrow page.
        requestAnimationFrame(() => search.current?.focus())
      }
      if (e.key === 'Escape' && narrow && inspect) {
        e.preventDefault()
        backToList()
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [home, narrow, inspect])

  function backToList() {
    setInspect(false)
    requestAnimationFrame(() => {
      const selected = list.current?.querySelector<HTMLElement>('.d-task[aria-pressed=true]')
      const target = selected ?? search.current
      target?.focus()
    })
  }

  function inspectTask(id: string, keyboard: boolean) {
    select(id)
    useAppStore.getState().select({ kind: 'agent', id })
    setInspect(true)
    if (keyboard) requestAnimationFrame(() => {
      const el = shell.current?.querySelector<HTMLElement>('.d-reply textarea')
        ?? shell.current?.querySelector<HTMLElement>('.d-detail .d-text')
      el?.focus()
    })
  }

  // Use rendered order so pinned and collapsed groups behave like the list
  // the user sees. Only Enter opens the inspector on a narrow screen.
  function navigateList(e: ReactKeyEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
    const fromSearch = e.target === search.current
    const row = e.target instanceof HTMLElement ? e.target.closest<HTMLButtonElement>('.d-task') : null
    if (!row && !fromSearch) return
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && !(fromSearch && e.key === 'Enter')
      && !(row && (e.key === 'Home' || e.key === 'End'))) return
    const rows = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('.d-task') ?? [])
    if (!rows.length) return
    e.preventDefault()
    if (e.key === 'Enter') {
      const match = rows.find(r => r.getAttribute('aria-pressed') === 'true') ?? rows[0]
      inspectTask(match.dataset.agent!, true)
      return
    }
    const at = row ? rows.indexOf(row) : -1
    if (at === 0 && e.key === 'ArrowUp') {
      search.current?.focus()
      return
    }
    const next = e.key === 'Home' ? 0 : e.key === 'End' || (fromSearch && e.key === 'ArrowUp')
      ? rows.length - 1 : at + (e.key === 'ArrowDown' ? 1 : -1)
    const target = rows[Math.min(next, rows.length - 1)]
    select(target.dataset.agent!)
    target.focus()
  }

  function change(patch: Partial<Filters>) {
    openOverview({ ...filters, ...patch, workspace: 'project' in patch || 'host' in patch || 'workspace' in patch
      ? patch.workspace : filters.workspace })
    setInspect(false)
    setClosed([])
    list.current?.scrollTo(0, 0)
    drawer.current?.close()
  }

  function togglePin(id: string) {
    const next = pins.includes(id) ? pins.filter(p => p !== id) : [...pins, id]
    setPins(next)
    try { localStorage.setItem(pinKey, JSON.stringify(next)) } catch { /* Session-only preference. */ }
  }

  async function refresh() {
    const store = useAppStore.getState()
    setBusy(true)
    try {
      await agents.refreshAll()
    } catch (e) {
      store.toast('error', errText(e))
    } finally {
      await Promise.all([store.refreshSnapshot(), store.refreshConnections()])
      setBusy(false)
    }
  }

  const projectId = home ? selected?.id : dashboard ? focusedProject : active === 'team' ? teamProject : activeSpace?.projectId
  const serverId = home ? hosts.find(h => h.id === filters.host)?.id
    : active === 'terminal' ? tab?.serverId : active === 'hosts' ? focusedHost : toolHost
  const preset = (home && workspace) || snapshot.workspaces.find(w => (!projectId || w.projectId === projectId)
    && (!serverId || w.serverId === serverId))
  const createLabel = !hosts.length ? t('server.addHost') : !projects.length ? t('project.new')
    : !preset ? t('workspace.new') : t('agent.new')
  function create() {
    if (!hosts.length) openDialog({ kind: 'server' })
    else if (!projects.length) openDialog({ kind: 'project' })
    else if (!preset) openDialog({ kind: 'workspace', projectId: projectId || undefined, serverId })
    else openDialog({ kind: 'agent', workspaceId: preset.id })
  }

  function placeList() {
    const connected = inHosts ? online : []
    const shortcuts = connected.slice(0,30)
    const selectedHost = connected.find(h=>h.id===serverId)
    if(selectedHost && !shortcuts.includes(selectedHost)) shortcuts.unshift(selectedHost)
    return <>
      <section>
        <h2>{t('overview.projects')}<button className="d-icon" title={t('project.new')} aria-label={t('project.new')}
          onClick={() => { drawer.current?.close(); openDialog({ kind: 'project' }) }}><Plus size={16} /></button></h2>
        {projects.map(p => <button className="d-nav-item" key={p.id} title={p.name} aria-label={p.name}
          aria-pressed={projectId === p.id}
          onClick={() => {
            drawer.current?.close()
            change({ ...allTasks, project: home && selected?.id === p.id ? '' : p.id })
          }}>
          <Folder size={16} data-tone={p.tone} /><span>{p.name}</span><small>{p.size}</small>
        </button>)}
      </section>
      {connected.length > 0 && <section>
        <h2>{t('desk.connected')}</h2>
        {connected.length>shortcuts.length && <button className="d-nav-item" onClick={()=>openHostList()}>
          <Server size={16}/><span>{t('hosts.title')}</span><small>{connected.length}</small></button>}
        {shortcuts.map(h => <button className="d-nav-item" key={h.id} title={h.name} aria-label={h.name}
          aria-pressed={serverId === h.id} onClick={() => {
            drawer.current?.close()
            if (inHosts) openHosts(h.id)
            else change({ ...allTasks, host: home && serverId === h.id ? '' : h.id })
          }}>
          <Server size={16} /><span>{h.name}</span><i className="d-dot" />
        </button>)}
      </section>}
    </>
  }

  const navigate = [
    ['rooms', 'room.title', MessageCircleMore, openRooms],
    ['projects', 'overview.projects', FolderTree, openProjects],
    ['team', 'team.short', Network, () => {
      const id = projectId ?? teamProject
      openTeam(id, active === 'terminal' ? tab?.agentId : id === teamProject ? teamAgent : '', 'library')
    }],
    ['hosts', 'hosts.title', Server, () => openHostList(serverId)],
  ] as const
  const navigation = (
    <aside className="d-nav mx-dock" style={{ width: docked ? rail : strip.value }}>
      <div className="mx-menu" style={{ width: strip.value }}>
        <div className="mx-strip">
          <SelfAvatar size={38} className="mx-me" beforeOpen={() => drawer.current?.close()}/>
          <nav>
            {navigate.map(([key, label, Icon, action]) => <button key={key} title={t(label)} aria-label={t(label)}
              aria-current={(inHosts ? 'hosts' : home ? 'projects' : active) === key ? 'page' : undefined}
              onClick={() => { drawer.current?.close(); action() }}>
              <Icon size={22} /><span>{key === 'projects' ? t('overview.projects') : tx(key)}</span>
              {key === 'projects' && waitingCount > 0 && <b>{waitingCount}</b>}
            </button>)}
            <button title={access('title')} aria-label={access('title')} aria-current={accounts ? 'page' : undefined}
              onClick={() => { drawer.current?.close(); openAccountAccess() }}>
              <ShieldCheck size={22}/><span>{access('short')}</span>
            </button>
          </nav>
          <footer>
            {rail > 0 && active !== 'settings' && <button className="d-icon d-collapse" title={t(collapsed ? 'desk.expand' : 'desk.collapse')}
              aria-label={t(collapsed ? 'desk.expand' : 'desk.collapse')}
              onClick={() => useDesktopNav.setState({ collapsed: !collapsed })}>
              {collapsed ? <PanelLeft size={19} /> : <ChevronsLeft size={19} />}
            </button>}
            <button className="d-icon" aria-label={t('nav.settings')} title={t('nav.settings')}
              aria-current={active === 'settings' ? 'page' : undefined}
              onClick={() => { drawer.current?.close(); openSettings() }}><Settings size={20}/></button>
            {!rail && <button className="d-icon" aria-label={t('common.close')} onClick={() => drawer.current?.close()}><X /></button>}
          </footer>
        </div>
        {rail > 0 && strip.max > strip.min && <Splitter {...strip} overlay label={t('overview.menu')} />}
      </div>
      {docked && <div className="d-rail-scroll mx-places">
        {placeList()}
      </div>}
      {docked && <Splitter {...projectPane} overlay label={inHosts ? tx('places') : t('overview.projects')} />}
    </aside>
  )

  function group(label: string, rows: Task[] | undefined, project?: typeof projects[number]) {
    if (!rows?.length) return null
    const id = project?.id ?? ''
    const open = !closed.includes(id)
    return <section className="d-group" key={id}>
      <div className="d-group-top">
        <button aria-expanded={open} onClick={() => setClosed(open ? [...closed, id] : closed.filter(k => k !== id))}>
          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          {project ? <Folder size={17} data-tone={project.tone} /> : <MessageCircleMore size={17} />}
          <span className="truncate">{label}</span><small>{rows.length}</small>
        </button>
        {project ? <button className="d-icon d-pin" aria-pressed={project.pinned}
          aria-label={t(project.pinned ? 'overview.unpin' : 'overview.pin') + ' · ' + label}
          onClick={() => togglePin(id)}><Pin size={15} /></button> :
          <small>{t('desk.duration')}</small>}
      </div>
      {open && rows.map(task => <TaskRow key={task.agent.id} task={task} now={now}
        selected={task.agent.id === current?.agent.id}
        choose={keyboard => inspectTask(task.agent.id, keyboard)} />)}
    </section>
  }


  const menu = () => drawer.current?.showModal()
  return (
    <div ref={shell} className="d-shell">
      {!rail && !focus && <button className="d-icon d-menu" aria-label={t('overview.menu')} onClick={menu}><Menu size={18} /></button>}
      {rail ? navigation : <dialog ref={drawer} className="d-nav-dialog" aria-label={t('overview.menu')}
        onClick={e => { if (e.target === drawer.current) drawer.current?.close() }}>{navigation}</dialog>}
      <main className="d-stage">
        <div className="d-page" hidden={active !== 'rooms'}>
          {loadError ? <LoadFailure error={loadError} /> :
            <RoomHub channels={channels} inbox={layout.inbox} active={active === 'rooms'} tasks={tasks} create={create} createLabel={createLabel}
              inspect={id => { change(allTasks); inspectTask(id, false) }} advanced={run => openTeam('', '', run ? 'advanced' : 'library')} />}
        </div>
        {page === 'projects' && <div className="d-page" hidden={!dashboard}>
          <ProjectDashboard active={dashboard} projectId={focusedProject} choose={openProject} tasks={tasks} channels={channels} onTasks={change} pins={pins} togglePin={togglePin}
            onChat={id => { channels.pick(id); openRooms() }}
            onRun={run => { channels.link(run); openTeam('', '', 'advanced') }} />
        </div>}
        <div hidden={!home} className="d-page">
          <header className="d-header">
            <button className="d-icon pj-back" title={t('desk.home')} aria-label={t('desk.home')} onClick={() => openProject(selected?.id ?? '')}><ArrowLeft size={19}/></button>
            <h1>{projectText('all')}</h1>
            {selected && <button className="d-crumb" title={t('overview.clear')} onClick={() => change(allTasks)}>
              <span>{selected.name}</span><X size={14} /></button>}
            <button className="d-icon" title={t('common.refresh')} aria-label={t('common.refresh')}
              disabled={busy || loading} onClick={loadError ? () => void useAppStore.getState().loadAll() : refresh}><RefreshCw size={16} className={clsx(busy && 'animate-spin')} /></button>
            {(tasks.length > 0 || !!selected || !!filters.host) && <>
              <button className="d-btn" aria-label={t('desk.team')} onClick={() => openTeam(selected?.id ?? current?.project.id ?? '')}>
                <Network size={17} /><span>{t('desk.team')}</span>
              </button>
              <button className="d-btn d-primary" aria-label={createLabel} onClick={create} disabled={loading}>
                <Plus size={18} /><span>{createLabel}</span>
              </button>
            </>}
          </header>
          {loadError ? <LoadFailure error={loadError} /> : loading && !tasks.length ? <div className="d-empty">{t('common.loading')}</div> :
            <div className="d-home" data-single={narrow || undefined}>
              <div className="d-list" onKeyDown={navigateList} hidden={!!showDetail && narrow}>
                <div className="d-tabs">
                  {(['all', 'waiting', 'working', 'review', 'other'] as const).map(key =>
                    (key !== 'other' || counts.other > 0 || filters.state === key) &&
                    <button key={key} data-state={key} aria-pressed={filters.state === key}
                      onClick={() => change({ state: key })}>
                      {key !== 'all' && <i className="d-dot" />}{t(`overview.${key}`)}<b>{counts[key]}</b>
                    </button>)}
                </div>
                <div className="d-filters">
                  <label className="d-search">
                    <Search size={16} />
                    <input type="search" ref={search} placeholder={t('overview.search')} aria-label={t('overview.search')}
                      value={filters.query} onChange={e => change({ query: e.target.value })} />
                    <kbd>/</kbd>
                  </label>
                  {filters.host && <button className="d-crumb" onClick={() => change({host:''})} title={t('overview.clear')}>
                    <span>{hosts.find(h => h.id === filters.host)?.name}</span><X size={13}/>
                  </button>}
                  <Picker label={t('overview.allClis')} items={clis.map(id => ({ name: id, id }))}
                    value={filters.cli} onChange={cli => change({ cli })} />
                  {filtering && <button className="d-icon" aria-label={t('overview.clear')} title={t('overview.clear')}
                    onClick={() => change({...allTasks, project: filters.project})}><X size={16} /></button>}
                </div>
                {(selected || filters.host || workspace) && <div className="d-scope">
                  {scoped.length > 0 && <Picker label={t('control.workspaces')} value={workspace?.id ?? ''}
                    items={scoped.map(w => ({ id: w.id, name: w.name || w.remotePath }))}
                    onChange={id => change({ workspace: id || undefined })} />}
                  {workspace && <button className="d-text" title={workspace.remotePath}
                    onClick={() => { useAppStore.getState().select({ kind: 'workspace', id: workspace.id }); openTools('detail') }}>
                    <FolderTree size={15} />{t('control.workspace')}
                  </button>}
                  {hosts.length > 0 && projects.length > 0 && preset && <button className="d-text" onClick={() => openDialog({
                    kind: 'workspace', projectId: selected?.id, serverId: serverId || undefined })}>
                    <Plus size={15} />{t('workspace.new')}
                  </button>}
                </div>}
                <div ref={list} className="d-scroll">
                  {group(t('overview.waiting'), waiting)}
                  {projects.map(p => group(p.name, remaining.get(p.id), p))}
                  {!current && <div className="d-empty">{filtering ? <Search size={24} /> : <Folder size={26} />}
                    {t(workspace && !tasks.some(item => item.workspace.id === workspace.id) ? 'control.none'
                      : filtering ? 'overview.noResults' : 'overview.empty')}
                    {!filtering && <><span>{t(!hosts.length ? 'phone.connectText' : preset ? 'phone.agentHint' : 'phone.workspaceHint')}</span>
                      <button className="d-btn" onClick={create}>{createLabel}</button></>}
                    {filtering && <button className="d-text" onClick={() => change({...allTasks, project: filters.project})}>{t('overview.clear')}</button>}
                  </div>}
                </div>
              </div>
              {showDetail && <TaskDetail task={current} onInspect={() => select(current.agent.id)} back={backToList}
                panel={narrow ? undefined : inspector} />}
            </div>}
        </div>
        {teamVisited && <div className="d-page" hidden={active !== 'team'}>
          <Collaboration view={teamView} choose={teamView => useDesktopNav.setState({ teamView })}
            channels={channels} tasks={tasks} active={active === 'team'} openChat={openRooms}>
            <TeamCenter linked={channels.linked} tasks={tasks} active={active === 'team' && teamView === 'advanced'} projectId={teamProject || undefined} agentId={teamAgent || undefined}
              onProject={openTeam} create={create} createLabel={createLabel} />
          </Collaboration>
        </div>}
        <div className="d-page" hidden={active !== 'hosts'}>
          <Hosts active={active === 'hosts'} available={hostWidth} tasks={tasks}
            onAccounts={openAccountAccess} onGroup={id=>{channels.pick(id);openRooms()}} onFilter={(host, space, agent) => {
            change({ ...allTasks, host, project: space?.projectId ?? '', workspace: space?.id })
            if (agent) inspectTask(agent, false)
          }} />
        </div>
        {tool && overview && <div className="d-page" hidden={active !== 'tools'}><DesktopTools tool={tool} /></div>}
        {accounts && <div className="d-page"><AccountAccess channels={channels} onBack={closeUtility} /></div>}
        {active === 'settings' && <SettingsPage section={settingsSection} back={closeUtility}
          choose={settingsSection => useDesktopNav.setState({ settingsSection })} />}
        {children}
      </main>
    </div>
  )
}
