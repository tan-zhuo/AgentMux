import { useContext, useEffect, useRef, useState } from 'react'
import { BrandIcon } from '../BrandIcon'
import { useLaunchText } from './launchText'
import { ChevronRight, CircleCheck, CirclePause, FolderGit2, LoaderCircle, ShieldCheck } from 'lucide-react'
import { callWithSignal, on } from '../../lib/api'
import { roomRead, roomRefresh } from '../../lib/roomRefresh'
import type { SetupState, AutoSetup } from '../../lib/launch'
import { useI18n } from '../../store/useI18n'
import { setupStatus, setupStep } from './setupText'
import './projectCard.css'

import { EnterProject, OpenSetup } from './reviewLaunch'
const copy={
  plan:['AI 自动立项','AI 自動立項','AI プロジェクト作成','AI project setup'],
  enter:['进入项目群','進入專案群組','グループを開く','Open project chat'],
  loading:['读取项目进度…','讀取專案進度…','プロジェクトを確認中…','Loading project…'],
  missing:['未能读取项目，点击重试','無法讀取專案，按一下重試','読み込めません。再試行','Project unavailable. Retry'],
  arm:['可立项','可立項','作成可能','Setup available'],
  start:['发送将创建资源，可能计费','傳送將建立資源，可能計費','送信でリソースを作成・課金の可能性あり','Send to create resources · charges may apply'],
  skip:['仅讨论','僅討論','会話のみ','Chat only'],
  include:['同时立项','同時立項','作成も実行','Include setup'],
  guard:['生产发布需另行确认','正式發布需另行確認','本番公開には確認が必要です','Production requires separate approval'],
  approval:['待你确认','待你確認','承認待ち','Awaiting approval'],
  resources:['项目资源','專案資源','プロジェクトリソース','Project resources'],
  view:['查看详情','檢視詳情','詳細を見る','View details'],
  issue:['核对并继续','核對並繼續','確認して再開','Review and resume'],
}
function useCopy() {
  const lang=useI18n(s=>s.lang)
  return (key:keyof typeof copy)=>copy[key][{zh:0,'zh-Hant':1,ja:2,en:3}[lang]]
}

export function ProjectNotice({state,matches,willStart,toggle}:{state:SetupState|AutoSetup;matches:boolean;willStart:boolean;toggle:()=>void}) {
  const open=useContext(OpenSetup)
  const t=useCopy()
  return <div className="pc-notice" data-create={willStart}>
    <BrandIcon brand={'spec' in state?state.spec.provider:state.provider} size={15} fallback={FolderGit2}/>
    <button type="button" onClick={()=>open?.()}>
      <span>{willStart?t('start'):matches?t('skip'):'spec' in state?t('arm'):t('plan')}</span>
      <strong>{'spec' in state?state.spec.repository:state.owner}</strong>
    </button>
    {matches && <button type="button" className="pc-switch" onClick={toggle}>{willStart?t('skip'):t('include')}</button>}
  </div>
}

// Read only visible cards. The original group receives progress, not a
// duplicate deployment binding or a copy of the other group's chat history.
export function LinkedProject({room,child,id}:{room:string;child:string;id:string}) {
  const node=useRef<HTMLDivElement>(null)
  const [show,setShow]=useState(false)
  const [data,setData]=useState<SetupState>()
  const [failure,fail]=useState(false)
  const [attempt,retry]=useState(0)
  const t=useCopy()
  useEffect(()=>{
    const observer=new IntersectionObserver(([entry])=>setShow(entry.isIntersecting),{rootMargin:'300px'})
    if(node.current)observer.observe(node.current)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    if(!show)return
    const controller=new AbortController()
    const read=roomRefresh(async()=>{
      try{
        const state=await roomRead(signal=>callWithSignal<SetupState>(signal,'CloudService','AutoReceipt',room,child,id),controller.signal)
        if(!controller.signal.aborted && state.id===id && state.roomId===child){
          setData(state)
          fail(false)
        }
      }catch{if(!controller.signal.aborted)fail(true)}
    },180)
    read.start()
    const off=on<string>('rooms:changed',key=>{if(!key||key===child)read.request()})
    window.addEventListener('agentmux:stream-resumed',read.request)
    window.addEventListener('focus',read.request)
    return ()=>{controller.abort();read.stop();off();window.removeEventListener('focus',read.request);window.removeEventListener('agentmux:stream-resumed',read.request)}
  },[show,room,child,id,attempt])
  return <div ref={node} className="pc-related">
    {failure ? <button className="rw-link" onClick={()=>retry(x=>x+1)}>{t('missing')}</button> :
      data && data.id===id ? <ProjectCard state={data} child={child}/> : <small>{t('loading')}</small>}
  </div>
}

export function ProjectCard({state,child}:{state:SetupState;child?:string}) {
  const open=useContext(OpenSetup)
  const t=useCopy()
  const tx=useLaunchText()
  const enter=useContext(EnterProject)
  const link=child ? {id:child,name:state.title||state.spec.repository} : undefined
  const {status,done,steps,spec}=state
  const ready=status==='ready'
  const running=status==='running'
  const Icon=ready ? CircleCheck : running ? LoaderCircle : CirclePause
  return <div className="pc-card" data-status={status}>
    <header>
      <FolderGit2 size={18}/><strong>{state.title||spec.repository}</strong>
      <span><Icon size={15}/>{setupStatus(status)}</span>
    </header>
    {state.reason && <div className="pc-reason">{state.reason}</div>}
    {state.title && <div className="pc-repo"><code>{spec.repository}</code>{spec.domain && <span>{spec.domain}</span>}</div>}
    <ul className="pc-services">
      <li><BrandIcon brand={spec.provider} size={15}/>{spec.provider==='github'?'GitHub':'GitLab'}</li>
      {spec.team&&<li><BrandIcon brand="vercel" size={15}/>Vercel</li>}
      {spec.org&&<li><BrandIcon brand="neon" size={15}/>Neon</li>}
      {spec.domain&&<li><BrandIcon brand="cloudflare" size={16}/>Cloudflare</li>}
    </ul>
    <div className="pc-track" role="progressbar" aria-label={spec.repository} aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
      <i style={{width:100*done/steps.length+'%'}}/>
    </div>
    <div className="pc-position" role="status">
      <span>{ready ? t('resources') : setupStep(steps[done])}</span>
      <span>{done} / {steps.length}</span>
    </div>
    {state.error && <p>{state.error}</p>}
    {ready && (state.test || state.production) && <div className="pc-environments">
      {(['test','production'] as const).map(stage=>{
        const value = state[stage]
        return value && <button key={stage} data-stage={stage} data-health={value.status} onClick={()=>open?.(stage,link)}>
          <span>{tx(stage)}</span>
          <code title={value.sha}>{value.sha?.slice(0,8)}</code>
          <ReleaseLabel value={value}/>
          <ChevronRight size={14}/>
        </button>
      })}
    </div>}
    <footer>
      <span>{spec.team && <><ShieldCheck size={14}/>{t('guard')}</>}</span>
      {child && <button type="button" className="pc-enter" onClick={()=>enter?.(child)}>{t('enter')}</button>}
      <button type="button" onClick={()=>open?.(undefined,link)}>{t(ready||running?'view':'issue')}<ChevronRight size={14}/></button>
    </footer>
  </div>
}

function ReleaseLabel({value}:{value:import('../../lib/launch').SetupRelease}) {
  const tx=useLaunchText(), t=useCopy()
  const {status,checkedAt}=value
  const [expired,expire]=useState(false)
  useEffect(()=>{
    expire(false)
    if (status!=='approval'||!checkedAt) return
    const timer=window.setTimeout(()=>expire(true),Math.max(0,checkedAt+600000-Date.now()))
    return ()=>window.clearTimeout(timer)
  },[checkedAt,status])
  return <strong>{status==='approval' ? expired ? tx('unverified') : t('approval') : tx(status)}</strong>
}
