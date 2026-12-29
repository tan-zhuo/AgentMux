import { Browser } from '@wailsio/runtime'
import { Check, ChevronLeft, ChevronRight, CircleCheck, Cloud, Copy, ExternalLink, Fingerprint, KeyRound, LoaderCircle, LogIn, RefreshCw, ShieldCheck, Unlink } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errText, isDesktop } from '../../lib/api'
import { cloudAccounts as api, type CloudAccount, type CloudEnvironments, type CloudIdentity, type CloudInput, type CloudState, type PersonalProvider, type Provider } from '../../lib/cloudAccounts'
import { copyText } from '../../lib/clipboard'
import type { Person, RoomGroup } from '../../lib/rooms'
import { useFmt, useT } from '../../store/useI18n'
import { confirmAction } from '../../store/useConfirm'
import { BrandIcon } from '../BrandIcon'
import { cloudStatus, useCloudText } from './cloudText'
import { useProjectText } from './projectTeamText'
import './cloudAccounts.css'

const providers = {
  codex: ['ChatGPT · Codex', 'https://chatgpt.com/codex/settings/environments'],
  claude: ['Claude Code', 'https://claude.ai/code'],
  openai: ['OpenAI', 'https://platform.openai.com/'],
  anthropic: ['Anthropic', 'https://platform.claude.com/'],
} as const
const channels = { personal: ['codex','claude'], api: ['openai','anthropic'] } as const
const personal = (id: Provider): id is PersonalProvider => id==='codex' || id==='claude'
const dependencies = ['python','npm','system'] as const
const examples = { python:'requests==2.32.5', npm:'typescript@5.8.3', system:'jq' }
const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean)

type Props = {
  group: RoomGroup
  people: Person[]
  busy: boolean
  wait: (value: boolean) => void
  changed: boolean
  mark: (value: boolean) => void
  leave: (next: () => void) => void
}

function ProviderIcon({id}: {id: Provider}) {
  return <span className="ca-icon"><BrandIcon brand={id} size={24} fallback={Cloud}/></span>
}

// Every target is a constant provider page, except an allowlisted task ID.
function OfficialLink({id, task}: {id: Provider; task?: string}) {
  const tx = useCloudText()
  const href = task ? 'https://chatgpt.com/codex/tasks/' + task : providers[id][1]
  return <a className="rw-link ca-official" target="_blank" rel="noopener noreferrer" href={href}
    onClick={e => { if (isDesktop) { e.preventDefault(); void Browser.OpenURL(href) } }}>
    {task ?? tx('website')}<ExternalLink size={13}/>
  </a>
}

function Commands({provider}: {provider: PersonalProvider}) {
  const tx = useCloudText()
  const t = useT()
  const [copied, setCopied] = useState('')
  const [failed, setFailed] = useState(false)
  const commands = provider==='codex' ? ['npm install -g @openai/codex','codex login'] :
    ['npm install -g @anthropic-ai/claude-code','claude auth login']
  return <details className="ca-commands">
    <summary>{tx('commands')}</summary>
    <p className="rw-note">{tx('cliNote')}</p>
    {commands.map(s => <div key={s}>
      <code>{s}</code>
      <button className="rw-icon" aria-label={t('common.copy')+' '+s} onClick={async () => {
        const ok = await copyText(s)
        setCopied(ok?s:'')
        setFailed(!ok)
      }}>{copied===s?<Check/>:<Copy/>}</button>
    </div>)}
    {failed && <p role="alert">{t('term.copyFailed')}</p>}
  </details>
}

function Account({account:a, people, desktop, action}: {
  account: CloudAccount; people: Person[]; desktop: boolean
  action: (event:'boot'|'refresh'|'disconnect', account: CloudAccount) => void
}) {
  const tx = useCloudText()
  const fmt = useFmt()
  const t = useT()
  const local = personal(a.provider)
  const editable = desktop || !local
  const task = a.provider==='codex' && a.mode==='codex-env' && !!a.environmentId
  const canStart = task && a.status==='linked' && !a.taskId && editable && !a.projectMismatch
  const member = people.find(p=>p.id===a.agentId)
  const tone = ['linked','ready','configured','connected','task-ready','task-applied'].includes(a.status) ? 'good' :
    ['pending','submitted','task-pending'].includes(a.status) ? 'active' : 'attention'
  return <article className="ca-entry" data-provider={a.provider}>
    <div className="ca-row">
      <ProviderIcon id={a.provider}/>
      <div className="ca-main"><strong>{a.name}</strong>
        <small>{[providers[a.provider][0],tx(local?'personal':'api'),a.label].filter(Boolean).join(' · ')}</small>
      </div>
      <span className="ca-status" data-tone={tone}>{cloudStatus(a.status,tx)}</span>
    </div>
    <dl className="ca-info">
      <div><dt>{tx('member')}</dt><dd>{a.agentId ? member?.name ?? tx('gone') : tx('none')}</dd></div>
      {a.environmentId && <div><dt>{tx('envId')}</dt><dd>{a.environmentId}</dd></div>}
      {a.repository && <div><dt>{tx('repository')}</dt><dd>{a.repository}</dd></div>}
      {a.branch && <div><dt>{tx('branch')}</dt><dd>{a.branch}</dd></div>}
      {a.taskId && <div className="ca-task"><dt>{tx('task')}</dt><dd>
        {a.provider==='codex' && /^[A-Za-z0-9_-]+$/.test(a.taskId)? <OfficialLink id={a.provider} task={a.taskId}/> : a.taskId}
      </dd></div>}
    </dl>
    {a.projectMismatch ? <p className="ca-warning">{tx('mismatch')}</p> :
      a.status==='unknown' ? <p className="ca-warning">{tx('retry')}</p> :
      local && !task && <p className="rw-note">{tx('guidance')}</p>}
    <div className="ca-row ca-actions">
      <OfficialLink id={a.provider}/>
      {a.checkedAt>0 && <small>{tx('checked')} · {fmt.dateTime(a.checkedAt)}</small>}
      {editable && <div className="ca-buttons">
        <button className="rw-link ca-disconnect" onClick={()=>action('disconnect',a)}><Unlink size={14}/>{tx('disconnect')}</button>
        {!a.projectMismatch && a.status!=='unknown' && <button className="rw-btn ca-refresh" onClick={()=>action('refresh',a)}><RefreshCw/>{t('common.refresh')}</button>}
        {canStart && <button className="rw-btn rw-primary ca-boot" onClick={()=>action('boot',a)}><Cloud/>{tx('boot')}</button>}
      </div>}
    </div>
  </article>
}

function LinkForm({group,people,provider,revision,wait,busy,mark,done,uncertain}: Pick<Props,'group'|'people'|'wait'|'busy'|'mark'> & {
  provider: Provider; revision: number; done: (state: CloudState) => void; uncertain: (message: string) => void
}) {
  const tx = useCloudText()
  const [input, edit] = useState<CloudInput>({provider, name: providers[provider][0], agentId:'', environmentId:'', repository:'', branch:'', identity:''})
  const [key,setKey] = useState('')
  const [identity,setIdentity] = useState<CloudIdentity>()
  const [envs,loaded] = useState<CloudEnvironments>()
  const [create,setCreate] = useState(false)
  const [envName,rename] = useState('')
  const [deps,update] = useState({python:'',npm:'',system:''})
  const [error,warn] = useState('')
  const [waiting,login] = useState(false)
  const local = personal(provider)
  const checks = !!identity?.signedIn && !!identity.identity
  const packages = {python:lines(deps.python),npm:lines(deps.npm),system:lines(deps.system)}
  const tooMany = dependencies.some(d=>packages[d].length>32)
  const ready = !!input.name.trim() && (local ? checks :
    !!key.trim() && (create ? !!envName.trim() && !tooMany : !!input.environmentId))
  const members = people.filter(p=>!p.agent.archived && (!group.projectId || p.project.id===group.projectId))
  function patch(next: Partial<CloudInput>) {
    mark(true)
    warn('')
    edit({...input,...next})
  }
  async function inspect(signIn:boolean) {
    if (!personal(provider)) return
    wait(true)
    login(signIn)
    setIdentity(undefined)
    warn('')
    try { setIdentity(await (signIn?api.login(provider):api.inspect(provider))) }
    catch(e) { warn(errText(e)) }
    finally { login(false); wait(false) }
  }
  function safeMessage(e:unknown) {
    const message = errText(e)
    return key.trim()?message.replaceAll(key.trim(),'•••'):message
  }
  async function discover() {
    if (personal(provider)) return
    wait(true)
    warn('')
    loaded(undefined)
    edit({...input,environmentId:''})
    try { loaded(await api.discover(provider,key.trim())) }
    catch(e) { warn(safeMessage(e)) }
    finally { wait(false) }
  }
  async function submit() {
    if (!ready || busy) return
    const spec = { name:envName.trim(), ...packages }
    const data = {...input, name:input.name.trim(), branch:input.branch.trim(), repository:input.repository.trim(),
      environmentId:create ? '' : input.environmentId.trim(), identity:identity?.identity ?? ''}
    if (create && !personal(provider) && !await confirmAction({
      title:tx('provision'),message:tx('billing'),tone:'warning',confirmLabel:tx('provision'),
      points:[group.name+' · '+providers[provider][0]+' · '+spec.name,tx(provider),
        ...dependencies.filter(k=>spec[k].length).map(k=>k+' · '+spec[k].join(', ')),tx('cost')],
    })) return
    wait(true)
    warn('')
    try {
      const state = create ? await api.provision(group.id, revision, data, key.trim(), spec) :
        await api.connect(group.id, revision, data, local?'':key.trim())
      done(state)
    } catch(e) {
      if (create && /request outcome unknown|created, reconnect by ID/i.test(errText(e))) uncertain(safeMessage(e)+' '+tx('retry'))
      else warn(safeMessage(e))
    } finally {wait(false)}
  }
  return <>
    <div className="ca-row ca-form-title"><ProviderIcon id={provider}/>
      <div className="ca-main"><strong>{providers[provider][0]}</strong><small>{tx(local?'personal':'api')}</small></div>
      <OfficialLink id={provider}/>
    </div>
    {local ? <section className="ca-step">
      <h3><span>1</span>{tx('identity')}</h3>
      <p className="rw-note">{tx('personalHelp')}</p>
      <div className="ca-buttons">
        <button className="rw-btn ca-check" onClick={()=>void inspect(false)}><Fingerprint/>{tx('check')}</button>
        <button className="rw-btn ca-login" disabled={identity?.installed===false} onClick={()=>void inspect(true)}><LogIn/>{tx('login')}</button>
      </div>
      {waiting ? <p role="status">{tx('waiting')}</p> : identity && <p role="status" className={checks?'ca-ok':'ca-warning'}>
        {checks && <CircleCheck size={15}/>}
        {checks ? [tx('signedIn'),identity.label].filter(Boolean).join(' · ') : tx(identity.installed?'signed-out':'missing')}
      </p>}
      <Commands provider={provider}/>
    </section> : <section className="ca-step">
      <h3><span>1</span>{tx('environment')}</h3>
      <p className="ca-warning">{tx('billing')} {tx(provider)}</p>
      <label className="ca-field">{tx('key')}
        <input className="ca-key" type="password" autoComplete="new-password" maxLength={4096} spellCheck={false} value={key}
          onChange={e=>{setKey(e.target.value);loaded(undefined);patch({environmentId:''})}}/>
      </label>
      <div className="ca-buttons">
        <button className="rw-btn ca-existing" aria-pressed={!create} onClick={()=>setCreate(false)}>{tx('existing')}</button>
        <button className="rw-btn ca-new" aria-pressed={create} onClick={()=>setCreate(true)}>{tx('create')}</button>
      </div>
      {create ? <>
        <label className="ca-field">{tx('createName')}
          <input className="ca-env-name" maxLength={64} value={envName} onChange={e=>{rename(e.target.value);mark(true)}}/>
        </label>
        <details className="ca-deps">
          <summary>{tx('packages')}</summary>
          <p className={tooMany?'ca-warning':'rw-note'}>{tx('syntax')}</p>
          <div className="ca-grid">{dependencies.map(d=><label className="ca-field" key={d}>
            <span className="ca-package">{d !== 'system' && <BrandIcon brand={d} size={16}/>}{d}</span>
            <textarea className={'ca-'+d} rows={3} value={deps[d]} placeholder={examples[d]} spellCheck={false}
              onChange={e=>{update({...deps,[d]:e.target.value});mark(true)}}/>
          </label>)}</div>
        </details>
      </> : <div className="ca-row">
        <button className="rw-link ca-discover" disabled={!key.trim()} onClick={()=>void discover()}><RefreshCw size={14}/>{tx('list')}</button>
        {envs && (envs.items?.length ? <label className="ca-field ca-main">{tx('environment')}
          <select className="ca-env-id" value={input.environmentId} onChange={e=>patch({environmentId:e.target.value})}>
            <option disabled value="">{tx('existing')}</option>
            {envs.items.map(e=><option key={e.id} value={e.id}>{[e.name,e.id,cloudStatus(e.status,tx)].filter(Boolean).join(' · ')}</option>)}
          </select>
        </label> : <p className="rw-note">{tx('empty')}</p>)}
        {envs?.hasMore && <p className="rw-note">{tx('more')}</p>}
        <label className="ca-field ca-wide">{tx('envId')}
          <input className="ca-manual-id" value={input.environmentId} maxLength={192} spellCheck={false}
            placeholder={tx('manual')} onChange={e=>patch({environmentId:e.target.value.trim()})}/>
        </label>
      </div>}
    </section>}
    <section className="ca-step">
      <h3><span>2</span>{tx('binding')} · {group.name}</h3>
      <p className="rw-note">{tx('note')}</p>
      <div className="ca-grid">
        <label className="ca-field">{tx('name')}<input className="ca-name" value={input.name} maxLength={64} onChange={e=>patch({name:e.target.value})}/></label>
        <label className="ca-field">{tx('member')}
          <select className="ca-agent" value={input.agentId} onChange={e=>patch({agentId:e.target.value})}>
            <option value="">{tx('none')}</option>
            {members.map(p=><option key={p.id} value={p.id}>{p.name} · {p.host.name}</option>)}
          </select>
        </label>
        {local && <label className="ca-field ca-wide">{tx('envId')}
          <input className="ca-env-id" value={input.environmentId} spellCheck={false} placeholder={tx('optional')} onChange={e=>patch({environmentId:e.target.value})}/>
          <small>{tx('personalEnv')} {identity?.cloudMode==='codex-env' && tx('verifyEnv')}</small>
        </label>}
        <label className="ca-field">{tx('repository')}<input className="ca-repo" value={input.repository} placeholder="owner/repo" spellCheck={false} onChange={e=>patch({repository:e.target.value})}/></label>
        <label className="ca-field">{tx('branch')}<input className="ca-branch" value={input.branch} placeholder={provider==='codex'?'main':tx('optional')} spellCheck={false} onChange={e=>patch({branch:e.target.value})}/></label>
      </div>
    </section>
    <div className="ca-row ca-finish">
      {error ? <p role="alert">{error}</p> : local && identity?.cloudMode!=='codex-env' && <small>{tx('guidance')}</small>}
      <button className="rw-btn rw-primary ca-connect" disabled={!ready} onClick={()=>void submit()}><Check/>{tx(create?'provision':'link')}</button>
    </div>
  </>
}

export function CloudAccounts({group,people,busy,wait,changed,mark,leave}: Props) {
  const t = useT()
  const tx = useCloudText()
  const team = useProjectText()
  const [state, update] = useState<CloudState>()
  const [attempt, reload] = useState(0)
  const [error,warn] = useState('')
  const [notice,notify] = useState('')
  const [channel,choose] = useState<keyof typeof channels>('personal')
  const [provider,select] = useState<Provider>()
  useEffect(()=>{
    let live = true
    void api.list(group.id).then(value=>{if(live) update(value)},e=>{if(live) warn(errText(e))})
    return ()=>{live=false}
  },[group.id,attempt])
  function retry(message='') {
    warn(message)
    notify('')
    select(undefined)
    mark(false)
    update(undefined)
    reload(n=>n+1)
  }
  function done(next:CloudState) {
    warn('')
    update(next)
    notify(tx('saved'))
    mark(false)
    select(undefined)
  }
  async function act(event:'boot'|'refresh'|'disconnect',a:CloudAccount) {
    if (!state || busy || changed) return
    if (event!=='refresh' && !await confirmAction({
      title:tx(event),message:tx(event==='boot'?'bootHelp':'disconnectHelp'),confirmLabel:tx(event),tone:'warning',
      points:[group.name+' · '+a.name,providers[a.provider][0],a.environmentId,event==='boot'?a.branch||'main':''].filter(Boolean),
    })) return
    wait(true)
    warn('')
    notify('')
    try {
      const next = await api[event](group.id,state.revision,a.id)
      update(next)
      if (event==='disconnect') notify(tx('removed'))
    } catch(e) {
      if (event==='boot') retry(errText(e)+' '+tx('retry'))
      else warn(errText(e))
    } finally {wait(false)}
  }
  return <div className="rw-scroll pt-content ca-root" key={provider ?? 'home'} aria-busy={busy}>
    <div className="ca-row ca-head">
      {provider ? <button className="rw-link ca-back" disabled={busy} onClick={()=>leave(()=>select(undefined))}>
        <ChevronLeft size={15}/>{tx('back')}</button> : <h3>{tx('add')}</h3>}
      {busy && <LoaderCircle className="ca-spinner" size={17}/>}
      {!provider && <button className="rw-icon ca-reload" disabled={busy || !state && !error} aria-label={t('common.refresh')} onClick={()=>retry()}>
        <RefreshCw/></button>}
    </div>
    {changed && <p role="alert">{team('stale')}</p>}
    {error && <p role="alert">{error} <button className="rw-link" disabled={busy} onClick={()=>retry()}>{t('common.retry')}</button></p>}
    {notice && <p role="status" className="ca-ok">{notice}</p>}
    {!state ? !error && <p>{t('common.loading')}</p> :
      <fieldset disabled={busy||changed}>
        {provider ? <LinkForm group={group} people={people} wait={wait} mark={mark} busy={busy} provider={provider} revision={state.revision}
          done={done} uncertain={retry}/> : <>
          <div className="ca-channels">
            {(['personal','api'] as const).map(id=><button key={id} data-channel={id} className="ca-channel"
              aria-pressed={id===channel} onClick={()=>choose(id)}>
              {id==='personal'?<Fingerprint size={16}/>:<KeyRound size={16}/>}{tx(id)}
            </button>)}
          </div>
          <p className="ca-hint"><ShieldCheck size={17}/>{tx(channel==='api'?'billing':state.desktop?'personalHelp':'desktop')}</p>
          <div className="ca-grid">
            {channels[channel].map(id=><button className="ca-provider" key={id} data-provider={id}
              disabled={personal(id) && !state.desktop} onClick={()=>{notify('');warn('');select(id)}}>
              <ProviderIcon id={id}/><span className="ca-main"><strong>{providers[id][0]}</strong>
                <small>{personal(id)?tx('identity'):tx('environment')}</small></span><ChevronRight size={17}/>
            </button>)}
          </div>
          {!!state.accounts?.length && <section className="ca-accounts">
            <h3>{tx('accounts')} <small>{state.accounts.length}</small></h3>
            {state.accounts.map(a=><Account key={a.id} account={a} people={people} desktop={state.desktop} action={act}/>)}
          </section>}
        </>}
      </fieldset>}
  </div>
}
