import { ChevronRight, Cpu, HardDrive, MemoryStick } from 'lucide-react'
import { useState } from 'react'
import { fleetThresholds } from '../lib/fleet'
import { inventoryPage, meters, ungrouped } from '../lib/hostInventory'
import { useT } from '../store/useI18n'
import { useHostText } from './hostText'
import type { Inventory } from './useHostInventory'
import { HostPager } from './HostPager'

function GroupOverview({model:m}:{model:Inventory}){
  const tx = useHostText(), t = useT()
  const [number,set] = useState(0)
  const groups = new Map<string,{id:string;name:string;count:number;online:number;fresh:number;high:number}>()
  for(const s of m.matches){
    const id = m.index.groups.get(s.id)??ungrouped
    let g = groups.get(id)
    if(!g) {
      g = {id,name:m.index.names.get(id)??tx('none'),count:0,online:0,fresh:0,high:0}
      groups.set(id,g)
    }
    g.count++
    const reading = m.fleet.items.get(s.id)
    if(reading) g.online++
    if(reading?.sample) g.fresh++
    if(reading?.state==='high') g.high++
  }
  const ranked = [...groups.values()].sort((a,b)=> b.high-a.high || b.count-a.count)
  const page = inventoryPage(ranked,number,8)
  return <section className="fi-card fi-groups">
    <h3>{tx('groupCompare')} <small>{ranked.length}</small></h3>
    <div className="fi-group-row"><span>{tx('group')}</span><span>{tx('total')}</span><span>{t('hosts.connected')}</span><span>{tx('fresh')}</span><span>{tx('high')}</span></div>
    {page.items.map(g=><button className="fi-group-row" key={g.id} onClick={()=>m.drill('all',g.id)}>
      <span title={g.name}>{g.name}</span><span>{g.count}</span><span>{g.online}</span><span>{g.fresh}</span>
      <span data-high={!!g.high}>{g.high}</span><ChevronRight size={14}/>
    </button>)}
    <HostPager paging={page} total={ranked.length} change={set}/>
  </section>
}

export function HostMonitor({model:m,inspect}:{model:Inventory;inspect:(id:string)=>void}){
  const t = useT(), tx = useHostText()
  const {fresh,stale,failed,status,usage,cpu,ram} = m.summary
  const icons = {cpu:Cpu,memory:MemoryStick,disk:HardDrive}
  const title = {cpu:'CPU',memory:t('metrics.memory'),disk:tx('disk')}
  const coverage = status.online.length ? Math.round(100*fresh/status.online.length) : null
  return <div className="fi-monitor">
    <div className="fi-summary">
      <section className="fi-card fi-capacity">
        <h3>{tx('health')}</h3>
        <div className="fi-ring-box">
          <div className="fi-ring" style={{background:'conic-gradient(var(--fi-ok) '+(coverage??0)+'%,var(--am-field) 0)'}}>
            <b>{coverage===null?'—':coverage+'%'}</b>
          </div>
          <div>
            <button onClick={()=>m.drill('fresh')}>{tx('fresh')}<b>{fresh} / {status.online.length}</b></button>
            <button onClick={()=>m.drill('pending')}>{tx('pending')}<b>{status.pending.length}</b></button>
            <button onClick={()=>m.drill('failed')}>{tx('failed')}<b>{failed}</b></button>
            <button onClick={()=>m.drill('stale')}>{tx('stale')}<b>{stale}</b></button>
          </div>
        </div>
        <footer>{tx('capacity')}<strong>{cpu || '—'} CPU · {ram ? (ram/2**30).toFixed(1) : '—'} GiB</strong></footer>
      </section>
      {meters.map(key=>{
        const stat=usage[key], Icon=icons[key]
        const average=stat.count ? stat.sum/stat.count : 0
        return <section className="fi-card fi-ranking" key={key} data-resource={key}>
          <h3><Icon size={17}/>{title[key]}<small>{tx('samples')} {stat.count}</small></h3>
          <div className="fi-average"><b>{stat.count?average.toFixed(1)+'%':'—'}</b>{tx('average')}</div>
          <div className="fi-track"><i style={{width:average+'%'}}/></div>
          <header>{tx('rank')} <span>TOP 5</span></header>
          {!stat.count && <p>{tx('waiting')}</p>}
          {stat.top.map(({server,value,sample})=><button key={server.id} title={server.name+(key==='disk'?' · '+sample.mount:'')}
            onClick={()=>inspect(server.id)} data-high={value>=fleetThresholds[key]}>
            <span>{server.name}</span><div className="fi-track"><i style={{width:value+'%'}}/></div><b>{Math.floor(value)}%</b>
          </button>)}
        </section>
      })}
    </div>
    <p className="fi-note">{tx('info')} {tx('basis')}</p>
    {!!m.matches.length && m.directory && !m.failure && <GroupOverview model={m}/>}
  </div>
}
