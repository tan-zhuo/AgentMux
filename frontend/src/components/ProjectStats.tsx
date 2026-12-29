import { AlertCircle, Bot, CheckCheck, ChevronRight, CircleCheck, Clock3, FolderKanban, Info, ListChecks, MessageCircleMore, Play } from 'lucide-react'
import { useState } from 'react'
import { acceptance, buckets, type Activity, type Orders, type OrderFilter, type ProjectTrend } from '../lib/projectOverview'
import { useFmt, useT } from '../store/useI18n'
import { useProjectLabels } from './projectText'

const states = [['all',Bot],['working',Play],['waiting',MessageCircleMore],['review',CheckCheck]] as const
const stages = ['working','waiting','review','other','offline'] as const

type Props = {
  counts: Activity
  orders?: Orders
  trend?: ProjectTrend
  days: number
  period: (n:number)=>void
  projects: number
  spaces: number
  groups: number
  detail: boolean
  browse: () => void
  inspect: (state: typeof states[number][0])=>void
  filter: (value: OrderFilter) => void
}

function Timeline({trend, days, period, filter}: Pick<Props,'trend'|'days'|'period'|'filter'>) {
  const tx = useProjectLabels(), fmt = useFmt()
  const [hover,highlight] = useState('')
  const data = trend?.days ?? []
  const hovered = data.find(d=>d.date===hover)
  const max = Math.max(1, ...data.map(day=>day.created))
  const scale = max === 1 ? 1 : Math.ceil(max/2)*2
  const created = data.reduce((sum,d)=>sum+d.created,0)
  const accepted = data.reduce((sum,d)=>sum+d.accepted,0)
  const title = tx('period')+' · '+fmt.zone
  return <section className="pj-panel pj-timeline">
    <header><h2>{tx('trend')}</h2><span className="pj-info" tabIndex={0} title={title} aria-label={title}><Info size={14}/></span>
      <div className="pj-period">{[7,30].map(n=><button key={n} aria-pressed={days===n} onClick={()=>period(n)}>{n} {tx('days')}</button>)}</div>
    </header>
    <div className="pj-keys">{hovered && <b>{hovered.date.slice(5).replace('-','/')}</b>}
      <span>{tx('incoming')} <b>{hovered?.created ?? (trend?created:'–')}</b></span>
      <span>{tx('accepted')} <b>{hovered?.accepted ?? (trend?accepted:'–')}</b></span>
    </div>
    <div className="pj-plot" onMouseLeave={()=>highlight('')}>
      {[scale,...(scale>1?[scale/2]:[]),0].map(n=><div key={n} className="pj-rule" style={{bottom:100*n/scale+'%'}}><small>{n}</small></div>)}
      {!!trend && !created && <span className="pj-quiet">{tx('noTrend')}</span>}
      {data.map(({date,created,accepted},i)=>{
        const day = date.slice(5).replace('-','/')
        const hint = date+' · '+tx('incoming')+' '+created+' · '+tx('accepted')+' '+accepted
        return <button key={date} data-day={date} title={hint} aria-label={hint} aria-disabled={!created} tabIndex={created?0:-1}
          onFocus={()=>highlight(date)} onBlur={()=>highlight('')} onMouseEnter={()=>highlight(date)}
          onClick={()=>{ if (created) filter({date}) }}>
          <i style={{height:100*created/scale+'%'}}><i style={{height:(created ? 100*accepted/created : 0)+'%'}}/></i>
          {(days===7 || i%6===0 || i===days-1) && <small>{day}</small>}
        </button>
      })}
    </div>
  </section>
}

function Distribution({orders,filter}: Pick<Props,'orders'|'filter'>) {
  const tx = useProjectLabels(), t = useT()
  let start = 0
  const segments = orders?.all ? buckets.map(k=>{
    const from=start
    start+=100*orders[k]/orders.all
    return 'var(--pj-'+k+') '+from+'% '+start+'%'
  }) : []
  return <section className="pj-panel pj-distribution">
    <header><h2>{tx('breakdown')}</h2><span className="pj-info" tabIndex={0} title={tx('info')} aria-label={tx('info')}><Info size={14}/></span></header>
    <div className="pj-ring-row">
      <button className="pj-ring" style={{background:segments.length?'conic-gradient('+segments.join(',')+')':undefined}}
        onClick={()=>filter({})} disabled={!orders?.all}><span><b>{orders?.all ?? '–'}</b>{tx('orders')}</span></button>
      <div className="pj-metrics">{buckets.map(b=><button key={b} data-bucket={b} data-state={b} disabled={!orders?.[b]}
        onClick={()=>filter({bucket:b})} title={b==='pending'?tx('pendingHint'):undefined}>
        <i/>{b==='pending'?tx('pending'):t(`team.${b}`)}<strong>{orders?.[b] ?? '–'}</strong>
      </button>)}</div>
    </div>
  </section>
}

export function ProjectStats(props:Props) {
  const {counts,orders,trend,projects,spaces,groups,detail,filter,browse,inspect} = props
  const t = useT(), tx = useProjectLabels()
  const [chart, switchChart] = useState('trend')
  const cards = [
    [FolderKanban,detail?tx('spaces'):t('overview.projects'),detail?spaces:projects,
      detail?tx('allGroups')+' '+groups:tx('spaces')+' '+spaces,browse],
    [ListChecks,tx('total'),orders?.all,tx('pending')+' '+(orders?.pending ?? '–')+' · '+t('team.running')+' '+(orders?.running ?? '–'),()=>filter({})],
    [CircleCheck,tx('rate'),acceptance(orders),t('team.accepted')+' '+(orders?.accepted??'–')+' / '+(orders?orders.all-orders.cancelled:'–'),()=>filter({bucket:'accepted'})],
    [Clock3,tx('stale'),trend?.stale,tx('except'),()=>filter({stale:true})],
    [AlertCircle,t('team.failed'),orders?.failed,t('team.review')+' '+(orders?.review??'–'),()=>filter({bucket:'failed'})],
  ] as const
  return <>
    <div className="pj-kpis">
      {cards.map(([Icon,name,count,hint,onClick],i)=><button key={i} onClick={onClick} disabled={count===undefined || i===2 && count==='–'}
        className="pj-panel pj-kpi" title={i===2?tx('basis'):hint} data-alert={i>=3 && !!count}>
        <span><Icon size={16}/>{name}</span><strong>{count??'–'}</strong><small>{hint}</small>
      </button>)}
    </div>
    <div className="pj-chart-tabs">
      {(['trend','breakdown','load'] as const).map(key=>
        <button key={key} aria-pressed={chart===key} onClick={()=>switchChart(key)}>{tx(key)}</button>)}
    </div>
    <div className="pj-plots" data-chart={chart}>
      <Timeline {...props}/>
      <Distribution {...props}/>
      <section className="pj-panel pj-load">
        <header><h2>{tx('load')}</h2><button onClick={()=>inspect('all')}>{tx('tasks')}<ChevronRight size={14}/></button></header>
        <div className="pj-agents">
          {states.map(([state,Icon])=><button className="pj-stat" data-state={state} key={state}
            disabled={state!=='all' && !counts[state]} onClick={()=>inspect(state)}>
            <Icon size={15}/>{state==='all'?tx('agent'):t(`overview.${state}`)}<strong>{counts[state]}</strong>
          </button>)}
        </div>
        <div className="pj-bar" aria-hidden>{stages.map(key=>counts[key]>0 && <i key={key} data-state={key} style={{flex:counts[key]}}/>)}</div>
        <div className="pj-idle"><span>{t('overview.other')} {counts.other}</span><span>{tx('offline')} {counts.offline}</span></div>
      </section>
    </div>
  </>
}
