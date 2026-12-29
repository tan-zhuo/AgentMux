import { BrandIcon, BrandSelect } from '../BrandIcon'
import { ManagerCheck } from './ManagerCheck'
import { useStaffing } from './useStaffing'
import { staffingStamp } from '../../lib/staffing'
import { Browser } from '@wailsio/runtime'
import { Check, ChevronDown, CircleCheck, Cloud, ExternalLink, GitBranch, GitPullRequest, KeyRound, LoaderCircle, Plus, RotateCcw, ShieldCheck, Square, Unlink, Users, X } from 'lucide-react'
import { ReviewLaunch } from './reviewLaunch'
import { useContext, useEffect, useState } from 'react'
import { errText, isDesktop } from '../../lib/api'
import type { CloudAccount } from '../../lib/cloudAccounts'
import { delivery, proposalURL, sameWorker, workerBlock, type Delivery, type DeliveryAction, type DeliveryEvent, type DeliveryInput, type DeliveryOptions, type DeliveryRepo } from '../../lib/delivery'
import type { TeamRun } from '../../lib/team'
import { confirmAction } from '../../store/useConfirm'
import { useFmt, useT } from '../../store/useI18n'
import { Avatar, Sheet, SheetTitle } from './RoomParts'
import { eventLabel, useDeliveryText } from './deliveryText'
import './delivery.css'

const services = { github:'GitHub', gitlab:'GitLab' }
const providers = { openai:'OpenAI', anthropic:'Anthropic', claude:'Claude Code', codex:'Codex' }
const needsModel = (a: CloudAccount) => a.provider==='openai' || a.provider==='anthropic'
const destination = (repo: DeliveryRepo) => [services[repo.provider],repo.repository,repo.base].join(' · ')

// Kept only in the room while account settings are open. Repository tokens
// stay local to the credential editor and never enter the draft.
export interface DeliveryDraft {
  room: string
  goal: string
  files: string
  ids: string[]
  models: Record<string,string>
  maxRepairs: number
  requireCI: boolean
  autoAccept: boolean
}

interface FormProps {
  draft?: DeliveryDraft
  room: string
  initialGoal: string
  initialAccount?: string
  close: () => void
  started: (run: TeamRun) => void
  accounts: (draft: DeliveryDraft) => void
}

export function RepoSettings({saved,busy,save,forget,editing,edit}: {
  editing: boolean
  edit: (value: boolean) => void
  saved?: DeliveryRepo
  busy: boolean
  save: (repo: DeliveryRepo, token: string) => Promise<void>
  forget: () => Promise<void>
}) {
  const tx = useDeliveryText()
  const t = useT()
  const [provider,setProvider] = useState(saved?.provider ?? 'github')
  const [repository,setRepository] = useState(saved?.repository ?? '')
  const [base,setBase] = useState(saved?.base ?? 'main')
  const [token,setToken] = useState('')
  const host = provider+'.com'
  const value = repository.trim()
  const prefix = ['https://'+host+'/', 'git@'+host+':', 'ssh://git@'+host+'/'].find(p=>value.startsWith(p))
  const path = prefix ? value.slice(prefix.length).replace(/\/$/,'').replace(/\.git$/,'') : value
  const segments = path.split('/')
  const pathOK = segments.length>=2 && (provider==='gitlab'||segments.length===2) &&
    segments.every(v=>/^[-a-zA-Z0-9_.]{1,255}$/.test(v) && v!=='.' && v!=='..')
  const repo = {provider,repository:path,base:base.trim()}
  const access = provider==='github'?'https://github.com/settings/personal-access-tokens/new':'https://gitlab.com/-/user_settings/personal_access_tokens'

  const reuse = !!saved && saved.provider === provider && saved.repository === repo.repository
  const valid = pathOK && repo.base && (token.trim() || reuse && saved.base !== repo.base)
  function cancel() {
    if (!saved) return
    setToken('')
    setProvider(saved.provider)
    setRepository(saved.repository)
    setBase(saved.base)
    edit(false)
  }
  if (!editing && saved) return <section className="dl-line dl-bound">
    <span className="dl-symbol"><BrandIcon brand={saved.provider} size={23}/></span>
    <div className="dl-fill"><small>{tx('repo')} · {services[saved.provider]}</small>
      <div className="dl-line"><strong>{saved.repository}</strong><span className="dl-ref"><GitBranch size={13}/>{saved.base}</span></div>
    </div>
    <button className="rw-link dl-edit" onClick={()=>edit(true)}>{tx('edit')}</button>
    <button className="rw-icon dl-forget" title={tx('forget')} aria-label={tx('forget')} onClick={()=>void forget()}><Unlink/></button>
  </section>
  return <section className="dl-settings">
    <h3><KeyRound size={16}/>{tx('repo')}</h3>
    <div className="dl-fields">
      <label>{tx('provider')}
        <BrandSelect brand={provider} className="dl-provider" value={provider} onChange={e=>{
          setProvider(e.target.value as DeliveryRepo['provider'])
          setToken('')
        }}>
          {Object.entries(services).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </BrandSelect>
      </label>
      <label>{tx('repository')}
        <input className="dl-repository" spellCheck={false} autoCapitalize="none" placeholder={'https://'+host+'/owner/repo.git'}
          value={repository} onChange={e=>{setToken('');setRepository(e.target.value)}}/>
      </label>
      <label>{tx('base')}
        <input className="dl-base" spellCheck={false} autoCapitalize="none" placeholder="main" value={base} onChange={e=>setBase(e.target.value)}/>
      </label>
    </div>
    <label>{tx('token')}
      <input className="dl-token" type="password" autoComplete="new-password" maxLength={4096}
        value={token} placeholder={reuse?tx('reuse'):''} onChange={e=>setToken(e.target.value)}/>
    </label>
    {!!value && !pathOK && <small className="dl-warning">{tx('pathHelp')}</small>}
    <small>{tx('secret')} {tx(provider)} <a className="rw-link" href={access} target="_blank" rel="noopener noreferrer"
      onClick={e=>{ if(isDesktop){e.preventDefault();void Browser.OpenURL(access)} }}>{tx('getToken')}<ExternalLink size={12}/></a></small>
    <div className="dl-line dl-end">
      {saved && <button className="rw-link" onClick={cancel}>{t('common.cancel')}</button>}
      <button className="rw-btn rw-primary dl-save" disabled={busy||!valid} onClick={()=>void save(repo,token.trim())}>
        {busy?<LoaderCircle className="dl-spin"/>:<Check/>}{tx('save')}
      </button>
    </div>
  </section>
}

function Assignments({state,ids,models,choose,change,accounts}: {
  state: DeliveryOptions
  ids: string[]
  models: Record<string,string>
  choose: (ids: string[]) => void
  change: (models: Record<string,string>) => void
  accounts: () => void
}) {
  const tx = useDeliveryText()
  const available = state.accounts.filter(a=>!workerBlock(a,state))
  const selected = ids.map(id=>state.accounts.find(a=>a.id===id))
  const enough = available.length>1 && available.some(a=>!sameWorker(a,available[0]))
  const slot = (index:number) => index ? tx('reviewer')+' '+index : tx('developer')
  return <section className="dl-team">
    <div className="dl-line">
      <h3 className="dl-fill"><Users size={16}/>{tx('team')}</h3>
      <button className="rw-link dl-accounts" onClick={accounts}>{tx('accounts')}</button>
    </div>
    <small className={enough?'':'dl-warning'}>{tx(enough?'teamHelp':'need')}</small>
    {!!state.accounts.length && selected.map((member,index)=><div className="dl-pick" key={index}>
      <label>
        {slot(index)}
        <span className="dl-line">
          {member ? <span className="dl-member">
            <Avatar person={{id:member.agentId||member.id,name:member.name}} size={30}/>
            <span className="dl-provider-badge"><BrandIcon brand={member.provider} size={13}/></span>
          </span> : <span className="dl-placeholder"><Cloud size={16}/></span>}
          <select className={index?'dl-reviewer':'dl-developer'} value={member?.id??''}
            onChange={e=>choose(ids.map((id,i)=>index===i?e.target.value:id))}>
            <option value="">{tx('select')}</option>
            {state.accounts.map(a=>{
              const block = workerBlock(a,state) || (selected.some((b,i)=>b && i!==index && sameWorker(a,b)) ? 'duplicate' : undefined)
              return <option disabled={!!block} value={a.id} key={a.id}>
                {[a.name,providers[a.provider],block && tx(block)].filter(Boolean).join(' · ')}
              </option>
            })}
          </select>
        </span>
      </label>
      {index>0 && ids.length>2 && <button className="rw-icon" aria-label={tx('remove')+' '+index}
        onClick={()=>choose(ids.filter((_,i)=>i!==index))}><X/></button>}
      {member && needsModel(member) && <input maxLength={192} className="dl-model" spellCheck={false} autoCapitalize="none"
        aria-label={member.name+' · '+(member.provider==='openai'?tx('model'):'Anthropic Agent ID')} placeholder={member.provider==='openai'?tx('model'):'agent_…'} value={models[member.id]||''}
        onChange={e=>change({...models,[member.id]:e.target.value})}/>}
    </div>)}
    {enough && ids.length<4 && <button className="rw-link dl-add" onClick={()=>choose([...ids,''])}>
      <Plus size={15}/>{tx('add')}
    </button>}
    {(['claude','anthropic','codex'] as const).map(provider=>selected.some(a=>a?.provider===provider) &&
      <small key={provider}>{tx(provider)}</small>)}
  </section>
}

export function DeliveryForm({room,initialGoal,initialAccount,close,started,accounts,draft}: FormProps) {
  const previous = draft?.room===room ? draft : undefined
  const tx = useDeliveryText()
  const t = useT()
  const [options,update] = useState<DeliveryOptions>()
  const staff = useStaffing(room)
  const [attempt,reload] = useState(0)
  const [busy,wait] = useState(false)
  const [error,warn] = useState('')
  const [goal,setGoal] = useState(previous?.goal ?? initialGoal)
  const [files,setFiles] = useState(previous?.files ?? '')
  const [ids,choose] = useState(previous?.ids ?? [initialAccount||'',''])
  const [models,change] = useState<Record<string,string>>(previous?.models ?? {})
  const [maxRepairs,limit] = useState(previous?.maxRepairs ?? 3)
  const [requireCI,ci] = useState(previous?.requireCI ?? true)
  const [autoAccept,auto] = useState(previous?.autoAccept ?? true)
  const [editing,edit] = useState(false)
  const [briefRevision,consent] = useState<number>()
  const includeOnboarding = !!options?.onboarding && briefRevision === options.revision

  useEffect(()=>{
    let live = true
    void delivery.options(room).then(value=>{
      if (live) update(value)
    },e=>{if(live) warn(errText(e))})
    return ()=>{live=false}
  },[room,attempt])

  const repo = options?.repo
  const paths = files.split('\n').map(s=>s.trim()).filter(Boolean)
  const pathsOK = paths.length>0 && paths.length<=12 && new Set(paths.map(path=>path.toLowerCase())).size===paths.length
  const members = ids.map(id=>options?.accounts.find(a=>a.id===id && !workerBlock(a,options)))
  const agentIds = members.filter(a=>a?.provider==='anthropic').map(a=>models[a!.id]?.trim()).filter(Boolean)
  const duplicateAgent = agentIds.length!==new Set(agentIds).size
  const assigned = !duplicateAgent && members.every((a,i)=>a && !members.some((b,j)=>i!==j && b && sameWorker(a,b)) &&
    (!needsModel(a) || models[a.id]?.trim()))
  const ready = repo && !editing && ids.every(id=>staffingStamp(staff.data,id,true)) && assigned && goal.trim() && goal.length<=4000 && pathsOK

  async function act(run:()=>Promise<void>,token='') {
    if (busy) return
    wait(true)
    warn('')
    try { await run() }
    catch(e) { warn(token ? errText(e).replaceAll(token,'•••') : errText(e)) }
    finally { wait(false) }
  }
  async function save(next: DeliveryRepo, token: string) {
    if (!options || repo && !await confirmAction({
      title:tx('save'),message:tx('replace'),points:[destination(repo),'→ '+destination(next)],tone:'warning',confirmLabel:tx('save'),
    })) return
    await act(async ()=>{
      update(await delivery.saveRepo(room,options.revision,next,token))
      edit(false)
    },token)
  }
  async function forget() {
    if (!options || !repo || !await confirmAction({
      title:tx('forget'),message:tx('forgetHelp'),points:[destination(repo)],tone:'danger',confirmLabel:tx('forget'),
    })) return
    await act(async ()=>update(await delivery.forget(room,options.revision)))
  }
  async function start() {
    if (!options || !repo || !ready) return
    const team = members.filter((a):a is CloudAccount=>!!a)
    const [developer,...reviewers] = team.map(a=>({accountId:a.id,skillStamp:staffingStamp(staff.data,a.id,true),model:needsModel(a)?models[a.id].trim():''}))
    const input: DeliveryInput = {goal:goal.trim(),developer,reviewers,paths,maxRepairs,requireCI,autoAccept,includeOnboarding}
    if (!await confirmAction({
      title:tx('start'),message:tx('confirm'),confirmLabel:tx('start'),tone:'warning',
      points:[destination(repo),...(includeOnboarding ? [tx('onboard'),options.onboarding!] : []),...team.map((a,i)=>[tx(i?'reviewer':'developer'),a.name,providers[a.provider],
        needsModel(a) && models[a.id],
        staff.data?.people.find(p=>p.id===a.id && p.provider)?.skills.find(s=>s.kind==='role' && s.status==='ready')?.name].filter(Boolean).join(' · ')),paths.join(', '),...(team.some(a=>a.provider==='codex')?[tx('codex')]:[]),tx('writes'),
        [tx('repairs')+' '+maxRepairs,tx(requireCI?'ci':'noCI'),tx(autoAccept?'auto':'manual')].join(' · ')],
      reassurance:tx('noMerge'),
    })) return
    await act(async ()=>started(await delivery.start(room,options.revision,input)))
  }
  return <Sheet wide title={tx('title')} close={close} busy={busy}>
    <SheetTitle title={tx('title')} close={close} busy={busy}/>
    <div className="rw-scroll dl-form" aria-busy={busy}>
      {options ? <fieldset disabled={busy}>
        {options.onboarding && <small>{tx('repoShare')}</small>}
        <RepoSettings key={options.revision} saved={repo} editing={editing} edit={edit} busy={busy} save={save} forget={forget}/>
        <div className="dl-columns">
          <section className="dl-scope">
            <label><span className="dl-line">{tx('goal')}<small>{goal.length} / 4000</small></span>
              <textarea className="dl-goal" rows={5} value={goal} maxLength={4000} placeholder={tx('goalHint')} onChange={e=>setGoal(e.target.value)}/>
            </label>
            <label><span className="dl-line">{tx('paths')}<small>{paths.length} / 12</small></span>
              <textarea className="dl-paths" rows={4} value={files} spellCheck={false} autoCapitalize="none"
                placeholder={'src/main.ts\ntests/main.test.ts'} onChange={e=>setFiles(e.target.value)}/>
            </label>
            {files && !pathsOK && <p role="alert">{tx('invalidPaths')}</p>}
            <small>{tx('pathsHelp')}</small>
          </section>
          <Assignments state={options} ids={members.map(a=>a?.id||'')} choose={choose} models={models} change={change}
            accounts={()=>accounts({room,goal,files,ids,models,maxRepairs,requireCI,autoAccept})}/>
        </div>
        {options.accounts.length>0 && <ManagerCheck room={room} mode="cloud" state={staff} goal={goal}
          slots={ids.map((id,i)=>({id,name:tx(i?'reviewer':'developer'),role:i?'qa':'',
            allowed:options.accounts.filter(a=>!workerBlock(a,options)).map(a=>a.id)}))}
          disabled={busy} wait={wait} apply={(index,id)=>choose(ids.map((old,i)=>i===index?id:old))}/>}
        {duplicateAgent && <p role="alert">{tx('duplicateAgent')}</p>}
        <section className="dl-rules">
          <h3><ShieldCheck size={16}/>{tx('gate')}</h3>
          <div className="dl-line">
            <label>{tx('repairs')}
              <select className="dl-limit" value={maxRepairs} onChange={e=>limit(Number(e.target.value))}>
                {Array.from({length:9},(_,n)=><option key={n}>{n}</option>)}
              </select>
            </label>
            <label><input type="checkbox" className="dl-ci" checked={requireCI} onChange={e=>ci(e.target.checked)}/>{tx('ci')}</label>
            <label><input type="checkbox" className="dl-auto" checked={autoAccept} onChange={e=>auto(e.target.checked)}/>{tx('auto')}</label>
          </div>
          {options.onboarding && <>
            <label><input className="dl-onboard" type="checkbox" checked={includeOnboarding}
              onChange={e=>consent(e.target.checked ? options.revision : undefined)}/>{tx('onboard')}</label>
            <small style={{whiteSpace:'pre-wrap', overflowWrap:'anywhere'}}>{options.onboarding}</small>
          </>}
          <small>{tx('writes')} {tx('noMerge')}</small>
        </section>
      </fieldset> : !error && <p role="status">{t('common.loading')}</p>}
    </div>
    <div className="rw-actions dl-buttons">
      {error && <p role="alert">{error} <button className="rw-link" disabled={busy} onClick={()=>{
        warn('');update(undefined);edit(false);reload(n=>n+1)
      }}>{t('common.refresh')}</button></p>}
      <button className="rw-btn" disabled={busy} onClick={close}>{t('common.cancel')}</button>
      <button className="rw-btn rw-primary dl-start" disabled={busy||!ready} onClick={()=>void start()}>
        {busy?<LoaderCircle className="dl-spin"/>:<GitPullRequest/>}{tx('start')}
      </button>
    </div>
  </Sheet>
}

interface CardProps {
  run: TeamRun
  receive: (run: TeamRun) => void
}

function Proposal({d}: {d: Delivery}) {
  const href = proposalURL(d)
  if (!href) return null
  return <a className="rw-link dl-pr" href={href} target="_blank" rel="noopener noreferrer"
    onClick={e=>{if (isDesktop) {e.preventDefault();void Browser.OpenURL(href)}}}>
    {d.provider==='github'?'PR #':'MR !'}{d.number}<ExternalLink size={13}/>
  </a>
}

function DeliveryActions({run,receive}: CardProps) {
  const tx = useDeliveryText()
  const t = useT()
  const [busy,wait] = useState(false)
  const [feedback,change] = useState('')
  const [editing,edit] = useState(false)
  const [error,warn] = useState('')
  const d = run.delivery!
  const review = run.status==='review'
  const failed = run.status==='failed' && d.number>0
  const canReturn = (failed || review) && d.number>0 && d.round<50
  const cancel = run.status==='running' || review
  if (!cancel && !failed) return null
  const actions = {
    accept:[tx('actionAccept'),tx('acceptHelp')],
    return:[tx('return'),tx('returnHelp')],
    recheck:[tx('recheck'),tx('recheckHelp')],
    cancel:[tx('cancel'),tx('cancelHelp')],
  }
  async function act(action: DeliveryAction) {
    const [title,message] = actions[action]
    const note = action==='return'?feedback.trim():''
    if (busy || !await confirmAction({
      title,message,confirmLabel:title,tone:action==='cancel'?'danger':'warning',
      points:[destination(d),d.head,note,...(action==='return' ? [tx('repairs')+' '+d.maxRepairs,tx('writes')] : [])].filter(Boolean),
    })) return
    wait(true)
    warn('')
    try {
      receive(await delivery.act(run.id,run.revision,action,note))
      edit(false)
      change('')
    } catch(e) { warn(errText(e)) }
    finally { wait(false) }
  }
  return <div className="dl-controls" aria-busy={busy}>
    {editing && <label>{tx('feedback')}
      <textarea className="dl-feedback" maxLength={4000} disabled={busy} rows={3} value={feedback} onChange={e=>change(e.target.value)}/>
    </label>}
    {error && <p role="alert">{error}</p>}
    <div className="dl-line">
      {busy && <LoaderCircle className="dl-spin" size={16}/>}
      {editing ? <>
        <button className="rw-link" disabled={busy} onClick={()=>edit(false)}>{t('common.cancel')}</button>
        <button className="rw-btn rw-primary dl-resubmit" disabled={busy||!feedback.trim()} onClick={()=>void act('return')}>
          <RotateCcw/>{tx('return')}
        </button>
      </> : <>
        {cancel && <button className="rw-link dl-cancel" disabled={busy} onClick={()=>void act('cancel')}><Square size={13}/>{tx('cancel')}</button>}
        {canReturn && <button className="rw-btn dl-return" disabled={busy} onClick={()=>edit(true)}><RotateCcw/>{tx('return')}</button>}
        {failed && d.phase==='ci' && <button className="rw-btn dl-recheck" disabled={busy} onClick={()=>void act('recheck')}>{tx('recheck')}</button>}
        {review && <button className="rw-btn rw-primary dl-accept" disabled={busy} onClick={()=>void act('accept')}>
          <CircleCheck/>{tx('actionAccept')}
        </button>}
      </>}
    </div>
  </div>
}

export function DeliveryCard({run,receive}: CardProps) {
  const launch = useContext(ReviewLaunch)
  const tx = useDeliveryText()
  const t = useT()
  const d = run.delivery
  if (!d) return null
  const steps = [
    {phase:'prepare',title:tx('prepare')}, {phase:'develop',title:tx('develop')},
    {phase:'publish',title:tx('publish')}, {phase:'review',title:tx('reviewStage')},
    ...(d.requireCI ? [{phase:'ci',title:'CI'}] : []), {phase:'accept',title:tx('accept')},
  ]
  const phase = run.status==='accepted'?steps.length:steps.findIndex(s=>s.phase===d.phase)
  const ciStates = { success:tx('ciSuccess'), failed:tx('ciFailed'), pending:tx('ciPending'), missing:tx('ciMissing') }
  const ciLabel = Object.hasOwn(ciStates,d.ci) ? ciStates[d.ci as keyof typeof ciStates] : d.ci
  const lastError = run.status==='failed' && d.events?.findLast(e=>e.kind==='error')
  return <section className="dl-card" data-status={run.status} aria-label={tx('title')}>
    <div className="dl-line dl-top">
      <BrandIcon brand={d.provider} size={18} fallback={GitPullRequest}/>
      <strong className="dl-fill">{tx('title')}</strong>
      {d.round>0 && <small>{tx('round')} {d.round}</small>}
      <span className="dl-status" data-status={run.status}>{run.status==='review'?tx('pending'):t(`team.${run.status}`)}</span>
    </div>
    <div className="dl-summary">
      <div className="dl-line">
        <strong>{d.repository}</strong>
        <span className="dl-ref"><GitBranch size={13}/>{d.base}</span>
        <Proposal d={d}/>
      </div>
      <ol className="dl-steps">
        {steps.map((step,i)=><li key={step.phase} data-step={i<phase?'done':i===phase?run.status:undefined}
          aria-current={phase===i?'step':undefined}>{step.title}</li>)}
      </ol>
      <small>{tx(d.autoAccept?'auto':'manual')} · {tx(d.requireCI?'ci':'noCI')}{d.requireCI && ciLabel && ' · '+ciLabel}</small>
      {d.includeOnboarding && <small>{tx('shared')}</small>}
      {run.status==='accepted' && <small>{tx('noMerge')} {launch &&
        <button className="rw-link dl-launch" onClick={()=>launch(d)}>{tx('checkRelease')}</button>}</small>}
      <details className="dl-details">
        <summary>{tx('paths')} ({d.paths?.length}){d.head && <code title={d.head}>{d.head.slice(0,9)}</code>}</summary>
        <div>{d.branch} → {d.base}</div>
        {d.head && <code>{d.head}</code>}
        {d.paths?.map(path=><code key={path}>{path}</code>)}
        <div>{tx('repairs')} {d.maxRepairs}</div>
        {run.tasks.map((task,i)=><div key={task.agentId}>{tx(i?'reviewer':'developer')} · {task.agentName} · {task.cli}</div>)}
      </details>
      {d.round>=50 && (run.status==='failed'||run.status==='review') && <small>{tx('limit')}</small>}
      {lastError && <p role="alert">{lastError.body}</p>}
    </div>
    <DeliveryActions key={run.id} run={run} receive={receive}/>
  </section>
}

export function DeliveryBubble({run,event,latest,receive,history=false}: CardProps & { event: DeliveryEvent; latest: boolean; history?: boolean }) {
  const tx = useDeliveryText()
  const t = useT()
  const fmt = useFmt()
  const [expanded,expand] = useState(false)
  const long = event.body.length>640 || event.body.split('\n').length>9
  const own = event.kind==='feedback'
  const avatar = run.tasks.find(task=>task.agentName===event.name)?.agentId || event.accountId
  const id = history ? undefined : 'rw-delivery/'+run.id+'/'+run.delivery!.events.indexOf(event)
  return <article id={id} className={'rw-message dl-event'+(own?' rw-own':'')} data-kind={event.kind} tabIndex={-1}>
    {event.accountId || own ? <Avatar person={{id:own?'me':avatar,name:event.name}}/> :
      <span className="dl-symbol"><GitPullRequest size={19}/></span>}
    <div className="rw-message-content">
      <div className="rw-sender">
        <strong>{event.name}</strong>
        <small>{eventLabel(event.kind,tx)}</small>
        {event.round>0 && <span>{tx('round')} {event.round}</span>}
        {event.sha && <code title={event.sha}>{event.sha.slice(0,9)}</code>}
        <time title={fmt.dateTime(event.at/1000)}>{fmt.shortTime(event.at/1000)}</time>
      </div>
      <div className="rw-balloon">
        <p className={!expanded&&long?'line-clamp-6':''}>{event.body}</p>
        {long && <button className="rw-link" aria-expanded={expanded} onClick={()=>expand(!expanded)}>
          {t(expanded?'desk.collapse':'desk.expand')}<ChevronDown size={14}/>
        </button>}
      </div>
      {latest && <DeliveryCard run={run} receive={receive}/>}
    </div>
  </article>
}


// History uses the same actions as the conversation, with one card at the top.
// Do not duplicate the room's scroll anchors on hidden desktop or phone pages.
export function DeliveryReport({run,receive}: CardProps) {
  const t = useT()
  return <section className="dl-report">
    <h2>{t('team.goal')}</h2>
    <p className="dl-report-goal">{run.goal}</p>
    <DeliveryCard run={run} receive={receive}/>
    {run.delivery?.events?.map((event,i)=><DeliveryBubble key={i} history run={run} event={event} latest={false} receive={receive}/>)}
  </section>
}
