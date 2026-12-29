import { Browser } from '@wailsio/runtime'
import { ArrowRight, Check, ChevronDown, ExternalLink, FlaskConical, GitBranch, Globe2, LockKeyhole, RefreshCw, Rocket, ShieldCheck, Unlink } from 'lucide-react'
import { useEffect, useState } from 'react'
import { BrandIcon, BrandSelect } from '../BrandIcon'
import { isDesktop } from '../../lib/api'
import type { DeliveryRepo } from '../../lib/delivery'
import { launch, type Host, type Stage, type Target, type TargetConfig } from '../../lib/launch'
import { confirmAction } from '../../store/useConfirm'
import { useFmt } from '../../store/useI18n'
import type { LaunchPanel } from './Launch'
import { useLaunchText } from './launchText'

const providers = {
  vercel:{name:'Vercel',url:'https://vercel.com/account/tokens',fields:['project','team']},
  railway:{name:'Railway',url:'https://railway.com/account/tokens',fields:['project','service','environment']},
  render:{name:'Render',url:'https://dashboard.render.com/u/settings',fields:['service']},
} as const
const empty = {project:'',team:'',service:'',environment:''}
const placeholders = {project:'prj_…',team:'team_…',service:'srv-…',environment:'UUID'}
const statuses = ['queued','building','ready','failed','cancelled','unknown','connected','resolved'] as const
function label(status:string) {
  return statuses.find(s=>s===status) || 'unknown'
}
type Props = LaunchPanel & {stage: Stage}
type Bound = Props & {repo:DeliveryRepo}

export function LaunchEnvironment(props: Props) {
  const {stage,state,go}=props
  const tx=useLaunchText()
  const target=state.targets?.find(t=>t.stage===stage)
  const [editing,edit]=useState(!target)
  const {repo}=state
  if(!repo)return <div className="ls-empty">
    <GitBranch size={30}/><p>{tx('needRepo')}</p>
    <button className="rw-btn rw-primary" onClick={()=>go(state.setup?'setup':'repo')}>
      {tx(state.setup?'setup':'goRepo')}<ArrowRight/></button>
  </div>
  return <>
    <div className="ls-source"><BrandIcon brand={repo.provider} size={17}/><strong>{repo.repository}</strong>
      <span>{stage==='production'?<ShieldCheck size={14}/>:<FlaskConical size={14}/>}{tx(stage==='production'?'productionGuard':'testGuard')}</span></div>
    {editing || !target ?
      <TargetEditor {...props} repo={repo} saved={target} cancel={()=>{props.dirty(false);edit(false)}}/> :
      <Release {...props} repo={repo} target={target} edit={()=>edit(true)}/>}
  </>
}

function TargetEditor({state,room,stage,dirty,run,repo,saved,cancel}: Bound & {saved?: Target;cancel:()=>void}) {
  const tx=useLaunchText()
  const [form,set]=useState<TargetConfig>({
    stage,provider:saved?.provider||'vercel',
    project:saved?.project||'',team:saved?.team||'',service:saved?.service||'',environment:saved?.environment||'',
    branch:saved?.branch||(stage==='production'?repo.base:repo.base.toLowerCase()==='staging'?'test':'staging'),
    domain:saved?.domain||'',
  })
  const [token,key]=useState('')
  const {provider,branch}=form
  const service=providers[provider]
  const reusable=saved && (Object.keys(form) as (keyof TargetConfig)[]).every(k=>(saved[k]??'')===form[k])
  const validBranch=branch.trim() && (stage==='production')===(branch.trim().toLowerCase()===repo.base.toLowerCase())
  const filled=service.fields.every(k=>k==='team'||form[k].trim())
  function change(input: Partial<TargetConfig>) {
    set({...form,...input})
    dirty(true)
  }
  function save() {
    const config={...form,branch:branch.trim(),domain:form.domain.toLowerCase().trim()}
    for(const k of service.fields) config[k]=form[k].trim()
    const credential=token.trim()
    void run(()=>launch.target(room,state.revision,config,credential),{secret:credential,success:tx('saved')})
  }
  return <>
    <p>{tx('hostIntro')}</p>
    <div className="ls-fields">
      <label>{tx('provider')}
        <BrandSelect brand={provider} className="ls-provider" value={provider}
          onChange={e=>{key('');change({provider:e.target.value as Host,...empty})}}>
          {Object.entries(providers).map(([k,p])=>
            <option key={k} value={k} disabled={k==='railway'&&repo.provider!=='github'}>{p.name}{k==='railway'?' · GitHub':''}</option>)}
        </BrandSelect>
      </label>
      <label>{tx('branch')}
        <input className="ls-branch" maxLength={180} spellCheck={false} autoCapitalize="none" value={branch} readOnly={stage==='production'}
          aria-invalid={!validBranch} onChange={e=>change({branch:e.target.value})}/>
      </label>
      {service.fields.map(field=><label key={field}>{tx(field)}{field==='team'?' · '+tx('optional'):''}
        <input className={'ls-'+field} spellCheck={false} autoCapitalize="none" maxLength={128}
          placeholder={provider==='railway'?'UUID':placeholders[field]} value={form[field]} onChange={e=>change({[field]:e.target.value})}/>
      </label>)}
    </div>
    <small className={validBranch?'':'ls-caution'}>{tx('branchRules')} {tx(provider)} {provider!=='vercel' && tx('envNames')}</small>
    <label>{tx('domain')} · {tx('optional')}
      <input className="ls-domain" spellCheck={false} autoCapitalize="none" maxLength={253}
        placeholder={stage==='test'?'staging.example.com':'app.example.com'} value={form.domain} onChange={e=>change({domain:e.target.value})}/>
      <small>{tx('domainHelp')}</small>
    </label>
    <div className="ls-credential">
      <a className="rw-link" href={service.url} target="_blank" rel="noopener noreferrer"
        onClick={e=>{if(isDesktop){e.preventDefault();void Browser.OpenURL(service.url)}}}>{tx('tokenLink')}<ExternalLink size={13}/></a>
      <label>{tx('token')}
        <input type="password" autoComplete="new-password" maxLength={4096} className="ls-token" value={token}
          placeholder={reusable?tx('reuse'):''} onChange={e=>{key(e.target.value);dirty(true)}}/>
      </label>
      <small><LockKeyhole size={13}/>{tx('tokenHelp')}</small>
    </div>
    <div className="ls-actions">
      {saved && <button className="rw-btn" onClick={cancel}>{tx('cancel')}</button>}
      <button className="rw-btn rw-primary ls-save-target" disabled={!validBranch||!filled||!token.trim()&&!reusable} onClick={save}>
        <Check/>{tx('save')}</button>
    </div>
  </>
}

function useElapsed(checkedAt:number|undefined,delay:number) {
  const [available,set]=useState(false)
  useEffect(()=>{
    const timer=setTimeout(()=>set(true),Math.max(0,(checkedAt||0)+delay-Date.now()))
    return ()=>clearTimeout(timer)
  },[checkedAt,delay])
  return available
}

function Unlock({target,repo,room,state,stage,run}:Bound & {target: Target}) {
  const tx=useLaunchText()
  const available=useElapsed(target.checkedAt,60_000)
  async function unlock() {
    if(!await confirmAction({title:tx('resolve'),message:tx('resolveNote'),tone:'warning',requireText:repo.repository,
      points:[tx(stage),providers[target.provider].name,target.info?.id||target.project||target.service],confirmLabel:tx('resolve')}))return
    await run(()=>launch.resolve(room,state.revision,stage,repo.repository),{success:tx('resolved')})
  }
  return <div className="ls-caution">{tx('verify')}
    {available && <button className="rw-link ls-resolve" onClick={unlock}>{tx('resolve')}</button>}
  </div>
}

function Release(props: Bound & {target: Target;edit:()=>void}) {
  const {target,repo,state,room,run,stage,edit}=props
  const tx=useLaunchText(), fmt=useFmt()
  const [dns,show]=useState<boolean>()
  const [failedRead,failed]=useState(false)
  const expired=useElapsed(target.checkedAt,600_000)
  const {info,checkedAt,domain,active,head,history}=target
  const {revision}=state
  const provider=providers[target.provider]
  const production=stage==='production'
  const test=state.targets.find(t=>t.stage==='test')
  const sameVersion=test?.info?.status==='ready' && test.info.sha===head && !test.active
  const registered=!domain || info?.domains?.includes(domain)
  const destination=[tx(stage)+' · '+provider.name+' · '+(info?.name||target.project||target.service),
    ...provider.fields.filter(k=>target[k]).map(k=>tx(k)+' · '+target[k]),repo.repository+' · '+target.branch,...(domain?[domain]:[])]
  async function deploy() {
    if(active || !head || expired || failedRead || !registered || !await confirmAction({
      title:tx('start')+' · '+tx(stage),message:tx('deployNote'),points:[...destination,head,...(production&&!sameVersion?[tx('differentVersion')]:[])],
      tone:production?'danger':'warning',requireText:production?repo.repository:undefined,confirmLabel:tx('start'),
    }))return
    await run(()=>launch.deploy(room,revision,stage,head,production?repo.repository:'test'),{deploy:true,success:tx('requested')})
  }
  async function check() {
    try {
      return await (active?launch.status(room,revision,stage):launch.check(room,revision,stage))
    } catch(error) {
      failed(true)
      throw error
    }
  }
  async function unlink() {
    if(active || !await confirmAction({title:tx('unlink'),message:tx('unlinkNote'),points:destination,tone:'warning',confirmLabel:tx('unlink')}))return
    await run(()=>launch.forget(room,revision,stage),{success:tx('saved')})
  }
  return <>
    <div className="ls-binding">
      <div>
        <span className="ls-cloud"><BrandIcon brand={target.provider} size={22}/></span>
        <div><strong>{provider.name} · {target.branch}</strong><small>{info?.name || target.project || target.service}</small></div>
        <button className="rw-link ls-edit-target" disabled={active} onClick={edit}>{tx('edit')}</button>
        <button className="rw-icon ls-forget-target" title={tx('unlink')} aria-label={tx('unlink')} disabled={active} onClick={unlink}><Unlink/></button>
      </div>
      <dl>
        {provider.fields.map(k=>target[k] && <div key={k}><dt>{tx(k)}</dt><dd>{target[k]}</dd></div>)}
        {domain && <div><dt>{tx('domain')}</dt><dd>{domain}
          <button className="rw-link ls-dns" onClick={()=>void run(async()=>{show(undefined);show(await launch.dns(room,revision,stage))})}>
            <Globe2 size={14}/>{tx('dns')}</button>{dns!==undefined && <small role="status">{tx(dns?'dnsOK':'dnsNo')}</small>}</dd></div>}
      </dl>
    </div>
    <div className="ls-observed">
      <div><span className="ls-pill" data-health={info?.status||'unchecked'}>
        {info?.status?tx(label(info.status)):tx(active?'unknown':'unverified')}</span>
        {!!checkedAt && <small>{fmt.dateTime(checkedAt/1000)}</small>}</div>
      <dl>
        {stage==='test' && target.provider==='vercel' && info?.status==='ready' && info.url &&
          /^https:\/\/[a-z0-9-]+\.vercel\.app\/?$/.test(info.url) &&
          <div><dt>{tx('test')}</dt><dd><a className="rw-link" href={info.url} target="_blank" rel="noopener noreferrer"
            onClick={e=>{if(isDesktop){e.preventDefault();void Browser.OpenURL(e.currentTarget.href)}}}>{tx('openPreview')}<ExternalLink size={13}/></a></dd></div>}
        {head && <div><dt>{tx('commit')}</dt><dd><code>{head}</code></dd></div>}
        {info?.id && <div><dt>{tx('release')}</dt><dd>{info.id}</dd></div>}
        {info?.sha && <div><dt>{tx('actual')}</dt><dd><code>{info.sha}</code></dd></div>}
        {!!info?.domains?.length && <div><dt>{tx('domains')}</dt><dd>{info.domains.join(' · ')}</dd></div>}
      </dl>
      {head && !registered && <p className="ls-caution">{tx('unmatched')}</p>}
      {head && expired && <p className="ls-caution">{tx('expired')}</p>}
      {active && (!info?.id || info.status==='unknown'||failedRead) && <Unlock {...props}/>}
    </div>
    <div className="ls-actions">
      {active && info?.id && <button className="rw-btn ls-status" onClick={()=>void run(check)}><RefreshCw/>{tx('checkStatus')}</button>}
      {!active && <button className={'rw-btn ls-check'+(!head?' rw-primary':'')} onClick={()=>void run(check,{success:tx('checked')})}>
        <ShieldCheck/>{tx('check')}</button>}
      {!active && head && <button className="rw-btn rw-primary ls-deploy" onClick={deploy} disabled={!registered||expired||failedRead}><Rocket/>{tx('deploy')}</button>}
    </div>
    {!!history?.length && <details className="ls-history" onToggle={e=>{
      if(e.currentTarget.open)e.currentTarget.scrollIntoView({block:'nearest'})
    }}>
      <summary tabIndex={0}>{tx('history')} · {history.length}<ChevronDown size={16}/></summary>
      {history.map((event,i)=><div key={i}><span className="ls-pill" data-health={event.status}>{tx(label(event.status))}</span>
        <small>{fmt.dateTime(event.at/1000)}</small><code title={event.sha}>{event.sha?.slice(0,12)}</code>
        {event.id && <small>{event.id}</small>}</div>)}
    </details>}
  </>
}
