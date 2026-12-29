import { Browser } from '@wailsio/runtime'
import { useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, CircleAlert, ExternalLink, GitBranch, LoaderCircle, LockKeyhole, Pause, Play, ShieldCheck, Sparkles } from 'lucide-react'
import { BrandIcon, BrandSelect } from '../BrandIcon'
import { isDesktop } from '../../lib/api'
import { launch, type AutoSetup, type SetupKeys, type SetupSpec, type SetupState } from '../../lib/launch'
import { confirmAction } from '../../store/useConfirm'
import { useFmt } from '../../store/useI18n'
import type { LaunchPanel } from './Launch'
import { useBossText } from './bossText'
import { useLaunchText } from './launchText'
import { setupStatus, setupStep, useSetupText } from './setupText'
import './setup.css'

const links = {
  github:'https://github.com/settings/tokens',
  gitlab:'https://gitlab.com/-/user_settings/personal_access_tokens',
  vercel:'https://vercel.com/account/tokens',
  neon:'https://console.neon.tech/app/settings/api-keys',
  cloudflare:'https://dash.cloudflare.com/profile/api-tokens',
}
const names = {github:'GitHub',gitlab:'GitLab',vercel:'Vercel',neon:'Neon',cloudflare:'Cloudflare'}
const empty:SetupSpec & {owner:string;root:string}={owner:'',root:'',provider:'github',repository:'',team:'',org:'',region:'',domain:'',zone:'',preview:false}
const noKeys:SetupKeys={git:'',vercel:'',neon:'',cloudflare:''}

type View = 'account'|'plan'|'replace'|'once'

export function Setup(panel:LaunchPanel & {connect?:()=>void;leave:()=>Promise<boolean>}) {
  const bt=useBossText()
  const {state,leave,connect}=panel
  const {setup,autoSetup:account}=state
  const su=useSetupText(), tx=useLaunchText()
  const [view,select]=useState<View>(setup?'plan':'account')
  const shell=useRef<HTMLDivElement>(null)
  const choose=(next:View)=>{
    select(next)
    const scroll=shell.current?.closest('.ls-scroll')
    if(scroll)scroll.scrollTop=0
  }
  const showPlan=!!setup && view==='plan'
  const once=!state.repo && !setup && view==='once'
  const replace=!!account && view==='replace'
  const paused=setup?.auto && (setup.status==='paused'||setup.status==='unknown')
  return <>
    <div className="su-menu" ref={shell}>
      {showPlan ? <>
        <span>{su('thisProject')}</span>
        <button className="rw-link su-accounts" onClick={()=>void leave().then(ok=>ok&&choose('account'))}>
          <ShieldCheck size={15}/>{su('accounts')}<ArrowRight size={14}/>
        </button>
      </> : once||replace ? <>
        <button className="rw-link" onClick={()=>void leave().then(ok=>ok&&choose('account'))}>
          <ArrowLeft size={14}/>{replace?tx('cancel'):su('accounts')}
        </button><span>{replace?su('edit'):su('once')}</span>
      </> : <>
        <span><ShieldCheck size={16}/>{su('accounts')}</span>
        {setup ? <button className="rw-link" onClick={()=>void leave().then(ok=>ok&&choose('plan'))}>
          <ArrowLeft size={14}/>{su('thisProject')}
        </button> : !state.repo && <button className="rw-link su-once" onClick={()=>void leave().then(ok=>ok&&choose('once'))}>
          {su('once')}<ArrowRight size={14}/>
        </button>}
      </>}
    </div>
    {showPlan ? <>
      {paused && !account && <button className="rw-link su-restore" onClick={()=>choose('account')}>{su('restore')}</button>}
      <Plan {...panel} setup={setup}/>
    </> : <>
      {connect && <div className="su-connect"><small>{su('connectNote')}</small>
        <button className="rw-link" onClick={async()=>{if(await leave())connect()}}>{bt('connect')}<ArrowRight size={14}/></button>
      </div>}
      {account && !once && !replace ?
        <Account {...panel} account={account} edit={()=>choose('replace')}/> :
        once && connect ? <p>{su('intro')}</p> :
        <Authorize {...panel} key={view+(account?.id||'')} once={once} existing={replace?account:undefined} saved={()=>choose(once?'plan':'account')}/>}
    </>}
  </>
}

function Account({room,state,run,account,edit}:LaunchPanel & {account:AutoSetup;edit:()=>void}) {
  const su=useSetupText(), tx=useLaunchText()
  const {id,provider,owner,team,org,region,zone,root,preview}=account
  async function revoke() {
    if(!await confirmAction({title:su('disconnect'),message:su('revokeNote'),tone:'warning',
      points:[names[provider]+' · '+owner],confirmLabel:su('disconnect')}))return
    await run(()=>launch.revokeAuto(room,state.revision,id))
  }
  const item=(brand:keyof typeof names,scope:string,note:string)=><li>
    <span className="ls-cloud"><BrandIcon brand={brand} size={22}/></span>
    <div><strong>{names[brand]} · {scope}</strong><small>{note}</small></div>
    <CheckCircle2 size={16}/>
  </li>
  return <>
    <div className="su-account">
      <div className="su-head"><strong>{su('scope')}</strong>
        <span className="ls-pill" role="status" data-health="ready">{tx('automaticLinked')}</span>
      </div>
      <small>{su('accountNote')}</small>
      <ul>
        {item(provider,owner,su('nameNote'))}
        {team&&item('vercel',team,[tx('test'),tx('production'),preview&&su('preview')].filter(Boolean).join(' · '))}
        {org&&item('neon',org,region+' · PostgreSQL × 2')}
        {root&&item('cloudflare',su('site')+'.'+root,'Zone ID · '+zone)}
      </ul>
      <div className="ls-share-note"><Sparkles size={15}/>{su('when')}</div>
      <small>{su('newGroup')}</small>
    </div>
    <div className="ls-actions">
      <button className="rw-link su-auto-revoke" onClick={revoke}>{su('disconnect')}</button>
      <button className="rw-btn su-auto-replace" onClick={edit}>{su('edit')}</button>
    </div>
  </>
}

function Authorize({room,state,run,dirty,once,existing,saved}:LaunchPanel & {once:boolean;existing?:AutoSetup;saved:()=>void}) {
  const tx=useLaunchText(), su=useSetupText()
  const [spec,update]=useState<typeof empty>(()=>({...empty,...existing}))
  const [tokens,setTokens]=useState(noKeys)
  const [enabled,toggle]=useState({host:!!existing?.team,db:!!existing?.org,dns:!!existing?.root})
  const {host,db,dns}=enabled
  const {provider}=spec
  function change(next:Partial<typeof empty>,keys:Partial<SetupKeys>={}) {
    update({...spec,...next})
    setTokens({...tokens,...keys})
    dirty(true)
  }
  function enable(key:keyof typeof enabled,on:boolean) {
    // Clear hidden credentials as soon as a service is deselected.
    if(key==='host'&&!on){
      toggle({host:false,db:false,dns:false})
      change({...empty,provider,repository:spec.repository,owner:spec.owner},{...noKeys,git:tokens.git})
      return
    }
    toggle({...enabled,[key]:on})
    if(key==='db')change({region:on?'aws-us-east-2':'',org:''},{neon:''})
    else if(key==='dns')change({zone:'',domain:'',root:''},{cloudflare:''})
    else dirty(true)
  }
  const owner=spec.owner.trim()
  const root=spec.root.trim().toLowerCase()
  const repository=spec.repository.trim()
  const slug=repository.slice(repository.lastIndexOf('/')+1)
  const validName=/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(slug)&&!slug.includes('---')
  const validPath=validName && repository.indexOf('/')>0
  const validOwner=provider==='github' ? /^[a-z0-9][a-z0-9-]{0,38}$/i.test(owner)&&!owner.endsWith('-') :
    owner.split('/').every(v=>/^[a-z0-9][a-z0-9_.-]{0,99}$/i.test(v) && !v.includes('..') && !v.endsWith('.'))
  const team=spec.team.trim(), org=spec.org.trim(), region=spec.region.trim(), zone=spec.zone.trim().toLowerCase()
  const reuse={
    git:existing?.provider===provider && existing.owner===owner,
    vercel:!!team && existing?.team===team,
    neon:!!org && existing?.org===org,
    cloudflare:!!zone && existing?.zone===zone && existing.root===root,
  }
  const validToken=(key:keyof SetupKeys)=>tokens[key].trim().length>=8||(!tokens[key].trim()&&reuse[key])
  const valid=(once?validPath:validOwner)&&validToken('git')&&(!host||team&&validToken('vercel'))&&
    (!db||org&&region&&validToken('neon'))&&(!dns||(once?spec.domain.trim():root)&&zone&&validToken('cloudflare'))
  async function authorize() {
    if(!valid)return
    const config={provider,team,org,region,zone,preview:spec.preview}
    const domain=spec.domain.trim().toLowerCase()
    const points = [names[provider]+' · '+setupStep('repository')+' · '+(once?repository:owner+'/*')+' · staging']
    if(host)points.push('Vercel · '+team+(once?' / '+slug:'')+' · '+tx('test')+' + '+tx('production'))
    if(db)points.push('Neon · '+org+' · '+region+' · PostgreSQL × 2')
    if(dns)points.push('Cloudflare · '+zone+' · CNAME · '+(once?domain:su('site')+'.'+root))
    if(spec.preview)points.push(su('preview'))
    if(!once)points.push(su('newGroup'))
    if(existing)points.push(su('replaceNote'))
    if(state.share)points.push(tx('repoSharing'))
    const label=su(once?'one':existing?'replace':'grant')
    const ok=await confirmAction({
      title:label,message:su(once?'cost':'ongoing'),tone:'warning',points,requireText:once?repository:owner,
      reassurance:su('safe'),confirmLabel:label,
    })
    if(!ok)return
    const keys={git:tokens.git.trim(),vercel:tokens.vercel.trim(),neon:tokens.neon.trim(),cloudflare:tokens.cloudflare.trim()}
    await run(async()=>{
      const result=once?await launch.authorize(room,state.revision,{...config,repository,domain},keys):
        await launch.authorizeAuto(room,state.revision,existing?.id||'',{...config,owner,root},keys)
      saved()
      return result
    },{secret:Object.values(keys)})
  }
  function token(key:keyof SetupKeys,hint:string) {
    const service=key==='git'?provider:key
    const href=links[service]
    return <div className="su-credential">
      <div><label htmlFor={'su-'+key}>{names[service]} · {tx('token')}</label>
        <a className="rw-link" href={href} target="_blank" rel="noopener noreferrer"
          onClick={e=>{if(isDesktop){e.preventDefault();void Browser.OpenURL(href)}}}>{tx('tokenLink')}<ExternalLink size={13}/></a>
      </div>
      <input id={'su-'+key} type="password" autoComplete="new-password" required={!reuse[key]} placeholder={reuse[key]?su('reuse'):undefined} maxLength={4096}
        className={'su-'+key+'-token'} value={tokens[key]} onChange={e=>change({},{[key]:e.target.value})}/>
      <small>{hint}</small>
    </div>
  }
  function field(key:Exclude<keyof typeof empty,'provider'|'preview'>,label:string,placeholder:string) {
    return <label>{label}<input required className={'su-'+key} value={spec[key]} placeholder={placeholder}
      spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="none" maxLength={253}
      onChange={e=>change({[key]:e.target.value})}/></label>
  }
  function service(key:keyof typeof enabled,brand:keyof typeof names,title:string,subtitle:string) {
    return <label className="su-service"><span className="ls-cloud"><BrandIcon brand={brand} size={22}/></span>
      <span>{names[brand]} · {title}<small>{subtitle}</small></span>
      <input type="checkbox" className={'su-'+key} checked={enabled[key]} onChange={e=>enable(key,e.target.checked)}/>
    </label>
  }
  return <>
    {once?<p>{su('intro')}</p>:<div className="su-guide">
      <Sparkles size={17}/><div><strong>{su('scope')}</strong><small>{su('autoIntro')}</small></div>
    </div>}
    <div className="su-options">
      <div className="su-module">
        <div className="su-label"><GitBranch size={16}/>{setupStep('repository')} + staging</div>
        <div className="su-fields su-git">
          <label>{su('git')}
            <BrandSelect brand={provider} value={provider} className="su-provider"
              onChange={e=>change({provider:e.target.value as SetupSpec['provider'],repository:'',owner:''},{git:''})}>
              <option value="github">GitHub</option><option value="gitlab">GitLab</option>
            </BrandSelect>
          </label>
          {once?field('repository',su('path'),'acme/shop'):field('owner',su(provider==='github'?'owner':'namespace'),provider==='github'?'acme':'acme/team')}
        </div>
        {!once&&<small className={owner&&!validOwner?'ls-caution':''}>{su(owner&&!validOwner?'invalidOwner':'nameNote')}</small>}
        {repository&&!validName && <small className="ls-caution">{su('slug')}</small>}
        {token('git',su('gitScope'))}
      </div>
      <div className="su-module">
        {service('host','vercel',su('host'),su('hostNote'))}
        {host&&<>
          {field('team',tx('team'),'team_…')}
          {token('vercel',su('hostScope'))}
          <label className="su-check"><input type="checkbox" className="su-preview" checked={spec.preview}
            onChange={e=>change({preview:e.target.checked})}/>{su('preview')}</label>
        </>}
      </div>
      {host&&<>
        <div className="su-module">
          {service('db','neon',su('db'),su('dbNote'))}
          {db&&<>
            <div className="su-fields">{field('org',su('org'),'org-…')}{field('region',su('region'),'aws-us-east-2')}</div>
            {token('neon',su('dbScope'))}
          </>}
        </div>
        <div className="su-module">
          {service('dns','cloudflare',su('dns'),su('dnsNote'))}
          {dns&&<>
            <div className="su-fields">{field('zone','Zone ID','…')}{once?field('domain',tx('domain'),'app.example.com'):field('root',su('root'),'example.com')}</div>
            {token('cloudflare',su('dnsScope'))}
          </>}
        </div>
      </>}
    </div>
    {!once&&<small>{su('ongoing')}</small>}
    <div className="ls-actions su-actions">
      <small><LockKeyhole size={13}/>{su('safe')}</small>
      <button className={'rw-btn rw-primary '+(once?'su-authorize':'su-auto-authorize')} disabled={!valid} onClick={authorize}><ShieldCheck/>{su('authorize')}</button>
    </div>
  </>
}

function Plan({state,room,run,go,setup}:LaunchPanel & {setup:SetupState}) {
  const tx=useLaunchText(), su=useSetupText(), fmt=useFmt()
  const {id,spec,status,steps,done,error}=setup
  const {revision}=state
  const armed=status==='armed', live=status==='running', ready=status==='ready'
  const health=live?'building':armed?'queued':ready&&!error?'ready':'unknown'
  const clearLabel=su(ready||status==='expired'?'clear':setup.auto?'cancelSetup':'revoke')
  const time=armed?setup.expires:setup.updated
  const values:Record<string,string|undefined>={
    repository:setup.base,staging:'staging',hosting:setup.projectId||spec.team,
    'test-db':setup.testDb||spec.region,'production-db':setup.productionDb||spec.region,
    domain:spec.domain,dns:setup.record,
  }
  const target=state.targets.some(t=>t.stage==='test'&&t.project===setup.projectId)
  const closing=useRef(false)
  async function clear() {
    if(live || closing.current)return
    closing.current=true
    const ok=await confirmAction({title:clearLabel,message:su(setup.auto?'clearAuto':'remove'),tone:'warning',points:[spec.repository],confirmLabel:clearLabel})
    if(ok)await run(()=>launch.forgetSetup(room,revision,id))
    closing.current=false
  }
  return <>
    <div className="su-plan" data-status={status}>
      <div className="su-head">
        <strong><BrandIcon brand={spec.provider} size={18}/>{spec.repository}</strong>
        <span className="ls-pill" data-health={health} role="status">{setupStatus(status)}</span>
      </div>
      <div className="su-head"><small>{names[spec.provider]} · {armed&&su('expires')+' '}{fmt.dateTime(time/1000)}</small>
        <small>{done} / {steps.length}</small></div>
      {setup.auto&&(setup.title||setup.reason)&&<div className="ls-share-note su-reason">
        {setup.title&&<strong>{setup.title}</strong>}
        {setup.reason&&<span>{setup.reason}</span>}
      </div>}
      <progress className="su-progress" value={done} max={steps.length} aria-label={tx('setup')}/>
      {armed&&<div className="ls-share-note">{su('when')}</div>}
      {error&&<div role="alert" className="ls-caution">{error}</div>}
      <ol>{steps.map((step,i)=>{
        const active=done===i && live
        const issue=(done===i && !armed && status!=='expired' && !live)||(ready && error && step==='preview')
        return <li key={step} data-task={issue?'warning':active?'current':i<done?'done':'pending'}>
          {issue?<CircleAlert/>:active?<LoaderCircle className="dl-spin"/>:i<done?<CheckCircle2/>:<Circle/>}
          <span>{setupStep(step)}</span>{values[step]&&<code>{values[step]}</code>}
        </li>
      })}</ol>
      {ready&&target&&<small>{su('ready')}</small>}
    </div>
    <div className="ls-actions">
      {!live&&<button className="rw-link su-forget" onClick={clear}>{clearLabel}</button>}
      {live&&<>
        <small>{su('noUndo')}</small>
        <button className="rw-btn su-pause" onClick={()=>void run(async()=>{
          await launch.pauseSetup(room,id)
          return launch.options(room)
        })}><Pause/>{su('stop')}</button>
      </>}
      {(status==='paused'||status==='unknown')&&<button className="rw-btn rw-primary su-resume"
        disabled={setup.auto&&!state.autoSetup} onClick={()=>void run(()=>launch.resumeSetup(room,revision,id))}><Play/>{su(status==='unknown'?'check':'resume')}</button>}
      {ready&&target&&<>
        <button className="rw-btn" onClick={()=>go('production')}>{tx('production')}<ArrowRight/></button>
        <button className="rw-btn rw-primary" onClick={()=>go('test')}>{tx('test')}<ArrowRight/></button>
      </>}
      {ready&&!target&&<button className="rw-btn" onClick={()=>go('repo')}>{tx('repo')}<ArrowRight/></button>}
    </div>
  </>
}
