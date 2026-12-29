import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Blocks, BookOpen, Check, CheckCircle2, ChevronDown, CircleAlert, ClipboardList, FlaskConical, GitBranch, LoaderCircle, RefreshCw, Rocket, UserRoundCheck, Users, X } from 'lucide-react'
import { errText } from '../../lib/api'
import { delivery, type Delivery, type DeliveryRepo } from '../../lib/delivery'
import { launch, type LaunchState, type OnboardingBrief } from '../../lib/launch'
import { confirmAction } from '../../store/useConfirm'
import { useT } from '../../store/useI18n'
import { RepoSettings } from './Delivery'
import { LaunchEnvironment } from './LaunchEnvironment'
import { Avatar, Sheet } from './RoomParts'
import { useLaunchText } from './launchText'
import { useAccountText } from './accountText'
import { Setup } from './Setup'
import { setupStatus } from './setupText'
import './launch.css'

const sections = [
  ['brief', ClipboardList], ['setup', Blocks], ['repo', GitBranch], ['test', FlaskConical], ['production', Rocket], ['people', UserRoundCheck],
] as const
type Section = typeof sections[number][0]
type Notice = { error?: boolean; text: string }
export interface LaunchPanel {
  room: string
  state: LaunchState
  dirty: (value: boolean) => void
  go: (section: Section) => void
  run: (operation: () => Promise<LaunchState | void>, options?: {secret?: string | string[]; success?: string; deploy?: boolean}) => Promise<void>
}

function sectionMeta(section: Section, s: LaunchState, tx: ReturnType<typeof useLaunchText>, access: ReturnType<typeof useAccountText>) {
  if (section==='setup') {
    if (s.setup) return setupStatus(s.setup.status)
    if (!s.autoSetup) return tx('fromChat')
    if (s.autoSetup.unavailable) return access('missing')
    if (s.autoSetup.roomId || s.autoSetup.projectId) return access('limited')
    return tx('automaticLinked')+' · '+s.autoSetup.owner
  }
  if (section==='brief') return s.phase || s.goal || tx('optional')
  if (section==='repo') return s.repo?.repository || 'GitHub / GitLab'
  if (section==='people') return tx(s.share?'shareOn':'shareOff')
  const target=s.targets?.find(t=>t.stage===section)
  return target ? [{vercel:'Vercel',render:'Render',railway:'Railway'}[target.provider], target.info?.status?tx(target.info.status):tx('unverified')].join(' · ') : tx('optional')
}

export function Launch({room,name,close,reviewed,initialSection,connectAssistant}: {connectAssistant?:()=>void;initialSection?:'setup'|'test'|'production';reviewed?:Delivery;room:string;name:string;close:()=>void}) {
  const tx=useLaunchText(), t=useT(), access=useAccountText()
  const [state,update]=useState<LaunchState>()
  const [section,select]=useState<Section>(initialSection??(reviewed?'test':'brief'))
  const [busy,wait]=useState(true)
  const [changed,dirty]=useState(false)
  const [message,notice]=useState<Notice>()
  const [load,reload]=useState(0)
  const pending=useRef(false)
  const mounted=useRef(false)
  useEffect(()=>{
    let current=true
    mounted.current=true
    launch.options(room).then(s=>{if (current) update(s)})
      .catch(e=>{if (current) notice({error:true,text:errText(e)})})
      .finally(()=>{if(current) wait(false)})
    return ()=>{current=false;mounted.current=false}
  },[room, load])

  // Poll the active progress card only. Never replace unsaved work on another tab.
  useEffect(()=>{
    if(section!=='setup'||busy||changed||!state?.setup)return
    const {status,expires}=state.setup
    if(status!=='running' && status!=='armed')return
    let current=true
    let timer:ReturnType<typeof setTimeout>
    const delay=status==='running'?1500:Math.max(2000,Math.min(30_000,expires-Date.now()+1000))
    const poll=async()=>{
      try {
        const next=await launch.options(room)
        if(current&&!pending.current)update(next)
      } catch {
        if(current)timer=setTimeout(poll,5000)
      }
    }
    timer=setTimeout(poll,delay)
    return ()=>{current=false;clearTimeout(timer)}
  },[section,room,busy,changed,state])

  async function leave() {
    if (busy || pending.current) return false
    if (changed && !await confirmAction({title:tx('discard'),message:tx('discardNote'),confirmLabel:tx('discard'),tone:'warning'})) return false
    dirty(false)
    notice(undefined)
    return mounted.current
  }
  async function go(next: Section) {
    if(next!==section && await leave())select(next)
  }
  async function refresh() {
    if (!await leave()) return
    wait(true)
    update(undefined)
    reload(n=>n+1)
  }
  async function dismiss() { if(await leave())close() }
  const run:LaunchPanel['run']=async (operation,{secret,success,deploy}={})=>{
    if(!mounted.current || pending.current || busy)return
    pending.current=true
    wait(true)
    notice(undefined)
    try {
      const result=await operation()
      if(result) {
        update(result)
        dirty(false)
      }
      if(success)notice({text:success})
    } catch(e) {
      const secrets=Array.isArray(secret)?secret:[secret]
      const error=secrets.reduce<string>((text,s)=>s?text.replaceAll(s,'•••'):text,errText(e))
      let uncertain = deploy
      if(deploy) {
        // An ambiguous write can already have reached the provider. Re-read only.
        try {
          const latest = await launch.options(room)
          update(latest)
          uncertain = latest.targets.some(target=>target.stage===section && target.active)
        } catch { update(undefined) }
      }
      notice({error:true,text:uncertain ? tx('verify')+' '+error : error})
    } finally { pending.current=false;wait(false) }
  }
  const panel=state && {room,state,run,dirty,go}
  return <Sheet title={tx('title')} close={dismiss} busy={busy} wide>
    <header className="rw-sheet-title ls-title">
      <h2><BookOpen size={19}/>{tx('title')}</h2><span title={name}>{name}</span>
      <button className="rw-icon ls-refresh" title={tx('refresh')} aria-label={tx('refresh')} onClick={refresh} disabled={busy}>
        {busy?<LoaderCircle className="dl-spin"/>:<RefreshCw/>}
      </button>
      <button className="rw-icon" aria-label={t('common.close')} onClick={dismiss} disabled={busy}><X/></button>
    </header>
    <div className="ls-layout" aria-busy={busy} data-section={section}>
      <nav aria-label={tx('title')}>
        {sections.map(([id,Icon])=><button key={id} className="ls-tab" data-section={id} aria-pressed={section===id} disabled={busy}
          onClick={()=>void go(id)} aria-label={tx(id)}>
          <Icon size={18}/><span><b>{tx(id)}</b><em>{tx(id+'Short' as `${Section}Short`)}</em>
            {state && <small>{section===id && changed ? tx('unsaved') : sectionMeta(id,state,tx,access)}</small>}</span>
        </button>)}
      </nav>
      <div className="ls-main">
        {panel && <div className="rw-scroll ls-scroll" key={section}>
          <fieldset className="ls-form dl-form" key={section==='setup' ? state?.setup?.id||'new' : panel.state.revision} disabled={busy}>
            <h3>{tx(section)}</h3>
            {reviewed && (section==='test'||section==='production') && <small className="ls-share-note ls-review">
              {reviewed.repository} · {reviewed.head?.slice(0,12)} · {tx('reviewNote')}
              {(reviewed.repository!==state?.repo?.repository || reviewed.provider!==state.repo.provider || reviewed.base!==state.repo.base) && <strong className="ls-caution">{tx('differentRepo')}</strong>}
            </small>}
            {section==='brief' ? <Brief {...panel}/> :
              section==='setup' ? <Setup {...panel} leave={leave} connect={connectAssistant?()=>{close();connectAssistant()}:undefined}/> :
              section==='repo' ? <Repository {...panel} busy={busy}/> :
              section==='people' ? <Onboarding room={room}/> :
              <LaunchEnvironment {...panel} stage={section}/>}
          </fieldset>
        </div>}
        {(busy || message) && <div className="ls-message" role={message?.error?'alert':'status'}>
          {busy ? <><LoaderCircle size={16} className="dl-spin"/>{tx('saving')}</> :
            <>{message?.error?<CircleAlert size={16}/>:<CheckCircle2 size={16}/>}<span>{message?.text}</span>
              {message?.error && <button className="rw-link" onClick={refresh}>{tx('refresh')}</button>}</>}
        </div>}
      </div>
    </div>
  </Sheet>
}

function Brief({state,room,run,dirty,go}: LaunchPanel) {
  const tx=useLaunchText()
  const [form,set]=useState({goal:state.goal,phase:state.phase,share:state.share})
  const differs=(next:typeof form)=>next.goal!==state.goal || next.phase!==state.phase || next.share!==state.share
  function change(value:Partial<typeof form>) {
    const next={...form,...value}
    set(next)
    dirty(differs(next))
  }
  return <>
    <p>{tx('intro')}</p>
    <label><span>{tx('goal')}<small>{form.goal.length} / 480</small></span>
      <textarea className="ls-goal" value={form.goal} maxLength={480} rows={4} placeholder={tx('goalExample')} onChange={e=>change({goal:e.target.value})}/>
    </label>
    <label>{tx('phase')}
      <input className="ls-phase" value={form.phase} maxLength={120} placeholder={tx('phaseExample')} onChange={e=>change({phase:e.target.value})}/>
    </label>
    <div className="ls-share-box">
      <label><input type="checkbox" className="ls-share" checked={form.share} onChange={e=>change({share:e.target.checked})}/>
        {tx('share')}</label>
      <small>{tx('scope')} {form.share && tx('ongoing')}</small>
    </div>
    <div className="ls-actions">
      <button className="rw-link" onClick={()=>go('people')} disabled={differs(form)}>{tx('preview')}<ArrowRight size={15}/></button>
      <button className="rw-btn rw-primary ls-save-brief" disabled={!differs(form)}
        onClick={()=>void run(()=>launch.brief(room,state.revision,form.goal.trim(),form.phase.trim(),form.share),{success:tx('saved')})}>
        <Check/>{tx('save')}</button>
    </div>
  </>
}

function Repository({state,room,run,dirty,busy,go}: LaunchPanel & {busy:boolean}) {
  const tx=useLaunchText()
  const {repo,revision}=state
  const locked=state.targets?.some(t=>t.active)
  const [editing,edit]=useState(!repo)
  const [head,show]=useState('')
  async function save(next: DeliveryRepo, token: string) {
    if(repo && !await confirmAction({
      title:tx('replaceRepo'),message:tx('replaceNote'),tone:'warning',confirmLabel:tx('save'),
      points:[repo.provider+' · '+repo.repository+' · '+repo.base,'→ '+next.provider+' · '+next.repository+' · '+next.base],
    }))return
    await run(async ()=>{
      await delivery.saveRepo(room,revision,next,token)
      return launch.options(room)
    },{secret:token,success:tx('saved')})
  }
  async function forget() {
    if(!repo || !await confirmAction({
      title:tx('forgetRepo'),message:tx('replaceNote'),tone:'danger',confirmLabel:tx('unlink'),points:[repo.repository],
    }))return
    await run(async ()=>{
      await delivery.forget(room,revision)
      return launch.options(room)
    },{success:tx('saved')})
  }
  return <>
    <p>{tx('repoIntro')}</p>
    {state.setup && state.setup.status!=='ready' && <button className="rw-btn" onClick={()=>go('setup')}>
      <Blocks/>{tx('setup')} · {setupStatus(state.setup.status)}<ArrowRight/></button>}
    {state.share && <small className="ls-share-note">{tx('repoSharing')}</small>}
    <fieldset disabled={locked || (!!state.setup && state.setup.status!=='ready')} onChangeCapture={()=>dirty(true)}>
      <RepoSettings saved={repo} editing={editing} busy={busy} edit={v=>{edit(v);dirty(false)}}
        save={save} forget={forget}/>
    </fieldset>
    {locked && <p className="ls-caution">{tx('wait')}</p>}
    {repo && !editing && <>
      <div className="ls-actions">
        <small>{tx('readOnly')}</small>
        <button className="rw-btn ls-check-repo" onClick={()=>void run(async ()=>{
          show('')
          show(await launch.repository(room,revision))
        })}><GitBranch/>{tx('checkRepo')}</button>
      </div>
      {head && <div className="ls-verified"><CheckCircle2 size={16}/>{tx('verified')}<code>{head}</code></div>}
    </>}
  </>
}

function Onboarding({room}:{room:string}) {
  const tx=useLaunchText()
  const t=useT()
  const [people,list]=useState<OnboardingBrief[]>()
  const [query,filter]=useState('')
  const [limit,show]=useState(40)
  const [error,warn]=useState('')
  useEffect(()=>{
    let current=true
    launch.onboarding(room).then(p=>{if(current)list(p??[])}).catch(e=>{if(current)warn(errText(e))})
    return ()=>{current=false}
  },[room])
  if(error)return <p role="alert">{error}</p>
  if(!people)return <p role="status">{tx('saving')}</p>
  if(!people.length)return <div className="ls-empty"><Users size={30}/><p>{tx('empty')}</p></div>
  const first=people[0]
  const needle=query.trim().toLowerCase()
  const matches=needle ? people.filter(p=>[p.name,p.role,p.department,...(p.skills||[])].some(field=>field?.toLowerCase().includes(needle))) : people
  return <>
    <p>{tx('onboarding')}</p>
    <div className="ls-context"><strong>{first.room}</strong>
      <small>{first.project||tx('shareOff')}</small>
    </div>
    <div className="ls-progress" aria-label={tx('progress')}>
      {(['queued','running','review','blocked','accepted'] as const).map(key=>
        <span key={key} data-status={key}><b>{first.progress[key]}</b>{tx(key)}</span>)}
    </div>
    {people.length>8 && <input type="search" className="ls-search" aria-label={tx('search')} placeholder={tx('search')}
      value={query} onChange={e=>{filter(e.target.value);show(40)}}/>}
    <div className="ls-people">
      {!matches.length && <p className="rw-note">{t('room.noMatch')}</p>}
      {matches.slice(0,limit).map((p,i)=><details className="ls-person" key={p.kind+p.id} data-kind={p.kind} open={!i} onToggle={e=>{
        if(i && e.currentTarget.open)e.currentTarget.scrollIntoView({block:'nearest'})
      }}>
        <summary tabIndex={0}>
          {p.avatar && !p.avatar.startsWith('portrait:') ?
            <span className="rw-avatar ls-avatar" aria-hidden>{p.avatar}</span>:<Avatar person={p} size={34}/>}
          <span><strong>{p.name}</strong>
          <small>{[p.department,p.role,tx(p.kind)].filter(Boolean).join(' · ')}</small></span><ChevronDown size={16}/></summary>
        <div>
          {p.duty && <p>{p.duty}</p>}
          {p.goal && <p>{tx('mandate')} · {p.goal}</p>}
          <div className="ls-skills" aria-label={tx('skills')}>{p.skills?.length?
            p.skills.map((skill,j)=><span key={j}>{skill}</span>):<small>{tx('noSkill')}</small>}</div>
        </div>
      </details>)}
      {matches.length>limit && <button className="rw-link" onClick={()=>show(limit+40)}>{t('term.text.loadMore')} · {limit} / {matches.length}</button>}
    </div>
  </>
}
