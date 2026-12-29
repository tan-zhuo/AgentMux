import { ChevronRight, History, MessageSquareText, Network, Plus, RefreshCw, Search, Star, Workflow as WorkflowIcon, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { errText, on, rooms, teams, type WorkflowCatalog } from '../../lib/api'
import type { Task } from '../../lib/overview'
import { roomRead, roomRefresh } from '../../lib/roomRefresh'
import { participants, workflowBindings, type RoomGroup } from '../../lib/rooms'
import type { TeamRun } from '../../lib/team'
import { usePanelWidth } from '../../lib/usePanelWidth'
import { presets, presetTemplate, workflowText, type WorkflowTemplate } from '../../lib/workflow'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { Splitter } from '../Splitter'
import type { TeamView } from '../desktop/navigation'
import { GroupBadge } from './GroupBadge'
import { canvasText } from './canvasText'
import { useLibraryText } from './libraryText'
import { useTeamRead } from './useTeamRead'
import type { Channels } from './useChannels'
import './collaboration.css'

const Workflow = lazy(() => import('./Workflow').then(m => ({default: m.Workflow})))
const views = [['library',WorkflowIcon], ['history',History], ['advanced',Network]] as const
interface Props {
  view: TeamView
  choose: (next: TeamView) => void
  active: boolean
  channels: Channels
  tasks: Task[]
  openChat: () => void
  children: ReactNode
}

function RunHistory({ groups, inspect }: {
  groups: RoomGroup[]; inspect: (run: TeamRun) => void
}) {
  const t = useT(), tx = useLibraryText(), fmt = useFmt()
  const [room, setRoom] = useState('')
  const [failure, warn] = useState('')
  const [pending, wait] = useState('')
  const live = useRef(false)
  const { data: list, error: readError, refresh } = useTeamRead(teams.list)
  const error = readError || failure
  useEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])
  async function open(id: string) {
    wait(id)
    warn('')
    try {
      const run = await teams.get(id)
      if (live.current) inspect(run)
    } catch (e) { warn(errText(e)) }
    finally { wait('') }
  }
  const groupById = new Map(groups.map(g => [g.id, g]))
  const rows = list?.filter(r => !room || r.roomId === room)
  return <section className="wl-history">
    <header className="wl-toolbar">
      <select className="am-input" value={room} aria-label={tx('room')} onChange={e => setRoom(e.target.value)}>
        <option value="">{tx('all')}</option>
        {groups.map(g => <option value={g.id} key={g.id}>{g.name}</option>)}
        {room && !groups.some(g => g.id === room) && <option value={room} disabled>{t('room.missing')}</option>}
      </select>

      <button className="am-icon-btn" aria-label={t('common.refresh')} onClick={() => { warn(''); refresh() }}><RefreshCw size={16}/></button>
    </header>
    <p className="wl-hint">{tx('recent')}</p>
    {error && <p role="alert">{error}</p>}
    {!error && !rows?.length && <p className="wl-empty">{rows ? t('team.empty') : t('common.loading')}</p>}
    {rows?.map(r => <button className="wl-run" key={r.id} onClick={() => void open(r.id)} disabled={!!pending}>
      <span><strong>{r.goal}</strong><small>{r.roomId ? groupById.get(r.roomId)?.name ?? t('room.missing') : tx('advanced')} · {fmt.dateTime(r.updatedAt / 1000)}</small></span>
      <small data-status={r.status}>{pending === r.id ? t('common.loading') : t(`team.${r.status}`)}</small><ChevronRight size={16}/>
    </button>)}
  </section>
}

// A compact, read-only rendering of the actual dependency graph. Dots mark
// handoffs, review gates are diamonds, and dashed arcs are return paths.
function Diagram({ flow }: { flow: WorkflowTemplate }) {
  const levels: number[] = []
  for (const s of flow.steps) levels.push(Math.max(0, ...(s.dependsOn ?? []).map(n => (levels[n-1] ?? 0)+1)))
  const depth = Math.max(1, ...levels)
  const nodes = levels.map((level,i) => {
    const count = levels.filter(n => n === level).length
    const row = levels.slice(0,i).filter(n => n === level).length
    return { x: 9 + 122 * level / depth, y: 26 + (row - (count-1)/2)*Math.min(20,38/Math.max(1,count-1)) }
  })
  return <svg className="wl-graph" aria-hidden viewBox="0 0 140 56">
    {flow.steps.map((s,i) => {
      const p = nodes[i]
      return <g key={i}>
        {s.dependsOn?.map(n => {
          const q = nodes[n-1]
          const x = (p.x+q.x)/2
          return <path key={n} d={`M${p.x},${p.y} C${x},${p.y} ${x},${q.y} ${q.x},${q.y}`}/>
        })}
        {s.repairTo?.map(n => {
          const q = nodes[n-1]
          return <path key={'r'+n} className="wl-repair" d={`M${p.x},${p.y} C${p.x},56 ${q.x},56 ${q.x},${q.y}`}/>
        })}
      </g>
    })}
    {nodes.map(({x,y},i) => flow.steps[i].gate ?
      <rect key={i} x={x-4} y={y-4} width="8" height="8" rx="1.5" transform={`rotate(45 ${x} ${y})`}/> :
      <circle key={i} cx={x} cy={y} r="3.5"/>)}
  </svg>
}

function Library({ channels, tasks, openChat, inspect, groups, room, pick }: Pick<Props,'channels'|'tasks'|'openChat'> & {
  room: string; pick: (id: string) => void
  groups: RoomGroup[]; inspect: (r: TeamRun, notice: string) => void
}) {
  const t = useT(), tx = useLibraryText()
  const lang = useI18n(s => s.lang)
  const wf = workflowText(lang), ct = canvasText(lang)
  const [catalog, setCatalog] = useState<WorkflowCatalog>()
  const [filter, search] = useState('')
  const [query, find] = useState('')
  const [editor, edit] = useState('')
  const [error, warn] = useState('')
  const [pending, wait] = useState(false)
  const [reload, retry] = useState(0)
  const panel = usePanelWidth('workflowGroups', 196, 350, 264)
  const pendingSave = useRef(false)
  const { directory } = channels
  const selected = groups.find(g => g.id === room)
  useEffect(() => {
    if (!selected) edit('')
  }, [selected])
  const available = catalog?.templates.filter(f => !f.roomId || f.roomId === room) ?? []
  const builtin = presets.filter(key => key !== 'blank').map(key => presetTemplate(key, lang))
  const ids = new Map([...builtin,...catalog?.templates ?? []].map(f => [f.id, f.name]))
  const stale = !!catalog && catalog.directoryRevision !== directory.revision
  const blocked = pending || !catalog || stale || !!channels.error || !selected
  const visibleGroups = groups.filter(g => g.name.toLowerCase().includes(filter.toLowerCase().trim()))
  const text = query.trim().toLowerCase()
  const sections = [
    ['local', available.filter(f => f.roomId)],
    ['shared', available.filter(f => !f.roomId)],
    ['builtin', builtin],
  ] as const
  const matches = (f: WorkflowTemplate) => !text || [f.name,...f.steps.map(s => s.name)].some(n => n.toLowerCase().includes(text))
  useEffect(() => {
    if (editor) return
    const owner = new AbortController()
    const sync = roomRefresh(async () => {
      try {
        const next = await roomRead(() => rooms.workflowCatalog(), owner.signal)
        if (owner.signal.aborted || pendingSave.current) return
        setCatalog(prev => prev && prev.revision > next.revision ? prev : next)
        warn('')
      } catch (e) { if (!owner.signal.aborted) warn(errText(e)) }
    }, 120)
    sync.start()
    const stop = on('rooms:workflows', sync.request)
    window.addEventListener('focus', sync.request)
    window.addEventListener('agentmux:stream-resumed', sync.request)
    return () => {
      owner.abort(); stop(); sync.stop()
      window.removeEventListener('focus', sync.request)
      window.removeEventListener('agentmux:stream-resumed', sync.request)
    }
  }, [reload, directory.revision, editor])

  function choose(id: string) {
    pick(id)
    find('')
  }
  function refresh() {
    channels.retry()
    retry(n => n + 1)
  }
  async function toggle(id: string) {
    if (!catalog || blocked || pendingSave.current) return
    pendingSave.current = true
    wait(true)
    warn('')
    const next = catalog.defaults[room] === id ? '' : id
    try {
      const saved = await rooms.saveWorkflowCatalog(catalog.revision, catalog.directoryRevision, room, available, next)
      setCatalog(saved)
    } catch (e) {
      const msg = errText(e)
      warn(msg.includes('changed') ? tx('retry') : msg)
    } finally { pendingSave.current = false; wait(false) }
  }
  function item(f: WorkflowTemplate) {
    const starred = catalog?.defaults[room] === f.id
    return <article key={f.id} className="wl-item" data-template={f.id}>
      <button className="wl-open" onClick={() => edit(f.id)} disabled={blocked} title={tx('open')}>
        <Diagram flow={f}/>
        <span><strong>{f.name}</strong>
          <small>{ct('steps',f.steps.length)} · {f.steps.map(s => s.name).join(' / ')}</small>
        </span>
      </button>
      <button className="wl-default" aria-pressed={starred} aria-label={(starred ? tx('unset') : tx('make'))+' · '+f.name}
        title={starred ? tx('unset') : tx('make')} disabled={blocked} onClick={() => void toggle(f.id)}>
        <Star size={16} fill={starred ? 'currentColor' : 'none'}/><span>{starred ? wf('defaultTag') : tx('make')}</span>
      </button>
      <button className="am-icon-btn wl-go" title={tx('open')} aria-label={tx('open')+' · '+f.name}
        disabled={blocked} onClick={() => edit(f.id)}><ChevronRight size={17}/></button>
    </article>
  }
  const problem = channels.error || error || (stale ? tx('retry') : !selected ? t('room.missing') : '')
  const people = editor ? participants(tasks, directory, room).filter(p => !selected?.projectId || p.project.id === selected.projectId) : []
  return <>
    <div className="wl-layout" inert={!!editor && !!selected}>
      <aside className="wl-rooms" style={{width:panel.value}}>
        <label className="wl-search"><Search size={16}/><input value={filter} onChange={e => search(e.target.value)} placeholder={tx('searchGroup')}/></label>
        <h2>{tx('room')} · {groups.length}</h2>
        <div className="wl-roster">
          {visibleGroups.map(g => <button key={g.id} className="wl-group" data-room={g.id} disabled={pending}
            aria-pressed={room === g.id} onClick={() => choose(g.id)}>
            <GroupBadge id={g.id} name={g.name}/>
            <span><strong>{g.name}</strong>
              <small>{catalog ? ids.get(catalog.defaults[g.id]) || tx('unassigned') : t('common.loading')}</small></span>
          </button>)}
          {!visibleGroups.length && <p className="wl-empty">{tx('noResult')}</p>}
        </div>
        <Splitter {...panel} overlay label={tx('room')}/>
      </aside>
      <section className="wl-content">
        <div className="wl-tools">
          <div className="wl-toolbar">
            <h2>{selected?.name}</h2>
            <select className="am-input wl-group-select" aria-label={tx('room')} value={room} disabled={pending} onChange={e => choose(e.target.value)}>
              {!selected && <option value={room} disabled>{t('room.missing')}</option>}
              {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
            <button className="am-icon-btn wl-chat" onClick={() => { channels.pick(room); openChat() }} disabled={!selected || pending}
              title={tx('chat')} aria-label={tx('chat')}><MessageSquareText size={17}/></button>
            <label className="wl-search"><Search size={16}/><input placeholder={tx('search')} value={query} onChange={e => find(e.target.value)}/></label>
            <button className="am-button wl-create" data-variant="primary" disabled={blocked} onClick={() => edit('blank')}>
              <Plus size={16}/>{ct('create')}
            </button>
          </div>
          <p className="wl-hint">{tx('hint')}</p>
          {problem && <p role="alert">{problem}<button className="am-button" onClick={refresh}><RefreshCw size={15}/>{t('common.retry')}</button></p>}
        </div>
        <div className="wl-scroll" key={room}>
          {!catalog && !problem && <p className="wl-empty">{t('common.loading')}</p>}
          {catalog && selected && sections.map(([key, list]) => {
            const shown = list.filter(matches)
            return shown.length ? <section key={key}><h3>{wf(key)}<small>{shown.length}</small></h3>
              <div className="wl-list">{shown.map(item)}</div></section> : null
          })}
          {catalog && !sections.some(([,list]) => list.some(matches)) && <p className="wl-empty">{tx('noResult')}</p>}
        </div>
      </section>
    </div>
    {editor && selected && <div className="rw-hub wl-editor">
      <Suspense fallback={<div className="rw-shade" role="status">{t('common.loading')}</div>}>
        <Workflow room={room} initialTemplateId={editor} roomName={selected.name} goal=""
          revision={directory.revision} people={people} departments={directory.departments}
          roleBindings={workflowBindings(selected)} close={() => edit('')} saved={inspect}/>
      </Suspense>
    </div>}
  </>
}

export function Collaboration({ view, choose, active, channels, tasks, openChat, children }: Props) {
  const tx = useLibraryText(), t = useT()
  const [notice, report] = useState('')
  // Keep the library selection across collaboration tabs. On re-entry follow
  // the active chat, without changing that chat just by browsing the library.
  const [selection, pick] = useState('')
  useEffect(() => {
    if (!active) { pick(''); report('') }
  }, [active])
  const groups = [{id:'all', name:t('room.all'), memberIds:[], leaderId:'', topic:''}, ...channels.directory.groups]
  function inspect(run: TeamRun, message = '') {
    channels.link(run)
    report(message)
    choose('advanced')
  }
  return <div className="wl-hub" data-advanced={view === 'advanced' || undefined}>
    {view !== 'advanced' && <h1 className="wl-mobile-title hidden">{t('team.short')}</h1>}
    <nav className="wl-tabs" aria-label={t('team.short')}>
      {views.map(([name, Icon]) => <button type="button" className="wl-tab" data-view={name} key={name}
        aria-pressed={view === name} onClick={() => { report(''); choose(name) }}><Icon size={17}/>{tx(name)}</button>)}
    </nav>
    {notice && <p role="alert">{notice}<button className="am-icon-btn" aria-label={t('common.close')} onClick={() => report('')}><X size={16}/></button></p>}
    {active && view === 'library' && <Library channels={channels} groups={groups} room={selection || channels.id}
      pick={pick} tasks={tasks} openChat={openChat} inspect={inspect}/>}
    {active && view === 'history' && <RunHistory groups={groups} inspect={inspect}/>}
    <div className="wl-execution" hidden={view !== 'advanced'}>{children}</div>
  </div>
}
