import { BrandIcon } from '../BrandIcon'
import { AlertCircle, ArrowRight, ChartNoAxesCombined, ChevronDown, ChevronRight, Clock, RefreshCw, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { call, errText, on } from '../../lib/api'
import { rolePreset } from '../../lib/itRoles'
import type { Person, WorkboardItem, WorkboardRow } from '../../lib/rooms'
import { loadFilters, matchesLoad, searchWorkboard, workboardItems, workboardRows, type LoadFilter, type LoadSort } from '../../lib/workboard'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { Avatar } from './RoomParts'
import { ProfileButton } from './MemberProfile'
import { useProjectText } from './projectTeamText'
import { useDeliveryText } from './deliveryText'
import './pmLoad.css'

interface BoardProps {
  room: string
  people: Person[]
  progress: (id: string, runId?: string) => void
}

// Progress also exists in the all-hands group, which has no project settings.
// Mount the full list on demand to avoid fetching job details on every visit.
export function PMLoadPanel(props: BoardProps) {
  const tx = useProjectText()
  const [open, toggle] = useState(false)
  return <details className="pm-load" onToggle={event => toggle(event.currentTarget.open)}>
    <summary><ChartNoAxesCombined size={17}/>{tx('pmPanel')}<span>{tx('load')}</span><ChevronDown size={16}/></summary>
    {open && <Capacity key={props.room} {...props}/>}
  </details>
}

function Job({ item, follow }: { item: WorkboardItem, follow: () => void }) {
  const tx = useProjectText()
  const dl = useDeliveryText()
  const fmt = useFmt()
  const reason = tx(item.reason === 'review' ? (item.state === 'active' ? 'peerReview' : 'waitReview')
    : item.reason === 'handoff' && item.state === 'waiting' ? 'waitHandoff' : item.reason)
  const time = (ms: number) => fmt.dateTime(ms / 1000)
  const phase = item.phase === 'review' ? 'reviewStage' : item.phase
  const cloudStep = item.reason === 'review' ? '' : phase === 'prepare' || phase === 'develop' || phase === 'publish' ||
    phase === 'reviewStage' || phase === 'accept' ? dl(phase) : ''
  return <article className="pm-job" data-run={item.runId} data-state={item.state} data-reason={item.reason}>
    <div className="pm-job-title">
      <span className="pm-state">{item.state === 'blocked' && <AlertCircle size={13}/>}{reason}</span>
      <span className="pm-goal" title={item.goal}>{item.goal}</span>
      <button className="rw-link pm-follow" onClick={follow} aria-label={tx('follow') + ' · ' + item.goal}>
        {tx('follow')}<ArrowRight size={13}/>
      </button>
    </div>
    <div className="pm-details">
      {item.forPM && <span>PM · {tx('handlePM')}</span>}
      {item.total > 0 && <span className="pm-steps">
        <progress max={item.total} value={item.done} aria-label={tx('stages')}/>
        {tx('stages')} {item.done}/{item.total}
      </span>}
      {item.round > 0 && <span>{dl('round')} {item.round}{cloudStep && ' · ' + cloudStep}</span>}
      {item.dueAtMs > 0 && <time title={fmt.zone}><Clock size={12}/>{tx('due')} {time(item.dueAtMs)}</time>}
      {item.updatedAt > 0 && <time title={fmt.zone}>{tx('updated')} {time(item.updatedAt)}</time>}
    </div>
  </article>
}

function PersonLoad({ row, person, filter, query, progress }: {
  row: WorkboardRow, person?: Person, filter: LoadFilter, query: string, progress: BoardProps['progress']
}) {
  const tx = useProjectText()
  const lang = useI18n(s => s.lang)
  const [expanded, expand] = useState(false)
  const items = workboardItems(row.items ?? [], filter, query)
  const role = person?.projectRole && rolePreset(person.projectRole, lang).title
  const title = [role, person?.host.name, person?.workspace.name, row.provider].filter(Boolean).join(' · ')
  const name = person?.name || row.name
  const counts = [
    ['active', row.active], ['waiting', row.assigned], ['pending', row.waiting],
    ['scheduled', row.scheduled], ['forPM', row.forPM], ['opened', row.roomOpen],
    ['review', row.roomReview], ['blocked', row.blocked], ['done', row.roomDone],
  ] as const
  return <section className="pm-person" data-agent={row.agentId} data-blocked={row.blocked > 0}>
    <div className="pm-person-header">
      <ProfileButton person={{id:row.agentId, name}} kind={row.provider?'cloud':'workspace'}>
        <Avatar person={person ?? {id: row.agentId, name}} size={34}/>
      </ProfileButton>
      <button className="pt-load" onClick={() => progress(row.agentId)} title={tx('openPerson')}>
        <span className="pm-name"><strong>{name}</strong><small title={title}><BrandIcon brand={row.provider} size={13} className="mr-1" fallback={null}/>{title}</small></span>
        <span className="pm-total">{tx('assigned')} <b>{row.load}</b></span>
        <ChevronRight size={16}/>
      </button>
    </div>
    <div className="pt-counts">
      {counts.map(([key, count]) =>
        <span key={key} data-metric={key} data-full={count > 0}>{tx(key)} <b>{count}</b></span>
      )}
    </div>
    {row.roomBlocked > 0 && <small className="pm-empty">{tx('roomFailed')} · {row.roomBlocked}</small>}
    {!!items.length && <div className="pm-jobs">
      {(expanded ? items : items.slice(0, 2)).map(item =>
        <Job key={item.runId} item={item} follow={() => progress(row.agentId, item.runId)}/>
      )}
      {items.length > 2 && <button className="rw-link pm-more" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {expanded ? tx('less') : tx('more') + ' (' + (items.length - 2) + ')'}
      </button>}
    </div>}
    {!items.length && <small className="pm-empty">{tx(row.load ? 'noLocal' : 'unassigned')}</small>}
  </section>
}

export function Capacity({room, people, progress}: BoardProps) {
  const tx = useProjectText()
  const t = useT()
  const [data, update] = useState<WorkboardRow[]>()
  const [error, warn] = useState('')
  const [stamp, refresh] = useState(0)
  const [query, search] = useState('')
  const [filter, select] = useState<LoadFilter>('all')
  const [sort, order] = useState<LoadSort>('attention')
  const persons = useMemo(() => new Map(people.map(p => [p.id, p])), [people])
  useEffect(() => {
    let current = 0
    let timer: number
    function reload() {
      const n = ++current
      void call<WorkboardRow[]>('OrchService','RoomWorkboard',room).then(rows => {
        if (current === n) { update(rows ?? []); warn('') }
      }, e => { if (current === n) warn(errText(e)) })
    }
    reload()
    const off = on('team:changed', () => { clearTimeout(timer); timer = window.setTimeout(reload, 180) })
    window.addEventListener('focus', reload)
    // A scheduled start can pass without an event while the coordinator is busy.
    const interval = window.setInterval(() => { if (!document.hidden) reload() }, 60_000)
    return () => {
      current++
      clearTimeout(timer)
      clearInterval(interval)
      off()
      window.removeEventListener('focus', reload)
    }
  }, [room,stamp])
  const matches = useMemo(() => searchWorkboard(data ?? [], query), [data, query])
  const rows = useMemo(() => workboardRows(matches, filter, sort), [matches, filter, sort])
  return <div className="pt-capacity">
    <div className="pm-top">
      <p className="rw-note">{tx('stats')}</p>
      <button className="rw-icon" aria-label={t('common.refresh')} onClick={() => refresh(n => n+1)}><RefreshCw/></button>
    </div>
    {error ? <p role="alert">{error}</p> : !data ? <p>{t('common.loading')}</p> : <>
      <div className="pm-tools">
        <label className="pm-search"><Search size={15}/>
          <input type="search" value={query} onChange={e => search(e.target.value)}
            placeholder={tx('memberSearch')} aria-label={tx('memberSearch')}/>
        </label>
        <select aria-label={tx('order')} value={sort} onChange={e => order(e.target.value as LoadSort)}>
          {(['attention','highFirst','lowFirst'] as const).map(s => <option key={s} value={s}>{tx(s)}</option>)}
        </select>
      </div>
      <div className="pm-filter">
        {loadFilters.map(f => <button key={f} data-filter={f} aria-pressed={filter===f} onClick={() => select(f)}>
          {tx(f)} <b>{matches.filter(row => matchesLoad(row, f)).length}</b>
        </button>)}
      </div>
      {!rows.length && <p className="rw-note">{data.length ? tx('noPeople') : t('room.empty')}</p>}
      {rows.map(row => <PersonLoad key={row.agentId} row={row} person={persons.get(row.agentId)}
        filter={filter} query={query} progress={progress}/>)}
    </>}
  </div>
}
