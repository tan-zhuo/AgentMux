import { BrandIcon } from './BrandIcon'
import { useTools } from './useTools'
import { loadHostCloud, type HostCloudSnapshot } from '../lib/hostCloud'
import { useAccountText } from './rooms/accountText'
import { useIntegrationText } from './rooms/integrationText'
import { useState, useEffect, useMemo, useRef } from 'react'
import {
  AppWindow, BookOpen, Boxes, BriefcaseBusiness, ChevronRight, CircleUserRound, Command,
  FileText, FolderClosed, FolderKanban, Hash, History, ListChecks, MessageSquare, Plug,
  Search, Server, ShieldCheck, Terminal, Workflow, X,
} from 'lucide-react'
import { rooms, callWithSignal } from '../lib/api'
import { accountPlatforms } from '../lib/accountSearch'
import { buildIndex, findIndexed, normalize, type Hit, type SearchKind } from '../lib/globalIndex'
import { modalKey } from '../lib/modal'
import type { Directory } from '../lib/hostInventory'
import type { RoomDirectory } from '../lib/rooms'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import { useHostText } from './hostText'
import { useSearchText } from './searchText'
import { locate } from './useSearchNavigation'
import './globalSearch.css'

const sections:Record<string,SearchKind[]>={
  all:[], message:['message'],team:['employee','room'],task:['task','workflow'],
  project:['project','workspace'],resources:['host','group','cloud','terminal','tool'],
  docs:['knowledge','file','skill','memory'], account:['account'],
}
const icons = {
  tool:Boxes,cloud:Server,message:MessageSquare,employee:CircleUserRound,room:Hash,task:ListChecks,workflow:Workflow,
  project:FolderKanban,workspace:BriefcaseBusiness,group:FolderClosed,host:Server,terminal:Terminal,
  knowledge:BookOpen,file:FileText,skill:Boxes,memory:History,account:Plug,page:AppWindow,
}

type Records = {hits:Hit[]; next:string}
const empty:Records={hits:[],next:''}

function useDirectories(retry:number){
  const [directory,setDirectory]=useState<RoomDirectory>()
  const [cloud,setCloud]=useState<HostCloudSnapshot>()
  const [groups,setGroups]=useState<Directory>()
  const [error,setError]=useState(false)
  useEffect(()=>{
    const owner=new AbortController()
    const failed=()=>{if(!owner.signal.aborted)setError(true)}
    setError(false)
    loadHostCloud(owner.signal).then(v=>{if(!owner.signal.aborted)setCloud(v)}).catch(failed)
    rooms.directory(owner.signal).then(v=>{if(!owner.signal.aborted)setDirectory(v)}).catch(failed)
    callWithSignal<Directory>(owner.signal,'ServerService','HostGroups')
      .then(v=>{if(!owner.signal.aborted)setGroups(v)}).catch(failed)
    return ()=>owner.abort()
  },[retry])
  return {directory,groups,cloud,error}
}

function useHistorySearch(query:string,retry:number){
  const [cursor,page]=useState('')
  const [records,set]=useState({query:'',...empty})
  const [busy,loading]=useState(false)
  const [failed,error]=useState(false)
  useEffect(()=>{
    page('')
    set({query,...empty})
    error(false)
  },[query])
  useEffect(()=>{
    if(!query || query!==records.query) {loading(false);return}
    const controller=new AbortController()
    const {signal}=controller
    error(false)
    loading(true)
    const timer=window.setTimeout(()=>{
      callWithSignal<Records>(signal,'OrchService','GlobalSearch',query,cursor).then(data=>{
        if(!signal.aborted) set(prev=>({query,next:data.next,hits:[...(cursor?prev.hits:[]),...data.hits]}))
      }).catch(()=>{if(!signal.aborted)error(true)}).finally(()=>{if(!signal.aborted)loading(false)})
    },cursor?0:200)
    return ()=>{controller.abort();clearTimeout(timer)}
  },[query,cursor,retry,records.query])
  const current=records.query===query?records:empty
  return {...current, busy, failed, more:()=>page(current.next)}
}

function Highlight({text,query}:{text:string;query:string}){
  if(!query)return text
  const i=text.toLowerCase().indexOf(query.toLowerCase())
  return i<0?text:<>{text.slice(0,i)}<mark>{text.slice(i,i+query.length)}</mark>{text.slice(i+query.length)}</>
}

export function GlobalSearch({commands}:{commands:()=>void}){
  const tx=useSearchText(), host=useHostText(), t=useT()
  const snapshot=useAppStore(s=>s.snapshot)
  const tabs=useAppStore(s=>s.tabs)
  const close=()=>useAppStore.getState().setPaletteOpen(false)
  const [text,change]=useState('')
  const [composing,ime]=useState(false)
  const [section,choose]=useState('all')
  const [cursor,move]=useState(0)
  const [limits,expand]=useState<Partial<Record<SearchKind,number>>>({})
  const [attempt,retry]=useState(0)
  const input=useRef<HTMLInputElement>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const {directory,groups,cloud,error}=useDirectories(attempt)
  const query=text.trim()
  const historical=['all','docs','message','task'].includes(section)
  const records=useHistorySearch(historical&&!composing?query:'',attempt)
  const local=useMemo(()=>buildIndex(snapshot,tabs,directory,groups,cloud),[snapshot,tabs,directory,groups,cloud])
  const accounts=useAccountText(), integration=useIntegrationText()
  const tools=useTools().flatMap(group=>group.entries.map(({id,label})=>({
    kind:'tool' as const,id,title:label,detail:group.title,terms:normalize([label,group.title,id].join(' ')),
  })))
  const pages=[
    ['project',tx('project'),'projects 项目 统计 overview dashboard'],
    ['wall',host('wall'),'监控 CPU 内存 metrics monitoring'],
    ['cloud',host('cloud'),'云端 cloud'],
    ['accounts',tx('account'),'账号 授权 插件 MCP authorization'],
    ['list',host('list'),'主机 hosts SSH'],
    ['team',t('team.title'),'工作流 协作 workflow'],
    ['settings',t('nav.settings'),'主题 配置 settings'],
  ]
  const links=pages.map(([id,title,keywords])=>({id,title,kind:'page' as const,detail:'',terms:normalize(title+' '+keywords)}))
  const platforms=accountPlatforms.map(p=>{
    const key=p.category
    const detail=key==='chat'||key==='git'||key==='extras'?accounts(key):integration(key)
    return {kind:'account' as const,id:p.id,title:p.name,detail,terms:normalize(p.name+' '+p.name.replaceAll(' ','')+' '+detail+' '+p.keywords)}
  })
  const general=t('room.all')
  const index=[...local,{id:'all',title:general,detail:'',kind:'room' as const,terms:normalize(general)},...platforms,...links,...tools]
  const roomNames=new Map(directory?.groups.map(g=>[g.id,g.name]))
  const matches=records.hits.map(hit=>{
    if(!hit.roomId)return hit
    const name=hit.roomId==='all'?general:roomNames.get(hit.roomId)
    return {...hit,detail:[name,hit.detail].filter(Boolean).join(' · ')}
  })
  const results:Hit[]=query?[...findIndexed(index,query),...matches]:index
  const buckets=new Map<SearchKind,Hit[]>()
  for(const hit of results){
    if(section!=='all'&&!sections[section].includes(hit.kind)) continue
    const list=buckets.get(hit.kind)??[]
    list.push(hit)
    buckets.set(hit.kind,list)
  }
  const kinds:SearchKind[]=!query&&section==='all'?['page','project','room','employee','host']:[...buckets.keys()]
  const visible:Hit[]=[]
  const blocks=kinds.flatMap(kind=>{
    const list=buckets.get(kind)
    if(!list) return []
    const start=visible.length
    const chunk=list.slice(0,limits[kind]??(section==='all'?4:12))
    visible.push(...chunk)
    return [{kind,chunk,start,total:list.length}]
  })
  const at=Math.min(cursor,visible.length-1)
  useEffect(()=>{
    scroll.current?.querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'})
  },[at])
  function reset(){
    move(0)
    expand({})
    scroll.current?.scrollTo(0,0)
    input.current?.focus()
  }
  function open(hit:Hit){
    close()
    const copy={...hit} as Hit & {terms?:string}
    delete copy.terms
    locate(copy)
  }
  const failed=error||records.failed
  return <div className="gs-mask" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
    <section className="gs-panel animate-sheet-in" role="dialog" aria-modal="true" aria-label={tx('search')} onKeyDown={e=>modalKey(e,close)}>
      <div className="gs-search">
        <Search size={21}/>
        <input ref={input} autoFocus placeholder={tx('placeholder')} aria-label={tx('search')} maxLength={128} autoComplete="off" spellCheck={false}
          value={text} onChange={e=>{change(e.target.value);reset()}}
          onCompositionStart={()=>ime(true)} onCompositionEnd={()=>ime(false)}
          onKeyDown={e=>{
            if(composing||e.nativeEvent.isComposing||!visible.length)return
            if(e.key==='Enter'){e.preventDefault();open(visible[at])}
            if(e.key==='ArrowDown'||e.key==='ArrowUp'){
              e.preventDefault()
              move((at+(e.key==='ArrowUp'?-1:1)+visible.length)%visible.length)
            }
          }}/>
        {text&&<button className="gs-btn" aria-label={t('tree.clear')} onClick={()=>{change('');reset()}}><X size={16}/></button>}
        <button className="gs-close" onClick={close}>{t('common.cancel')}</button>
      </div>
      <nav className="gs-categories">
        {Object.keys(sections).map(key=><button key={key} aria-pressed={key===section}
          onClick={()=>{choose(key);reset()}}>{tx(key as Parameters<typeof tx>[0])}</button>)}
        <button data-commands onClick={commands}><Command size={14}/>{tx('actions')}</button>
      </nav>
      <div className="gs-body" ref={scroll}>
        {blocks.map(({kind,chunk,start,total})=>{
          const Icon=icons[kind]
          return <section key={kind}>
            <div className="gs-kind"><h3>{tx(kind)}</h3>
              {total>chunk.length&&<button onClick={()=>expand({...limits,[kind]:chunk.length+30})}>{tx('expand')} · {total}<ChevronRight size={13}/></button>}
            </div>
            {chunk.map((hit,i)=><button className="gs-result" key={start+i} data-kind={kind} aria-current={at===start+i?'true':undefined}
              onMouseMove={()=>move(start+i)} onClick={()=>open(hit)}>
              <span className="gs-icon">{kind==='account'?<BrandIcon brand={hit.id==='github-mcp'?'github':hit.id} size={21}/>:<Icon size={18}/>}</span>
              <span className="gs-label"><b><Highlight text={hit.title} query={query}/></b>{hit.detail&&<small><Highlight text={hit.detail} query={query}/></small>}</span>
              <ChevronRight className="gs-arrow" size={16}/>
            </button>)}
          </section>
        })}
        <div className="gs-info" role="status">
          {failed&&<button onClick={()=>retry(attempt+1)}>{tx('missing')} · {t('common.retry')}</button>}
          {records.busy?tx('working'):records.next&&!records.failed?<button onClick={records.more}>{tx('more')}</button>:
            !visible.length&&!failed?(query?t('palette.noMatches'):tx('placeholder')):null}
        </div>
      </div>
      <footer className="gs-footer"><ShieldCheck size={14}/>{tx('private')}<span>↑ ↓　{t('palette.hint.navigate')}　 ↵　{t('palette.hint.open')}</span></footer>
    </section>
  </div>
}
