import { Activity, ChevronRight, RefreshCw } from 'lucide-react'
import { fleetSorts, fleetThresholds, type FleetSort, type Reading } from '../lib/fleet'
import type { Server } from '../lib/types'
import { useFmt, useI18n, useT } from '../store/useI18n'
import type { useFleet } from './useFleet'
import './fleet.css'

const labels = {
  title:['集群负荷','叢集負荷','ホスト負荷','Fleet load'],
  high:['高占用','高用量','高使用率','High usage'],
  unread:['采集异常','採集異常','取得エラー','Unavailable'],
  default:['默认顺序','預設順序','既定の順序','Default order'],
  cpu:['CPU 优先','CPU 優先','CPU 順','Highest CPU'],
  memory:['内存优先','記憶體優先','メモリ順','Highest memory'],
  disk:['磁盘优先','磁碟優先','ディスク順','Highest disk'],
  load:['负载优先','負載優先','負荷順','Highest load'],
  minute:['1 分钟负载','1 分鐘負載','1 分負荷','1m load'],
  drive:['磁盘','磁碟','ディスク','Disk'],
  stale:['采样已过期','取樣已過期','取得値が古くなりました','Reading expired'],
  scope:['仅采集已连接主机，每轮结束 20 秒后刷新。磁盘显示占用最高的卷。','僅採集已連線主機，每輪結束 20 秒後重新整理。磁碟顯示用量最高的卷。','接続中のホストのみ、取得完了から20秒後に更新。ディスクは最大使用率のボリューム。','Connected hosts only. Refreshes 20s after each pass. Disk shows the fullest volume.'],
} as const

function useFleetText() {
  const lang = useI18n(s => s.lang)
  return (key:keyof typeof labels) => labels[key][{ zh:0,'zh-Hant':1,ja:2,en:3 }[lang]]
}

export function FleetToolbar({ fleet,hosts }: {fleet:ReturnType<typeof useFleet>; hosts:Server[]}) {
  const tx = useFleetText()
  const t = useT()
  const online = hosts.map(h=>fleet.items.get(h.id)).filter(item=>!!item)
  if (!online.length && fleet.filter==='all') return null
  const count = online.filter(item=>item.sample).length
  const high = online.filter(item=>item.state==='high').length
  const unread = online.filter(item=>item.state==='failed' || item.state==='stale').length
  return <section className="fleet-bar" aria-label={tx('title')}>
    <div className="fleet-options">
      <button className="fleet-all" aria-pressed={fleet.filter==='all'} onClick={()=>fleet.setFilter('all')}>
        <Activity size={15}/>{tx('title')} <b>{count}/{online.length}</b>
      </button>
      <button data-filter="high" aria-pressed={fleet.filter==='high'} onClick={()=>fleet.setFilter(fleet.filter==='high'?'all':'high')}>
        {tx('high')} <b>{high}</b>
      </button>
      <button data-filter="unread" aria-pressed={fleet.filter==='unread'} onClick={()=>fleet.setFilter(fleet.filter==='unread'?'all':'unread')}>
        {tx('unread')} <b>{unread}</b>
      </button>
      <span className="fleet-sorting">
        <select aria-label={tx('title')} value={fleet.sort} onChange={e=>fleet.setSort(e.target.value as FleetSort)}>
        {fleetSorts.map(key=><option key={key} value={key}>{tx(key)}</option>)}
      </select>
      <button className="fleet-reload" aria-label={t('common.refresh')} disabled={fleet.busy || !online.length} onClick={fleet.refresh}>
        <RefreshCw size={15} className={fleet.busy?'animate-spin':''}/>
      </button>
      </span>
    </div>
    <small>{tx('scope')} {tx('high')} ≥ {fleetThresholds.cpu}% CPU · {fleetThresholds.memory}% {t('metrics.memory')} · {fleetThresholds.disk}% {tx('drive')}</small>
  </section>
}

export function FleetMeters({reading,server,onOpen}:{reading: Reading; server:Server; onOpen:()=>void}) {
  const tx = useFleetText()
  const t = useT()
  const fmt = useFmt()
  const {sample,state} = reading
  const pct = (value:number|null) => value==null?'—':Math.floor(value)+'%'
  const names = {cpu:'CPU', memory:t('metrics.memory'), disk:tx('drive')}
  const details = sample ? [fmt.time(reading.at/1000),sample.cores ? sample.cores+' CPU' : '',
    sample.total ? (sample.total/2**30).toFixed(1)+' GiB' : '', sample.mount].filter(Boolean).join(' · ') : ''
  const label = sample ? [t('tools.metrics'), server.name, 'CPU '+pct(sample.cpu), t('metrics.memory')+' '+pct(sample.memory),
    tx('drive')+' '+pct(sample.disk), tx('minute')+' '+(sample.load?.toFixed(2) ?? '—')].join(' · ') : t('tools.metrics')+' · '+server.name
  return <button className="fleet-meters" data-reading={state} title={[t('tools.metrics'), details].join(' ')}
    onClick={onOpen} aria-label={label}>
    {sample ? <>
      {(['cpu','memory','disk'] as const).map(key => <span key={key} data-meter={key}
        data-high={(sample[key]??-1)>=fleetThresholds[key]}>
        <span>{names[key]}</span> <b>{pct(sample[key])}</b>
        <i><i style={{width:(sample[key]??0)+'%'}}/></i>
      </span>)}
      <span data-meter="load">{tx('minute')} <b>{sample.load?.toFixed(2) ?? '—'}</b></span>
    </> : <span>{state==='pending' ? t('metrics.collecting') : state==='stale' ? tx('stale') : t('metrics.readFailed')}</span>}
    <ChevronRight size={15}/>
  </button>
}
