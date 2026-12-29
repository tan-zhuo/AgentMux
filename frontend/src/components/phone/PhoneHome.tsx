import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Bot, Check, CheckCircle2, ChevronDown, ChevronRight, Folder, FolderGit2, ListFilter, MessageCircleMore, Pin, Play, Plus, RefreshCw, Search, Server, Settings, X } from 'lucide-react'
import { agents, errText } from '../../lib/api'
import { LoadFailure } from '../LoadFailure'
import { CliMark } from '../desktop/CliMark'
import { statusLabel } from '../../lib/agentStatus'
import { allTasks, phoneTasks, validFilters, type Filters, type Task } from '../../lib/overview'
import { isDesktopKind } from '../../lib/types'
import { useAppStore } from '../../store/useAppStore'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { HostArt } from './HostArt'
import { useProjectLabels } from '../projectText'

type HomeProps = {
  tasks: Task[]
  initial: Filters
  pins: string[]
  togglePin: (id: string) => void
  back: () => void
  onSettings: () => void
  inspect: (id: string) => void
}

function Onboarding({ create, createLabel, workspace }: { create: () => void; createLabel: string; workspace: boolean }) {
  const t = useT()
  const snapshot = useAppStore(s => s.snapshot)
  const host = snapshot.servers.some(h => !isDesktopKind(h.kind))
  const steps = [
    [Folder, 'project.new', 'phone.projectHint', !!snapshot.projects.length],
    [Server, 'server.addHost', 'phone.hostHint', host],
    [FolderGit2, 'workspace.new', 'phone.workspaceHint', workspace],
    [Bot, 'agent.new', 'phone.agentHint', false],
  ] as const

  return (
    <div className="ph-onboarding">
      <section className="ph-hero">
        {host ? <span className="ph-glyph"><Bot size={25}/></span> : <HostArt />}
        <h2>{t('overview.empty')}</h2>
        <p>{t(!snapshot.projects.length ? 'phone.projectHint' : !host ? 'phone.connectText' : workspace ? 'phone.agentHint' : 'phone.workspaceHint')}</p>
        <button className="ph-primary" onClick={create}><Plus size={20} />{createLabel}</button>
      </section>
      <section>
        <h2 className="ph-sub">{t('phone.steps')}<small className="ml-auto">{steps.filter(s => s[3]).length} / 4</small></h2>
        <ol className="ph-steps">
          {steps.map(([Icon, key, hint, done], index) => {
            const active = index === steps.findIndex(s => !s[3])
            return (
              <li key={key} data-state={done ? 'done' : active ? 'active' : 'next'}>
                <span className="ph-glyph">{done ? <Check size={19} /> : <Icon size={19} />}</span>
                <div><strong>{t(key)}</strong><small>{t(hint)}</small></div>
                {active && <button className="ph-icon" aria-label={t('phone.steps') + ' · ' + t(key)} onClick={create}><ChevronRight size={19} /></button>}
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}

const states = [
  ['waiting', MessageCircleMore], ['working', Play], ['review', CheckCircle2],
] as const

function Row({ task, now, inspect }: { task: Task; now: number; inspect: (id: string) => void }) {
  const t = useT()
  const { agent, cli, state, workspace } = task
  const elapsed = Math.floor((now / 1000 - (agent.waitingSince ?? now / 1000)) / 60)
  const status = statusLabel(task, t)
  return <button className="ph-row ph-pick ph-task" data-tone={state} onClick={() => inspect(task.agent.id)}>
    <CliMark cli={cli} />
    <span className="min-w-0 flex-1">
      <strong className="block truncate">{agent.name}</strong>
      <small className="block truncate">{[cli || t('overview.other'), state === 'waiting' && task.project.name, workspace.name].filter(Boolean).join(' · ')}</small>
    </span>
    {state === 'waiting' ? <span className="ph-state">
      {agent.waitingSince && (elapsed < 1 ? t('overview.now') : elapsed < 60 ? t('overview.minutes', { n: elapsed }) : t('overview.hours', { n: Math.floor(elapsed / 60) }))}
      <ArrowRight size={16} />
    </span> : <span className="ph-state"><i className="ph-dot" />{status}</span>}
  </button>
}

export function PhoneHome({ tasks, initial, pins, togglePin, back, onSettings, inspect }: HomeProps) {
  const projectText = useProjectLabels()
  const t = useT()
  const loading = useAppStore(s => s.loading)
  const loadError = useAppStore(s => s.loadError)
  const snapshot = useAppStore(s => s.snapshot)
  const scope = snapshot.projects.find(p => p.id === initial.project)
  const scopedTasks = useMemo(() => initial.project ? tasks.filter(task => task.project.id === initial.project) : tasks,
    [tasks, initial.project])
  const [requested, set] = useState<Filters>({ ...initial, host: '' })
  const filters = useMemo(() => validFilters(requested, snapshot, scopedTasks), [requested, snapshot, scopedTasks])
  useEffect(() => {
    if (filters !== requested) set(filters)
  }, [filters, requested])
  const [searching, setSearching] = useState(!!initial.query)
  const [refreshing, setRefreshing] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [closed, setClosed] = useState<string[]>([])
  const [draft, setDraft] = useState<Filters>(allTasks)
  const sheet = useRef<HTMLDialogElement>(null)
  const page = useRef<HTMLElement>(null)
  const { counts, remaining, waiting, queue } = useMemo(() => phoneTasks(scopedTasks, filters), [scopedTasks, filters])
  const project = initial.project || filters.project
  const workspaces = snapshot.workspaces.filter(w => !project || w.projectId === project)
  const workspace = filters.workspace ? workspaces.find(w => w.id === filters.workspace) : workspaces[0]
  const host = snapshot.servers.some(s => !isDesktopKind(s.kind))
  const createLabel = t(!snapshot.projects.length ? 'project.new' : !host ? 'server.addHost' : workspace ? 'agent.new' : 'workspace.new')
  function create() {
    const open = useDialogs.getState().open
    if (!snapshot.projects.length) open({ kind: 'project' })
    else if (!host) open({ kind: 'server' })
    else if (workspace) open({ kind: 'agent', workspaceId: workspace.id })
    else open({ kind: 'workspace', projectId: project || snapshot.projects[0].id })
  }
  const projects = snapshot.projects.filter(p => remaining.has(p.id))
    .sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)))
  const filtering = !!(filters.cli || filters.workspace || !initial.project && filters.project)
  function change(next: Partial<Filters>, scroll = true) {
    set(prev => ({ ...prev, ...next }))
    setClosed([])
    if (scroll) page.current?.scrollTo(0, 0)
  }
  function reset() { setSearching(false); change({ ...allTasks, workspace: undefined, project: initial.project }) }
  function closeSearch() {
    change({ query: '' }, false)
    setSearching(false)
  }
  useEffect(() => {
    if (!waiting.length) return
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [waiting.length])

  useEffect(() => {
    function back(e: Event) {
      if (!page.current?.getClientRects().length || !searching) return
      e.preventDefault()
      closeSearch()
    }
    window.addEventListener('phone:back', back)
    return () => window.removeEventListener('phone:back', back)
  }, [searching])

  async function refresh() {
    const store = useAppStore.getState()
    setRefreshing(true)
    try {
      await agents.refreshAll()
      await Promise.all([store.refreshSnapshot(), store.refreshConnections()])
    } catch (err) {
      store.toast('error', errText(err))
    } finally { setRefreshing(false) }
  }

  const populated = scopedTasks.length > 0
  return <main className="ph-page ph-scroll ph-project-tasks" ref={page}>
    <header className="ph-header ph-tasks-header">
      <button className="ph-icon ph-project-back" aria-label={t('control.return', { page: t('overview.projects') })} onClick={back}><ArrowLeft size={21}/></button>
      <h1 className="truncate">{scope?.name || projectText('all')}</h1>
      <div className="flex">
        {populated && <button className="ph-icon" aria-label={t('common.refresh')} disabled={refreshing} onClick={() => void refresh()}>
          <RefreshCw size={19} className={refreshing ? 'animate-spin' : ''} />
        </button>}
        <button className="ph-icon" aria-label={t('settings.title')} onClick={onSettings}><Settings size={21} /></button>
        {populated && <button className="ph-icon ph-filled ml-1" aria-label={createLabel} onClick={create}><Plus size={23} /></button>}
      </div>
    </header>
    {loadError ? <LoadFailure error={loadError} /> : initial.project && !scope ?
      <div className="ph-blank">{t(loading ? 'common.loading' : 'panel.projectNotFound')}</div> :
      !populated ? loading ? <div className="ph-blank">{t('common.loading')}</div> :
      <Onboarding create={create} createLabel={createLabel} workspace={!!workspace} /> : (
      <div className="ph-home">
        <section>
          <div className="ph-summary">
            <div className="ph-tally">
              <button onClick={reset} aria-pressed={!filtering && !filters.query && filters.state === 'all'}>{projectText('agent')} <b>{counts.all}</b></button>
            </div>
            <div className="ph-states">
              {states.map(([key, Icon]) => (
                <button key={key} aria-pressed={filters.state === key} data-tone={key}
                  onClick={() => change({ state: filters.state === key ? 'all' : key })}>
                  <span><Icon size={16} />{t(`overview.${key}`)}</span>
                  <strong>{counts[key]}</strong>
                </button>
              ))}
            </div>
          </div>
          {queue.length > 0 && <section className="ph-urgent">
            <h2 className="ph-sub"><MessageCircleMore size={18} />{t('overview.waiting')} <small>{waiting.length}</small>
              {waiting.length > queue.length && <button className="ml-auto flex min-h-11 items-center text-sm text-accent" onClick={() => change({ state: 'waiting' })}>{t('overview.all')}<ChevronRight size={16} /></button>}
            </h2>
            <div className="ph-list">{queue.map(task => <Row key={task.agent.id} task={task} now={now} inspect={inspect} />)}</div>
          </section>}
        </section>
        <section>
          <header className="ph-sectionbar">
            {!searching ? <><h2>{t('phone.myTasks')}</h2>
              <button className="ph-icon ml-auto" aria-label={t('overview.search')} onClick={() => setSearching(true)}><Search size={20} /></button>
            </> : <div className="ph-search" role="search">
              <Search size={18} />
              <input autoFocus type="search" value={filters.query} aria-label={t('overview.search')}
                onChange={e => change({ query: e.target.value }, false)} placeholder={t('overview.search')}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Escape') closeSearch()
                  else if (e.key === 'Enter') e.currentTarget.blur()
                }} />
              <button className="ph-icon" aria-label={t('common.close')} onClick={closeSearch}><X size={18} /></button>
            </div>}
            <button className="ph-icon" aria-pressed={filtering} aria-label={t('overview.filters')} onClick={() => { setDraft(filters); sheet.current?.showModal() }}><ListFilter size={22} /></button>
          </header>
          {(filtering || filters.state !== 'all') && <button className="ph-active-filter" onClick={reset}>
            {[filters.state !== 'all' && t(`overview.${filters.state}`), !scope && snapshot.projects.find(p => p.id === filters.project)?.name,
              filters.workspace && workspace?.name, filters.cli].filter(Boolean).join(' · ') || t('overview.clear')}
            <X size={15} /></button>}
          {projects.map(p => {
            const list = remaining.get(p.id)!
            const pinned = pins.includes(p.id)
            const collapsed = closed.includes(p.id)
            return <article className="ph-list ph-project" key={p.id}>
              <header>
                <button aria-expanded={!collapsed} onClick={() => setClosed(collapsed ? closed.filter(id => id !== p.id) : [...closed, p.id])}>
                  {collapsed ? <ChevronRight size={17} /> : <ChevronDown size={17} />}
                  <span className="truncate">{p.name}</span> <small>{list.length}</small>
                </button>
                <button className="ph-icon" aria-pressed={pinned} aria-label={t(pinned ? 'overview.unpin' : 'overview.pin')}
                  onClick={() => togglePin(p.id)}><Pin size={16} fill={pinned ? 'currentColor' : 'none'} /></button>
              </header>
              {!collapsed && list.map(task => <Row key={task.agent.id} task={task} now={now} inspect={inspect} />)}
            </article>
          })}
          {!projects.length && !queue.length && <div className="ph-blank">
            <h2>{t('overview.noResults')}</h2>
            <button className="ph-primary" onClick={reset}>{t('overview.clear')}</button>
          </div>}
        </section>
        <dialog className="ph-sheet" aria-label={t('overview.filters')} ref={sheet} onClick={e => { if (e.target === e.currentTarget) sheet.current?.close() }}>
          <form method="dialog" onSubmit={() => change(draft)}>
            <header className="ph-sectionbar"><h2>{t('overview.filters')}</h2>
              <button type="button" className="ph-icon ml-auto" aria-label={t('common.close')} onClick={() => sheet.current?.close()}><X size={20} /></button>
            </header>
            {([
              scope ? ['workspace', 'control.workspaces', workspaces.map(w => [w.id, w.name])] as const :
                ['project', 'phone.allProjects', snapshot.projects.map(p => [p.id, p.name])] as const,
              ['cli', 'overview.allClis', [...new Set(scopedTasks.map(a => a.cli).filter(Boolean))].map(cli => [cli, cli])],
            ] as const).map(([key, label, options]) => (
              <select key={key} aria-label={t(label)} value={draft[key] || ''} onChange={e => setDraft({ ...draft, [key]: e.target.value })}>
                <option value="">{t(label)}</option>
                {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            ))}
            <button className="ph-primary">{t('phone.filter')}</button>
            <button type="button" className="min-h-12 w-full text-accent" onClick={() => { reset(); sheet.current?.close() }}>{t('overview.clear')}</button>
          </form>
        </dialog>
      </div>
    )}
  </main>
}
