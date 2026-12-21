import clsx from 'clsx'
import {
  ArrowRight, Bot, CheckCircle2, ChevronDown, ChevronRight, CodeXml, Folder, Funnel,
  Layers, LayoutGrid, Menu, MessageCircleMore, Network, Pin, Play, Plus, RefreshCw, Search,
  Server, Settings, Sparkle, SquareTerminal, Terminal, X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { agentStatusLabel } from '../lib/agentStatus'
import { agents, errText } from '../lib/api'
import type { TFunc } from '../lib/i18n'
import { allTasks, collectTasks, filterTasks, type Filters, type Task } from '../lib/overview'
import { isDesktopKind } from '../lib/types'
import { useCompact } from '../lib/useCompact'
import { useAppStore } from '../store/useAppStore'
import { useDialogs } from '../store/useDialogs'
import { TeamCenter } from './TeamCenter'
import { useT } from '../store/useI18n'

const statuses = [
  ['all', Layers, ''],
  ['waiting', MessageCircleMore, 'text-warn'],
  ['working', Play, 'text-ok'],
  ['review', CheckCircle2, 'text-accent'],
] as const

const pinKey = 'agentmux.overview.pins'

function loadPins(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(pinKey) ?? '[]')
    if (Array.isArray(ids)) return ids.filter((id) => typeof id === 'string')
  } catch { /* Storage can be disabled in the webview. */ }
  return []
}

function openTask({ agent, workspace }: Task) {
  const store = useAppStore.getState()
  store.select({ kind: 'agent', id: agent.id })
  store.openTab({
    kind: 'agent', title: agent.name, serverId: workspace.serverId, workspaceId: workspace.id,
    agentId: agent.id, tmuxSession: agent.tmuxSession,
  })
}

function CliIcon({ cli }: { cli: string }) {
  const Icon = cli === 'Codex' ? CodeXml : cli === 'Gemini' ? Sparkle : Terminal
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-control border border-ink-100/15 bg-ink-100/5 text-ink-200 shadow-sm">
      <Icon size={17} />
    </span>
  )
}

function TaskRow({ task }: { task: Task }) {
  const t = useT()
  const { agent, cli, state, host, workspace } = task
  const label = task.disconnected
    ? t('serverDetail.disconnected')
    : state === 'other'
      ? agentStatusLabel(t, agent.activity === 'quiet' && agent.status === 'running' ? 'idle' : agent.status)
      : t(`overview.${state}`)
  return (
    <button
      className="overview-row group min-h-16 md:min-h-12"
      title={`${t('overview.open')} · ${agent.name} · ${host.name} · ${workspace.remotePath}`}
      onClick={() => openTask(task)}
    >
      <CliIcon cli={cli} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium lg:text-base">{agent.name}</span>
        <span className="mt-0.5 block truncate text-xs text-ink-300 lg:hidden">
          {cli || t('overview.other')} · {host.name}
        </span>
      </span>
      <span className="hidden w-[18%] truncate text-ink-200 lg:block">{cli || t('overview.other')}</span>
      <span className="hidden w-[18%] truncate border-l border-ink-100/15 pl-4 text-ink-200 lg:block">{host.name}</span>
      <span className={clsx('flex shrink-0 items-center gap-2 text-[13px] font-medium lg:w-32 lg:text-sm', {
        'text-warn': state === 'waiting', 'text-ok': state === 'working',
        'text-accent': state === 'review', 'text-danger': state === 'other' && agent.status === 'error',
        'text-ink-300': state === 'other' && agent.status !== 'error',
      })}>
        <span className="size-2 rounded-full bg-current" />{label}
      </span>
      <SquareTerminal size={18} className="hidden text-ink-300 group-hover:text-accent md:block" />
    </button>
  )
}

function elapsed(t: TFunc, now: number, since?: number | null) {
  if (!since) return ''
  const n = Math.floor((now / 1000 - since) / 60)
  if (n < 1) return t('overview.now')
  return n < 60 ? t('overview.minutes', { n }) : t('overview.hours', { n: Math.floor(n / 60) })
}

function ReplyQueue({ tasks }: { tasks: Task[] }) {
  const t = useT()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <section className="mt-5 md:mt-6">
      <h2 className="mb-3 flex items-center gap-2.5 text-lg font-semibold md:text-xl">
        <MessageCircleMore size={22} className="text-warn" />
        {t('overview.waiting')} <span className="text-base text-ink-300">{tasks.length}</span>
      </h2>
      <div className="divide-y divide-warn/15 overflow-hidden rounded-card border border-warn/30 bg-warn/[0.075]">
        {tasks.map((task) => (
          <button key={task.agent.id} className="overview-row min-h-[68px] md:min-h-[72px]" onClick={() => openTask(task)}>
            <CliIcon cli={task.cli} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold md:text-base">{task.agent.name}</span>
              <span className="mt-0.5 block truncate text-xs text-ink-200 md:text-sm">
                {task.cli || t('overview.other')} · {task.host.name} · {task.project.name}
              </span>
            </span>
            <span className="shrink-0 text-[13px] font-semibold text-warn tabular-nums md:text-sm">
              {elapsed(t, now, task.agent.waitingSince)}
            </span>
            <span className="hidden w-32 items-center justify-end gap-2 font-semibold text-accent md:flex">
              {t('overview.reply')} <ArrowRight size={17} />
            </span>
            <ChevronRight size={16} className="text-ink-300 md:hidden" />
          </button>
        ))}
      </div>
    </section>
  )
}

export function TaskOverview() {
  const t = useT()
  const compact = useCompact()
  const visible = useAppStore((s) => s.overview)
  const snapshot = useAppStore((s) => s.snapshot)
  const loading = useAppStore((s) => s.loading)
  const connections = useAppStore((s) => s.connections)
  const openDialog = useDialogs((s) => s.open)
  const [team, setTeam] = useState<boolean | null>(null)
  function showTeam(open: boolean) {
    setTeam(open)
    drawer.current?.close()
    content.current?.scrollTo(0, 0)
  }
  const [filters, setFilters] = useState<Filters>(allTasks)
  const [pins, setPins] = useState(loadPins)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [showFilters, setShowFilters] = useState(false)
  const [busy, setBusy] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  const content = useRef<HTMLElement>(null)
  const tasks = useMemo(() => collectTasks(snapshot, connections), [snapshot, connections])
  const { counts, groups, waiting } = useMemo(() => filterTasks(tasks, filters), [tasks, filters])
  const projects = useMemo(() => {
    const totals = new Map<string, number>()
    for (const { project } of tasks) totals.set(project.id, (totals.get(project.id) ?? 0) + 1)
    return snapshot.projects.map((p) => ({ ...p, size: totals.get(p.id) ?? 0, pinned: pins.includes(p.id) }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned))
  }, [tasks, snapshot.projects, pins])
  const hosts = snapshot.servers.filter((s) => !isDesktopKind(s.kind))
  const online = hosts.filter((s) => connections[s.id]?.connected).length
  const clis = [...new Set(tasks.map((task) => task.cli).filter(Boolean))].sort()
  const selected = projects.find((p) => p.id === filters.project)
  const filtering = !!(filters.project || filters.cli || filters.host || filters.query || filters.state !== 'all')

  function change(patch: Partial<Filters>) {
    setFilters((prev) => ({ ...prev, ...patch }))
    setExpanded({})
    content.current?.scrollTo(0, 0)
  }

  function togglePin(id: string) {
    const next = pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id]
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

  function workspace(hostsTab = false) {
    drawer.current?.close()
    const store = useAppStore.getState()
    if (hostsTab) {
      store.setSidebarTab('servers')
      store.setSearch('')
      if (!store.sidebarOpen) store.toggleSidebar()
    } else if (compact && store.sidebarOpen) store.toggleSidebar()
    if (compact && store.rightOpen) store.toggleRight()
    store.setOverview(false)
  }

  const preset = snapshot.workspaces.find((w) => (!selected || w.projectId === selected.id)
    && (!filters.host || w.serverId === filters.host))
  const createLabel = !hosts.length ? t('server.addHost') : !projects.length ? t('project.new')
    : !preset ? t('workspace.new') : t('agent.new')
  function create() {
    if (!hosts.length) openDialog({ kind: 'server' })
    else if (!projects.length) openDialog({ kind: 'project' })
    else if (!preset) openDialog({ kind: 'workspace', projectId: selected?.id })
    else openDialog({ kind: 'agent', workspaceId: preset.id })
  }

  const navigation = (
    <aside className="flex h-full w-[min(280px,85vw)] shrink-0 flex-col border-r border-ink-100/10 bg-ink-850/60 px-3 py-5 md:w-[clamp(195px,20vw,260px)] lg:px-4">
      <div className="mb-7 flex items-center gap-3 px-2 text-xl lg:text-[22px] font-bold tracking-tight">
        <span aria-hidden className="overview-logo" /> AgentMux
        {compact && <button className="ml-auto p-2" aria-label={t('common.close')} onClick={() => drawer.current?.close()}><X size={20} /></button>}
      </div>
      <nav className="space-y-1 border-b border-ink-100/10 pb-4">
        <button className="overview-link" aria-current={team ? undefined : 'page'} onClick={() => { showTeam(false); change(allTasks) }}>
          <LayoutGrid size={19} />{t('overview.title')}
        </button>
        <button className="overview-link" aria-current={team ? 'page' : undefined} onClick={() => showTeam(true)}>
          <Network size={19} />{t('team.title')}
        </button>
        <button className="overview-link" onClick={() => workspace()}><Terminal size={19} />{t('overview.workspace')}</button>
        <button className="overview-link" onClick={() => workspace(true)}><Server size={19} />{t('overview.hosts')}</button>
      </nav>
      <h2 className="mt-5 mb-2 px-3 text-[13px] font-medium text-ink-300">{t('overview.projects')}</h2>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {projects.map((p) => (
          <button key={p.id} className="overview-link" aria-pressed={!team && selected?.id === p.id}
            onClick={() => { showTeam(false); change({ ...allTasks, project: selected?.id === p.id ? '' : p.id }); drawer.current?.close() }}>
            <Folder size={18} /><span className="flex-1 truncate text-left">{p.name}</span>
            <span className="overview-count">{p.size}</span>
          </button>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-3 px-3 py-3 text-sm text-ink-200">
        <span className={clsx('size-2.5 rounded-full', online ? 'bg-ok' : 'bg-ink-400')} />
        {t('overview.online', { n: online })}
      </div>
      <button className="overview-link" onClick={() => { drawer.current?.close(); openDialog({ kind: 'settings' }) }}>
        <Settings size={19} />{t('nav.settings')}
      </button>
    </aside>
  )

  const first = projects.find((p) => !p.pinned && groups.has(p.id))?.id
  return (
    <div className={clsx('overview col-start-1 row-start-1 min-h-0 min-w-0 text-[15px]', visible ? 'flex' : 'hidden')}>
      {compact ? (
        <dialog ref={drawer} aria-label={t('overview.menu')} className="m-0 h-full max-h-full bg-ink-900 text-ink-100 backdrop:bg-black/55"
          onClick={(e) => { if (e.target === drawer.current) drawer.current.close() }}>
          {navigation}
        </dialog>
      ) : navigation}
      <div className="flex min-w-0 flex-1 flex-col">
        <main ref={content} className="min-h-0 flex-1 overflow-y-auto">
          {team !== null && (
            <div hidden={!team}>
              <TeamCenter tasks={tasks} active={!!team && visible} create={create} createLabel={createLabel}
                menu={() => drawer.current?.showModal()} top={() => content.current?.scrollTo(0, 0)} />
            </div>
          )}
          <div hidden={!!team} className="mx-auto max-w-[1380px] px-3 pt-2 pb-8 md:px-5 md:pt-6 lg:px-8">
            <header className="mb-3 flex items-center justify-between gap-2 md:mb-5">
              {compact && <button className="overview-icon" aria-label={t('overview.menu')} onClick={() => drawer.current?.showModal()}><Menu size={22} /></button>}
              <h1 className="text-xl font-bold tracking-tight md:mr-auto md:text-[30px]">{t('overview.title')}</h1>
              {!compact && <button className="overview-icon overview-control" disabled={busy} title={t('common.refresh')} aria-label={t('common.refresh')} onClick={refresh}>
                <RefreshCw size={18} className={clsx(busy && 'animate-spin')} />
              </button>}
              <button className="overview-create pressable" aria-label={createLabel} onClick={create} disabled={loading}>
                <Plus size={compact ? 24 : 19} />{!compact && createLabel}
              </button>
            </header>
            <div className="overview-status overview-control">
              {statuses.map(([key, Icon, tone]) => (
                <button key={key} aria-pressed={filters.state === key} onClick={() => change({ state: key })}>
                  <Icon className={clsx('hidden lg:block', tone)} size={19} />
                  {t(`overview.${key}`)} <span className="tabular-nums">{counts[key]}</span>
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2 md:mt-4 md:gap-3">
              <label className="overview-control flex min-w-0 flex-1 items-center gap-2.5 px-3 focus-within:border-accent">
                <Search size={18} className="shrink-0 text-ink-300" />
                <input type="search" className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-sm placeholder:text-ink-300 md:text-[15px]"
                  value={filters.query} placeholder={t('overview.search')} aria-label={t('overview.search')}
                  onChange={(e) => change({ query: e.target.value })} />
              </label>
              {compact && <button className="overview-icon overview-control" aria-expanded={showFilters} aria-label={t('overview.filters')}
                onClick={() => setShowFilters(!showFilters)}><Funnel size={18} /></button>}
              {(!compact || showFilters) && (
                <div className="flex w-full gap-2 md:w-[43%] md:gap-3">
                  <select className="overview-control min-w-0 flex-1 px-2" aria-label={t('overview.allHosts')}
                    value={filters.host} onChange={(e) => change({ host: e.target.value })}>
                    <option value="">{t('overview.allHosts')}</option>
                    {hosts.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                  </select>
                  <select className="overview-control min-w-0 flex-1 px-2" aria-label={t('overview.allClis')}
                    value={filters.cli} onChange={(e) => change({ cli: e.target.value })}>
                    <option value="">{t('overview.allClis')}</option>
                    {clis.map((cli) => <option key={cli}>{cli}</option>)}
                  </select>
                  {compact && <button className="overview-icon overview-control" aria-label={t('common.refresh')} disabled={busy} onClick={refresh}>
                    <RefreshCw size={17} className={clsx(busy && 'animate-spin')} />
                  </button>}
                </div>
              )}
            </div>
            {groups.size > 0 && (filters.project || filters.host || filters.cli || filters.query) && (
              <div className="mt-3 flex items-center justify-between gap-3 text-sm text-ink-200">
                <span className="truncate">{[selected?.name, hosts.find((h) => h.id === filters.host)?.name, filters.cli].filter(Boolean).join(' · ')}</span>
                <button className="flex shrink-0 items-center gap-1 py-1 text-accent" onClick={() => change(allTasks)}>
                  <X size={15} />{t('overview.clear')}
                </button>
              </div>
            )}
            {visible && !team && waiting.length > 0 && <ReplyQueue tasks={waiting} />}
            {groups.size > 0 && filters.state !== 'waiting' && (
              <section className="mt-5 md:mt-6">
                <h2 className="mb-3 text-[21px] font-semibold max-md:sr-only">{t('overview.tasks')}</h2>
                <div className="space-y-3">
                  {projects.map(({ id, name, pinned }) => {
                    const rows = groups.get(id)
                    if (!rows) return null
                    const open = expanded[id] ?? (filtering || pinned || first === id)
                    const pin = t(pinned ? 'overview.unpin' : 'overview.pin')
                    return (
                      <div key={id} className="overflow-hidden rounded-card border border-ink-100/15 bg-ink-850/55">
                        <div className="flex items-center bg-ink-100/[0.04]">
                          <button className="overview-row min-h-12 min-w-0 flex-1" aria-expanded={open}
                            onClick={() => setExpanded({ ...expanded, [id]: !open })}>
                            {open ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
                            <Folder size={19} /><span className="truncate text-base font-semibold lg:text-[17px]">{name}</span>
                            <span className="overview-count">{rows.length}</span>
                          </button>
                          <button className="overview-icon mr-1" title={pin} aria-label={`${pin} · ${name}`} aria-pressed={pinned}
                            onClick={() => togglePin(id)}>
                            <Pin size={17} className={clsx(pinned && 'fill-accent text-accent')} />
                          </button>
                        </div>
                        {open && <div className="divide-y divide-ink-100/10 border-t border-ink-100/10">
                          {rows.map((task) => <TaskRow key={task.agent.id} task={task} />)}
                        </div>}
                      </div>
                    )
                  })}
                </div>
              </section>
            )}
            {!groups.size && (
              <div className="flex flex-col items-center gap-3 py-16 text-center">
                <Bot size={32} className="text-ink-300" />
                <h2 className="text-lg font-semibold">{loading ? t('common.loading') : t(tasks.length ? 'overview.noResults' : 'overview.empty')}</h2>
                {!loading && <>
                  {!tasks.length && <p className="max-w-sm text-sm text-ink-300">{t('overview.intro')}</p>}
                  <button className="overview-control px-5" onClick={filtering ? () => change(allTasks) : create}>
                    {filtering ? t('overview.clear') : createLabel}
                  </button>
                </>}
              </div>
            )}
          </div>
        </main>
        {compact && (
          <nav className="overview-bottom material-bar flex shrink-0 border-t border-ink-100/10 text-xs text-ink-300">
            <button aria-current={team ? undefined : 'page'} className={clsx(!team && 'text-accent')} onClick={() => { showTeam(false); change(allTasks) }}><LayoutGrid />{t('overview.short')}</button>
            <button aria-current={team ? 'page' : undefined} className={clsx(team && 'text-accent')} onClick={() => showTeam(true)}><Network />{t('team.short')}</button>
            <button onClick={() => workspace()}><Terminal />{t('overview.terminal')}</button>
            <button onClick={() => workspace(true)}><Server />{t('overview.hosts')}</button>
          </nav>
        )}
      </div>
    </div>
  )
}
