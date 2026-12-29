import { useFleetText } from './hostText'
import { ChevronRight } from 'lucide-react'
import { fleetThresholds, type Reading } from '../lib/fleet'
import type { Server } from '../lib/types'
import { useFmt, useT } from '../store/useI18n'
import './fleet.css'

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
