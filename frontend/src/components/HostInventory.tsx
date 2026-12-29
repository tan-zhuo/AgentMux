import { Activity, AlertCircle, ChartNoAxesCombined, Cloud, Gauge, List, Maximize2, Minimize2, Monitor, Plug, RefreshCw, Search, Server, Unplug, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { fleetSorts, fleetThresholds, type FleetSort } from '../lib/fleet'
import type { Server as Host } from '../lib/types'
import { useT } from '../store/useI18n'
import { HostCloud } from './HostCloud'
import { HostGroups } from './HostGroups'
import { HostMonitor } from './HostMonitor'
import { HostPager } from './HostPager'
import { useHostText, useFleetText } from './hostText'
import type { Inventory } from './useHostInventory'
import './hostInventory.css'

export type CloudLinks = { onAccounts:()=>void; onGroup:(id:string)=>void }

function Signals({model:m}:{model:Inventory}){
  const tx = useHostText(), t = useT()
  const {status} = m.summary
  const cards = [
    ['all',Server,tx('total')],['online',Plug,t('hosts.connected')],['offline',Unplug,t('hosts.disconnected')],
    ['high',Gauge,tx('high')],['unread',AlertCircle,tx('unread')],['desktop',Monitor,t('server.kind.desktop')],
  ] as const
  return <div className="fi-signals">
    {cards.map(([id,Icon,name])=><button key={id} data-filter={id} className={id==='all'?'fleet-all':''}
      aria-pressed={m.view==='list' && m.filter===id} onClick={()=>m.drill(id===m.filter?'all':id)}>
      <span><Icon size={16}/>{name}</span><strong>{status[id].length}</strong>
    </button>)}
  </div>
}

function Controls({model:m}:{model:Inventory}){
  const t = useT(), tx = useHostText(), ft = useFleetText()
  const {status,fresh} = m.summary
  return <div className="fi-scope">
    <label className="d-host-search">
      <Search size={16}/>
      <input value={m.query} type="search" placeholder={tx('search')} autoCapitalize="off" autoComplete="off" spellCheck={false}
        enterKeyHint="search" aria-label={t('phone.findHost')} onChange={e=>m.change({query:e.target.value})}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)e.currentTarget.blur()}}/>
    </label>
    <HostGroups model={m}/>
    <div className="fi-read">
      {m.view==='list' && <button className="fi-pending" title={tx('fresh')+' · '+fresh+'/'+status.online.length}
        aria-pressed={m.filter==='pending'} onClick={()=>m.drill(m.filter==='pending'?'all':'pending')}>
        <Activity size={15}/>{tx('pending')} {status.pending.length}
      </button>}
      {m.view==='list' && <select className="fi-sort" aria-label={ft('title')} value={m.fleet.sort}
        onChange={e=>{m.fleet.setSort(e.target.value as FleetSort);m.change({page:0})}}>
        {fleetSorts.map(key=><option value={key} key={key}>{ft(key)}</option>)}
      </select>}
      <button className="fleet-reload" title={t('common.refresh')} aria-label={t('common.refresh')}
        disabled={m.fleet.busy||!status.online.length||m.filter==='offline'||m.filter==='desktop'} onClick={m.fleet.refresh}>
        <RefreshCw size={16} className={m.fleet.busy?'animate-spin':''}/>
      </button>
    </div>
  </div>
}

type Row = (host:Host,checkbox:ReactNode,group:string)=>ReactNode
export function HostInventory({model:m,render,inspect,onGroup,onAccounts,empty}:CloudLinks & {
  model:Inventory;render:Row;inspect:(id:string)=>void;empty?:ReactNode
}) {
  const t = useT(), tx = useHostText()
  const top=useRef<HTMLDivElement>(null)
  const scoped = !!(m.query||m.group||m.filter!=='all')
  const cards = [['list',List],['wall',ChartNoAxesCombined],['cloud',Cloud]] as const
  const screen = m.screen && m.active
  useLayoutEffect(()=>{
    if(m.active && !m.phone) top.current?.scrollTo(0,0)
  },[m.paging.page,m.view,m.group,m.query,m.filter,m.phone,m.active])
  useEffect(()=>{
    if(!m.active) return
    const back=(e:Event)=>{
      if(e.defaultPrevented || document.querySelector('dialog[open],[aria-modal=true],[role=menu]')) return
      if(m.batch) m.cancel()
      else if(screen) m.expand(false)
      else if(m.view!=='list') m.navigate('list')
      else if(m.picked) m.pick('')
      else if(scoped) m.reset()
      else return
      e.preventDefault()
    }
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.isComposing)back(e)}
    window.addEventListener('keydown',key)
    window.addEventListener('phone:back',back)
    return ()=>{window.removeEventListener('keydown',key);window.removeEventListener('phone:back',back)}
  },[m,scoped,screen])

  function row(s:Host){
    const group = m.index.names.get(m.index.groups.get(s.id)??'')??''
    const checkbox = m.batch && <input type="checkbox" className="fi-select" aria-label={s.name}
      disabled={m.expired} checked={m.batch.ids.has(s.id)} onChange={e=>m.mark([s.id],e.target.checked)}/>
    return render(s,checkbox,group)
  }
  function turn(page:number){
    m.change({page})
    if(m.phone)top.current?.scrollIntoView({block:'start'})
  }
  const panel = <div className="fi-area" data-screen={screen||undefined} data-view={m.view}>
    <div className="fi-scroll" ref={top}>
      <div className="fi-body">
        <div className="fi-tabs">
          {cards.map(([view,Icon])=><button key={view} className={'fi-'+view} aria-pressed={m.view===view}
            onClick={()=>{if(m.view!==view)m.navigate(view)}}><Icon size={17}/>{tx(view)}
            {view==='cloud' && m.view!=='cloud' && m.cloudCount!=null && <small title={tx('cloudLinks')}>{m.cloudCount}</small>}
          </button>)}
          {m.view==='wall' && <button className="fi-expand" title={tx(screen?'shrink':'expand')}
            aria-label={tx(screen?'shrink':'expand')} onClick={()=>m.expand(!screen)}>{screen?<Minimize2 size={16}/>:<Maximize2 size={16}/>}</button>}
        </div>
        {m.view==='cloud' ? <HostCloud active={m.active} onGroup={onGroup} onAccounts={onAccounts}/> : <>
          <div className="fi-options">
            <Signals model={m}/>
            <Controls model={m}/>
          </div>
          {m.view==='wall' && <HostMonitor model={m} inspect={inspect}/>}
          {m.view==='list' && <>
            <div className="fi-line">
              <span title={tx('info')}>{tx('high')} ≥ {fleetThresholds.cpu}% CPU · {fleetThresholds.memory}% {t('metrics.memory')} · {fleetThresholds.disk}% {tx('disk')}</span>
              {scoped && <button onClick={m.reset}>{(m.filter==='stale'||m.filter==='failed'||m.filter==='fresh') && tx(m.filter)+' · '}{t('overview.clear')}<X size={14}/></button>}
            </div>
            {m.rows.length ? <>
              <HostPager paging={m.paging} total={m.rows.length} change={turn}/>
              <ul className={m.phone?'ph-list fi-results':'fi-results'}>{m.paging.items.map(row)}</ul>
              <HostPager paging={m.paging} total={m.rows.length} change={turn}/>
            </> : !m.servers.length && empty || <div className="fi-blank"><Server size={27}/>
              {t(scoped?'hosts.noResults':'hosts.empty')}
              {scoped && <button className="am-button" onClick={m.reset}>{t('overview.clear')}</button>}
            </div>}
            <p className="fi-note">{tx('info')}</p>
          </>}
        </>}
      </div>
    </div>
  </div>
  return screen ? createPortal(panel,document.body) : panel
}
