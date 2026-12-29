import { cliName } from '../../lib/overview'
import { useState } from 'react'
import { GitBranch, ArrowRight, AtSign, ChartNoAxesCombined, Check, ClipboardList, KeyRound, LoaderCircle, Server, Sparkles, Trash2, Users } from 'lucide-react'
import { call, errText } from '../../lib/api'
import { cloudAccounts } from '../../lib/cloudAccounts'
import { rolePreset } from '../../lib/itRoles'
import { useDialogs } from '../../store/useDialogs'
import { useAppStore } from '../../store/useAppStore'
import { useI18n, useT } from '../../store/useI18n'
import { confirmAction } from '../../store/useConfirm'
import { BrandSelect } from '../BrandIcon'
import { Avatar, Sheet, SheetTitle } from './RoomParts'
import { useBossText } from './bossText'
import { useAccountText } from './accountText'
import type { BossState, BossControl } from './useBoss'
import './boss.css'

export function BossWelcome({boss,write,setup}:{setup:()=>void;boss:BossControl;write:(text:string)=>void}) {
  const tx=useBossText()
  const examples = [[Users,'example1'],[ClipboardList,'example2'],[ChartNoAxesCombined,'example3']] as const
  return <section className="ba-home">
    <span className="ba-symbol"><Sparkles size={27}/></span>
    <h2>{tx('hello')}</h2>
    <p>{tx('intro')} {!boss.enabled && tx('first')}</p>
    {!boss.enabled && <button className="rw-btn rw-primary ba-connect" onClick={()=>boss.show(true)}>{tx('connect')}<ArrowRight/></button>}
    <div className="ba-examples">{examples.map(([Icon,key])=><button key={key} onClick={()=>write(tx(key))}>
      <Icon size={18}/><span>{tx(key)}</span><ArrowRight size={15}/>
    </button>)}</div>
    <button className="rw-link ba-setup" onClick={setup}><GitBranch size={15}/>{tx('setupHint')}</button>
  </section>
}

export function BossSettings({boss,project,mention}:{
  boss:BossControl;project?:string;mention:(name:string)=>void
}) {
  const tx=useBossText()
  const access=useAccountText()
  const t=useT()
  const lang=useI18n(s=>s.lang)
  const snap=useAppStore(s=>s.snapshot)
  const {state,room}=boss
  const initial=state?.sources.find(s=>s.id===state.sourceId) ?? state?.sources[0]
  const [id,select]=useState(initial?.id || (state?.desktop?'codex':'api-openai'))
  const [model,setModel]=useState(state?.model || initial?.model || state?.models.find(m=>m.provider===initial?.provider)?.model || (state?.desktop?'':state?.models[0]?.model??''))
  const [token,key]=useState('')
  const [auto,change]=useState(state?.enabled?state.auto:true)
  const [busy,wait]=useState(false)
  const [error,warn]=useState('')
  const [checked,check]=useState<string[]>([])
  const [cli,command]=useState('codex')
  const spaces=snap.workspaces.filter(w=>(!project||project===w.projectId) && snap.servers.some(s=>s.id===w.serverId && ['local','ssh'].includes(s.kind)))
  const [ws,space]=useState(spaces[0]?.id??'')
  const close=()=>boss.show(false)
  function setupWorkspace() {
    close()
    const {open}=useDialogs.getState()
    function chooseProject(serverId:string) {
      const workspace=(projectId:string)=>open({kind:'workspace',projectId,serverId,onSaved:()=>boss.show(true)})
      const id=project||snap.projects[0]?.id
      if(id) workspace(id)
      else open({kind:'project',onSaved:p=>workspace(p.id)})
    }
    const host=snap.servers.find(s=>s.kind==='local'||s.kind==='ssh')
    if(host)chooseProject(host.id)
    else open({kind:'server',onSaved:s=>{
      if(s.kind==='local'||s.kind==='ssh')chooseProject(s.id)
      else boss.show(true)
    }})
  }
  const local=id==='claude'||id==='codex'
  const personal=local || state?.sources.find(s=>s.id===id)?.personal
  const api=id.startsWith('api-')
  const shared=id==='default'
  const provider=api?id.slice(4):state?.sources.find(s=>s.id===id)?.provider
  async function run(action:()=>Promise<void>) {
    if(busy)return
    wait(true);warn('')
    try{await action()}catch(e){warn(errText(e));boss.refresh()}
    finally{wait(false)}
  }
  async function setup(disable=false) {
    if(!state)return
    if(disable && !await confirmAction({title:tx('disable'),message:tx('revoke'),confirmLabel:tx('disable'),tone:'warning'}))return
    await run(async()=>{
      const sourceId=api?'direct':id
      let identity=''
      if(!disable && (id==='codex'||id==='claude')) {
        let login=await cloudAccounts.inspect(id)
        if(!login.installed)throw new Error(tx('install'))
        if(!login.signedIn)login=await cloudAccounts.login(id)
        if(!login.signedIn || !login.identity)throw new Error(tx('login'))
        identity=login.identity
      }
      const grant=disable?{sourceId:''}:shared?{sourceId}:{sourceId,identity,model:personal?'':model.trim(),provider,auto}
      const next=await call<BossState>('CloudService','BossSet',room,state.revision,grant,api&&!disable?token.trim():'')
      boss.set(next)
      boss.local(disable)
      const draft = boss.session.draft()
      if (draft.destination) boss.session.edit({...draft, destination:undefined})
      key('');close()
    })
  }
  async function remove(employee:string,name:string) {
    if(!state||!await confirmAction({title:tx('retire'),message:tx('retireNote'),points:[name],confirmLabel:tx('retire'),tone:'warning'}))return
    await run(async()=>{
      boss.set(await call<BossState>('CloudService','BossRemove',room,state.revision,employee))
      check(checked.filter(p=>p!==employee))
    })
  }
  async function assign() {
    if(!state)return
    const dest=spaces.find(w=>w.id===ws)
    if(!dest || !await confirmAction({title:tx('link'),message:tx('explain'),points:[
      [snap.servers.find(h=>h.id===dest.serverId)?.name,dest.name,dest.remotePath,cli].join(' · '),
      ...state.employees.filter(p=>checked.includes(p.id)).map(p=>p.name+' · '+p.duty),
    ],confirmLabel:tx('link'),tone:'info'}))return
    await run(async()=>{
      await call('CloudService','BossWorkspace',room,state.revision,checked,ws,cli)
      check([]);boss.refresh();await useAppStore.getState().refreshSnapshot();close()
    })
  }
  return <Sheet title={tx('title')} close={close} busy={busy}>
    <SheetTitle title={tx('title')} close={close} busy={busy}/>
    <fieldset className="rw-scroll ba-settings" disabled={busy}>
      {state?.unavailable && <p role="alert">{tx('inactive')}</p>}
      {state && <>
        <label>{tx('source')}
          <BrandSelect brand={local ? id : provider ?? ''} className="ba-source" value={id} onChange={e=>{
            const next=e.target.value
            select(next);key('');warn('')
            setModel(state.models.find(p=>'api-'+p.provider===next)?.model || state.sources.find(p=>p.id===next)?.model ||
              state.models.find(p=>p.provider===state.sources.find(s=>s.id===next)?.provider)?.model || '')
          }}>
            {state.sources.filter(s=>s.id!=='claude' && s.id!=='codex').map(s=><option key={s.id} value={s.id}>
              {s.id==='default' ? [access('default'),s.name,s.model].filter(Boolean).join(' · ') : s.name+' · '+s.provider}
            </option>)}
            {state.desktop && <><option value="codex">ChatGPT · Codex CLI</option><option value="claude">Claude Code CLI</option></>}
            {state.models.map(p=><option key={p.provider} value={'api-'+p.provider}>{p.name} · API Key</option>)}
          </BrandSelect>
        </label>
        {api && <label><span><KeyRound size={14}/> API Key</span>
          <input type="password" className="ba-key" autoComplete="off" value={token} onChange={e=>key(e.target.value)}/>
        </label>}
        {shared ? <p>{access('inherit')}</p> : <>
          {!personal && <label>{tx('model')}<input className="ba-model" value={model} maxLength={120} onChange={e=>setModel(e.target.value)}/></label>}
          <p>{tx(personal?'personal':'api')} {!state.desktop && tx('desktop')}</p>
          <label className="ba-auto"><input type="checkbox" checked={auto} onChange={e=>change(e.target.checked)}/>{tx('auto')}</label>
        </>}
        <p>{tx('scope')}</p><p>{tx('consent')}</p>
        {state.employees.length>0 && <section className="ba-members">
          <strong>{tx('staff')} · {state.employees.length}</strong>
          {state.employees.map(p=><div className="ba-row" key={p.id}>
            {state.enabled && <input type="checkbox" aria-label={p.name} checked={checked.includes(p.id)} disabled={busy||checked.length>=8&&!checked.includes(p.id)}
              onChange={e=>check(e.target.checked?[...checked,p.id]:checked.filter(id=>id!==p.id))}/>}
            <Avatar person={p} size={30}/><div><strong>{p.name}</strong> <small>{rolePreset(p.role,lang).title}</small><p>{p.duty}</p></div>
            {state.enabled && <button className="rw-icon" aria-label={'@'+p.name} onClick={()=>{close();mention(p.name)}}><AtSign/></button>}
            <button className="rw-icon" aria-label={tx('retire')+' '+p.name} onClick={()=>void remove(p.id,p.name)}><Trash2/></button>
          </div>)}
          {state.enabled && <><p>{tx('explain')}</p>
            {!spaces.length ? <button className="rw-link" onClick={setupWorkspace}><Server size={15}/>{tx('host')}</button> :
              <div className="ba-link">
                <select value={ws} aria-label={tx('link')} onChange={e=>space(e.target.value)}>{spaces.map(w=>
                  <option key={w.id} value={w.id}>{snap.servers.find(h=>h.id===w.serverId)?.name} · {w.name}</option>)}</select>
                <BrandSelect brand={cliName(cli)} value={cli} aria-label="CLI" onChange={e=>command(e.target.value)}>
                  {['codex','claude','gemini'].map(x=><option key={x} value={x}>{cliName(x)}</option>)}
                </BrandSelect>
                <button className="rw-btn ba-promote" disabled={!checked.length||busy} onClick={()=>void assign()}>{tx('link')} {checked.length||''}</button>
              </div>}
          </>}
        </section>}
      </>}
    </fieldset>
    <footer className="rw-actions ba-footer">
      {(error||boss.error) && <p role="alert">{error||boss.error} <button className="rw-link" onClick={()=>boss.refresh()}>{t('common.refresh')}</button></p>}
      {state?.enabled||state?.unavailable ? <button className="rw-link ba-disable" disabled={busy} onClick={()=>void setup(true)}>{tx('disable')}</button> :
        <button className="rw-link" disabled={busy} onClick={()=>{boss.local(true);close()}}>{tx('note')}</button>}
      <button className="rw-btn rw-primary ba-enable" disabled={busy||!state||!!(api&&!token.trim())||!shared&&!personal&&!model.trim()} onClick={()=>void setup()}>
        {busy?<LoaderCircle className="rw-sending"/>:<Check/>}{shared && !state?.inherited ? access('useDefault') : tx('save')}
      </button>
    </footer>
  </Sheet>
}
