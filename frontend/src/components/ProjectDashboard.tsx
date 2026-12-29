import { ArrowLeft, ArrowRight, Bot, FolderKanban, LayoutGrid, ListChecks, Maximize2, MessagesSquare, Minimize2, Pencil, Pin, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { agents, errText, teams } from '../lib/api'
import { deleteProject } from '../lib/deleteProject'
import { allTasks, type Filters, type Task } from '../lib/overview'
import { buckets, projectOrders, projectOverview, type OrderFilter } from '../lib/projectOverview'
import type { TeamRun } from '../lib/team'
import type { Project } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useDialogs } from '../store/useDialogs'
import { useFmt, useT } from '../store/useI18n'
import { TaskDetail } from './desktop/TaskDetail'
import { LoadFailure } from './LoadFailure'
import { ProjectBoard } from './ProjectBoard'
import { ProjectPeople } from './ProjectPeople'
import { ProjectStats } from './ProjectStats'
import { useProjectLabels } from './projectText'
import { useTeamRead } from './rooms/useTeamRead'
import type { Channels } from './rooms/useChannels'
import { useSearchText } from './searchText'
import { located, useLocationRequest } from './useSearchNavigation'
import './projects.css'
import './phone/phoneWork.css'

const distribution = ['working','waiting','review','other','offline'] as const
const batch = 36
type Tab = 'list'|'board'|'people'
type State = 'working'|'waiting'|'review'|'all'

interface Props {
  active: boolean
  projectId: string
  choose: (project: string) => void
  tasks: Task[]
  channels: Channels
  onTasks: (filters: Filters) => void
  onChat: (room: string) => void
  onRun: (run: TeamRun) => void
  onInspect?: (agentId: string)=>void
  pins?: string[]
  togglePin?: (id: string) => void
}

export function ProjectDashboard({active, projectId, choose, tasks, channels, onTasks, onChat, onRun, onInspect, pins = [], togglePin }: Props) {
  const t = useT(), tx = useProjectLabels(), fmt = useFmt()
  const snapshot = useAppStore(s => s.snapshot)
  const loading = useAppStore(s => s.loading)
  const error = useAppStore(s => s.loadError)
  const open = useDialogs(s => s.open)
  const [busy, wait] = useState(false)
  const [screen, expand] = useState(false)
  const [query, search] = useState('')
  const [days, period] = useState(7)
  const [limit, show] = useState(batch)
  const [target, inspect] = useState('')
  const [mode, setMode] = useState<{id:string;tab:Tab;status:State;filter:OrderFilter;workspace?:{id:string}}>()
  const pending = useLocationRequest(s => s.pending?.kind === 'workspace' ? s.pending : undefined)
  const changed = useSearchText()('changed')
  const field = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const previousScroll = useRef(0)
  const currentView = useRef<string | null>(null)
  useLayoutEffect(()=>{
    currentView.current = active ? projectId : null
    return ()=>{ currentView.current = null }
  },[projectId,active])
  const { rows, totals } = useMemo(() => projectOverview(snapshot, tasks, channels.directory.groups),
    [snapshot, tasks, channels.directory.groups])
  const selected = rows.find(r=>r.project.id===projectId)
  const scopedTasks = useMemo(()=>projectId ? tasks.filter(task=>task.project.id===projectId) : tasks,[tasks,projectId])
  const focused = scopedTasks.find(task=>task.agent.id===target)
  const summary = useTeamRead(teams.projectCounts, active)
  const timeline = useCallback((signal:AbortSignal)=>teams.projectTrend(signal,projectId,days,fmt.zone),[projectId,days,fmt.zone])
  const trend = useTeamRead(timeline,active)
  const linked = useMemo(() => {
    const projects = new Set(snapshot.projects.map(p => p.id))
    return channels.directory.groups.filter(g => g.projectId && projects.has(g.projectId))
  }, [channels.directory.groups, snapshot.projects])
  const orders = useMemo(() => summary.data && channels.loaded && !channels.error
    ? projectOrders(summary.data, linked, snapshot.projects) : undefined,
  [summary.data, linked, snapshot.projects, channels.loaded, channels.error])
  const groups = selected?.groups ?? linked
  const scope = mode?.id===projectId ? mode : undefined
  const tab = scope?.tab ?? (!projectId ? 'list' : groups.length ? 'board' : 'people')
  const filter = scope?.filter ?? emptyFilter
  const state = scope?.status ?? 'all'
  const term = query.trim().toLowerCase()
  const pinned = new Set(pins)
  const shown = rows.filter(r => !term || r.terms.some(v => v?.toLowerCase().includes(term)))
    .sort((a,b) => Number(pinned.has(b.project.id)) - Number(pinned.has(a.project.id)))
  function openProject(id: string, tab?: Tab) {
    if (!projectId) previousScroll.current = scroller.current?.scrollTop ?? 0
    inspect('')
    setMode(tab ? {id,tab,status:'all',filter:{}} : undefined)
    choose(id)
  }
  function switchTo(tab:Tab, filter:OrderFilter={}, status:State='all', reveal=false) {
    inspect('')
    setMode({id:projectId,tab,filter,status})
    if (reveal) requestAnimationFrame(()=>content.current?.scrollIntoView({block:'start'}))
  }
  function add() { open({kind:'project', onSaved: p => {search(''); openProject(p.id,'people')}}) }
  async function remove(p: Project) {
    if (await deleteProject(p)) {
      if (pinned.has(p.id)) togglePin?.(p.id)
      if (currentView.current !== projectId) return
      if (p.id===projectId) openProject('')
      search('')
    }
  }
  function actions(project:Project) {
    return <>
      <button className="am-icon-btn pj-edit" onClick={() => open({kind:'project',project})} title={tx('edit')}
        aria-label={tx('edit')+' · '+project.name}><Pencil size={15}/></button>
      <button className="am-icon-btn pj-delete" title={t('tree.deleteProject')} aria-label={t('tree.deleteProject')+' · '+project.name}
        onClick={()=>void remove(project)}><Trash2 size={16}/></button>
    </>
  }
  async function refresh() {
    const store = useAppStore.getState()
    wait(true)
    summary.refresh()
    trend.refresh()
    channels.retry()
    try { await agents.refreshAll() }
    catch (e) { store.toast('error', errText(e)) }
    finally {
      await Promise.allSettled([store.refreshSnapshot(),store.refreshConnections()])
      wait(false)
    }
  }
  useLayoutEffect(()=>{
    scroller.current?.scrollTo(0, projectId ? 0 : previousScroll.current)
    inspect('')
  }, [projectId])
  useLayoutEffect(() => {
    if (!active || !pending || pending !== useLocationRequest.getState().pending) return
    const space = snapshot.workspaces.find(w => w.id === pending.id)
    // The phone can render the previous project once before navigation completes.
    if (space && space.projectId !== projectId) return
    located()
    if (!space || !selected) return useAppStore.getState().toast('warn', changed)
    inspect('')
    setMode({id:projectId,tab:'people',status:'all',filter:{},workspace:{id:space.id}})
  }, [active, pending, projectId, snapshot.workspaces, selected, changed])
  useEffect(() => {
    if (!active) return
    function back(e: Event) {
      if (e.defaultPrevented) return
      if (focused) inspect('')
      else if (screen) expand(false)
      else if (projectId) { setMode(undefined); choose('') }
      else if (tab!=='list') setMode(undefined)
      else if (query) search('')
      else return
      e.preventDefault()
    }
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
        document.querySelector('dialog[open],[aria-modal=true]:not([inert]),[role=menu]:not([inert])')) return
      if (e.key === 'Escape') back(e)
      if (e.key === '/' && field.current && !(e.target instanceof HTMLElement && e.target.closest('textarea,input,select,[contenteditable]'))) {
        e.preventDefault()
        field.current.focus()
      }
    }
    window.addEventListener('phone:back', back)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('phone:back', back)
      window.removeEventListener('keydown', key)
    }
  }, [active, projectId, focused, screen, tab, query, choose])

  if (error) return <LoadFailure error={error}/>
  if (projectId && !selected) return <div className="pj-empty">
    {t(loading?'common.loading':'panel.projectNotFound')}
    <button className="am-button" onClick={()=>openProject('')}>{tx('overview')}</button>
  </div>
  const current = selected?.project
  const statistics = current ? orders?.byProject.get(current.id) : orders?.totals
  const board = (f:OrderFilter)=>switchTo('board',f,'all',true)
  const people = (status:State)=>switchTo('people',{},status,true)
  const screenText = tx(screen?'exit':'screen')
  return <div className="pj-frame" data-screen={screen && active || undefined}>
    <section className="pj-dashboard" aria-label={tx('overview')}>
    <header className="pj-header" data-detail={!!current}>
      {current && <button className="am-icon-btn pj-history-back" onClick={()=>openProject('')} aria-label={tx('overview')}><ArrowLeft size={19}/></button>}
      {current && <button className="pj-parent" onClick={()=>openProject('')}>{tx('overview')} <ArrowRight size={14}/></button>}
      <h1 title={current?.name}>{current?.name || tx('overview')}</h1>
      {current && actions(current)}
      <button className="am-icon-btn pj-refresh" disabled={busy || loading} onClick={refresh} aria-label={t('common.refresh')}>
        <RefreshCw size={17} className={busy ? 'animate-spin' : undefined}/>
      </button>
      <button className="am-button pj-screen" onClick={()=>expand(!screen)} aria-pressed={screen} title={screenText} aria-label={screenText}>
        {screen?<Minimize2 size={16}/>:<Maximize2 size={16}/>}<span>{screenText}</span>
      </button>
      {!current && <button className="am-button pj-create" data-variant="primary" onClick={add} aria-label={t('project.new')} title={t('project.new')}>
        <Plus size={17}/><span>{t('project.new')}</span></button>}
    </header>
    <div className="pj-scroll" ref={scroller}>
      <div className="pj-body">
        <ProjectStats counts={selected?.counts ?? totals} orders={statistics} trend={trend.data} days={days} period={period}
          projects={rows.length} spaces={selected?.workspaces??snapshot.workspaces.length} groups={groups.length} detail={!!selected}
          browse={()=>current?people('all'):switchTo('list',{},'all',true)}
          inspect={people} filter={board}/>
        {(summary.error || trend.error || channels.error) && <p className="pj-warning" role="alert">{tx('failed')} · {summary.error || trend.error || channels.error}
          <button className="am-button" onClick={()=>{summary.refresh();trend.refresh();channels.retry()}}>{t('common.retry')}</button></p>}
        <div ref={content} className="pj-content">
        <div className="pj-tools">
          <div className="pj-tabs">
            {!current && <button aria-pressed={tab==='list'} onClick={()=>switchTo('list')}><LayoutGrid size={16}/>{tx('list')}<small>{term ? shown.length+' / ' : ''}{rows.length}</small></button>}
            <button aria-pressed={tab==='board'} onClick={()=>switchTo('board')}><ListChecks size={17}/>{tx('board')}</button>
            <button className="pj-to-agents" aria-pressed={tab==='people'} onClick={()=>switchTo('people')}><Bot size={17}/>{current?tx('people'):tx('agent')}</button>
          </div>
          {current && <div className="pj-chats">{groups.map(g=><button key={g.id} onClick={()=>onChat(g.id)}>
            <MessagesSquare size={14}/><span>{g.name}</span></button>)}</div>}
          {tab==='list' && !!rows.length && <label className="pj-search"><Search size={16}/><input type="search" value={query} ref={field}
            aria-label={t('phone.findProject')} placeholder={t('phone.findProject')}
            onChange={e => { search(e.target.value); show(batch) }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && shown.length === 1) openProject(shown[0].project.id) }}/></label>}
        </div>
        {tab==='board' && <ProjectBoard key={projectId+':'+channels.directory.revision} project={projectId} projects={snapshot.projects}
          active={active} groups={groups} filter={filter} change={f=>switchTo('board',f)} inspect={onRun} onChat={onChat}/>}
        {tab==='people' && <>
          {state!=='all' && <button className="am-button pj-filter-tag" onClick={()=>people('all')}>{t(`overview.${state}`)}<X size={14}/></button>}
          <ProjectPeople project={current} tasks={scopedTasks} status={state==='all'?undefined:state} workspace={scope?.workspace}
            onInspect={onInspect ?? (id=>{useAppStore.getState().select({kind:'agent',id});inspect(id)})}
            onManage={workspace=>onTasks({...allTasks,project:projectId,state,workspace})}/>
        </>}
        {tab==='list' && (!rows.length ? <div className="pj-panel pj-empty">
          <FolderKanban size={35}/><h2>{loading ? t('common.loading') : tx('empty')}</h2>
          {!loading && <p>{tx('hint')}</p>}
        </div> : <>
          <div className="pj-grid">
            {shown.slice(0,limit).map(({project, counts, workspaces, tone, groups}) => {
              const { id, name } = project
              const pin = pinned.has(id)
              const assigned = orders?.byProject.get(id)
              const openTasks = () => openProject(id)
              const openAgents = () => openProject(id, 'people')
              const parts = groups.length ? buckets.map(key => ({
                key, count:assigned?.[key] ?? 0, label:key === 'pending' ? tx('pending') : t(`team.${key}`),
              })) : distribution.map(key => ({
                key, count:counts[key], label:key === 'offline' ? tx('offline') : t(`overview.${key}`),
              }))
              const visible = parts.filter(part => part.count > 0)
              return <article key={id} className="pj-card" data-project={id}>
                <div className="pj-title">
                  <button className="pj-open" onClick={openTasks} title={name}>
                    <i data-tone={tone}><FolderKanban size={20}/></i>
                    <span><strong>{name}</strong><small>{workspaces} {tx('spaces')} · {counts.all} Agent
                      {groups.length > 0 && counts.offline > 0 && ' · '+tx('offline')+' '+counts.offline}</small></span>
                  </button>
                  {togglePin && <button className="am-icon-btn pj-pin" onClick={() => togglePin(id)} aria-pressed={pin}
                    aria-label={t(pin ? 'overview.unpin' : 'overview.pin')+' · '+name}><Pin size={15}/></button>}
                  {actions(project)}
                </div>
                <button className="pj-status" onClick={openTasks}>
                  <span className="pj-bar" aria-hidden>
                    {visible.map(({key,count}) => <i key={key} data-state={key} style={{flex:count}}/>)}
                  </span>
                  <span className="pj-legend">
                    {visible.length > 0 && <em>{groups.length ? tx('orders') : 'Agent'}</em>}
                    {visible.length ? visible.map(({key,count,label}) => <span key={key} data-state={key}>
                      {label} {count}
                    </span>) : groups.length ? assigned ? t('team.empty') : '–' : workspaces ? t('agent.new') : tx('start')}
                  </span>
                </button>
                {groups.length > 0 && <div className="pj-chats">{groups.map(g => <button key={g.id} onClick={() => onChat(g.id)}>
                  <MessagesSquare size={14}/><span>{g.name}</span>
                </button>)}</div>}
                <footer>
                  <button className="pj-manage" onClick={openAgents}>
                    <Bot size={16}/>{tx('tasks')}</button>
                  {groups.length > 0 && <button className="pj-orders pj-link" onClick={()=>openProject(id,'board')}>
                    {tx('rooms')} {assigned?.all ?? '–'}<ArrowRight size={15}/></button>}
                </footer>
              </article>
            })}
          </div>
          {!shown.length && <div className="pj-empty">{t('overview.noResults')}</div>}
          {shown.length > limit && <button className="am-button pj-more" onClick={() => show(limit+batch)}>{tx('more')}</button>}
        </>)}
        </div>
      </div>
    </div>
    </section>
    {focused && active && <aside className="pj-control">
      <TaskDetail task={focused} back={()=>inspect('')}/>
    </aside>}
  </div>
}

const emptyFilter: OrderFilter = {}
