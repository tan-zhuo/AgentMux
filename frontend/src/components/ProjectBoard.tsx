import { ArrowUpRight, MessagesSquare, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, teams } from '../lib/api'
import { buckets, orderStage, type Bucket, type OrderFilter } from '../lib/projectOverview'
import type { TeamRun } from '../lib/team'
import type { RoomGroup } from '../lib/rooms'
import { useFmt, useT } from '../store/useI18n'
import { useProjectLabels } from './projectText'
import { useTeamRead } from './rooms/useTeamRead'

interface Props {
  project: string
  projects: {id:string;name:string}[]
  groups: RoomGroup[]
  active: boolean
  filter: OrderFilter
  change: (filter: OrderFilter)=>void
  inspect: (run:TeamRun)=>void
  onChat: (room:string)=>void
}

export function ProjectBoard({project, projects, groups, active, filter, change, inspect, onChat}: Props) {
  const t = useT(), tx = useProjectLabels(), fmt = useFmt()
  const [room, pick] = useState('')
  const [pending, wait] = useState('')
  const [failure,warn] = useState('')
  const request = useRef<AbortController | null>(null)
  const read = useCallback((signal:AbortSignal)=>teams.projectDetails(signal,project,room,filter,fmt.zone),
    [project,room,filter,fmt.zone])
  const {data, error,refresh} = useTeamRead(read,active && groups.length>0)
  useEffect(()=>{
    wait('')
    warn('')
    return ()=>request.current?.abort()
  },[read,active])
  async function open(id:string) {
    const controller = new AbortController()
    request.current = controller
    wait(id)
    warn('')
    try {
      const run = await teams.get(id,controller.signal)
      if (!controller.signal.aborted) inspect(run)
    } catch(e) { if (!controller.signal.aborted) warn(errText(e)) }
    finally { if (!controller.signal.aborted) wait('') }
  }
  const groupNames = new Map(groups.map(g=>[g.id,g]))
  const names = new Map(projects.map(p=>[p.id,p.name]))
  const matching = data?.filter(r=>!r.chat && r.projectId && (!project || r.projectId===project)
    && !!r.roomId && groupNames.get(r.roomId)?.projectId===r.projectId && (!room || room===r.roomId))
  const lanes = buckets.map(b=>({b, rows:matching?.filter(r=>orderStage(r.status)===b) ?? []})).filter(col=>col.rows.length)
  if (!groups.length) return <div className="pj-panel pj-unlinked"><MessagesSquare size={27}/>{tx('noGroup')}</div>
  return <section className="pj-board">
    <header>
      <select className="am-input pj-room" aria-label={tx('allGroups')} value={room} onChange={e=>pick(e.target.value)}>
        <option value="">{tx('allGroups')}</option>
        {groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
      <select className="am-input pj-bucket" aria-label={tx('allStates')} value={filter.bucket||''}
        onChange={e=>change({...filter, bucket:e.target.value as Bucket})}>
        <option value="">{tx('allStates')}</option>
        {buckets.map(b=><option key={b} value={b}>{b==='pending'?tx('pending'):t(`team.${b}`)}</option>)}
      </select>
      {(filter.date||filter.stale) && <button className="am-button pj-filter-tag" onClick={()=>change({bucket:filter.bucket})}>
        {filter.date||tx('stale')}<X size={14}/></button>}
      <button className="am-icon-btn" aria-label={t('common.refresh')} onClick={()=>{warn('');refresh()}}><RefreshCw size={16}/></button>
      <small>{tx('latest')}</small>
    </header>
    {(error || failure) && <p role="alert">{error||failure}</p>}
    {!error && !lanes.length && <div className="pj-panel pj-unlinked">{data?tx('noTasks'):t('common.loading')}</div>}
    <div className="pj-lanes">{lanes.map(({b,rows})=><section key={b} data-state={b} className="pj-lane">
      <h3><i/>{b==='pending'?tx('pending'):t(`team.${b}`)} <small>{rows.length}</small></h3>
      {rows.map(r=><article key={r.id} className="pj-panel pj-job">
        <button className="pj-job-open" disabled={!!pending} onClick={()=>void open(r.id)}>
          <ArrowUpRight size={16}/>
          {!project && <span>{names.get(r.projectId)}</span>}
          <strong>{r.goal}</strong>
          <small><b>{pending===r.id?t('common.loading'):t(`team.${r.status}`)}</b><time>{fmt.dateTime(r.updatedAt/1000)}</time></small>
        </button>
        <button className="pj-job-chat" onClick={()=>onChat(r.roomId!)}><MessagesSquare size={14}/>{groupNames.get(r.roomId!)?.name}</button>
      </article>)}
    </section>)}</div>
  </section>
}
