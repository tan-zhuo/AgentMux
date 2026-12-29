import { ArrowLeft, CheckCircle2, ChevronLeft, ChevronUp, Info, LoaderCircle, RefreshCw, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { accountCategories, accountPlatforms, platformMatches, useAccountRequest, type AccessPlatform, type AccountCategory } from '../../lib/accountSearch'
import { callWithSignal, errText } from '../../lib/api'
import type { LaunchState } from '../../lib/launch'
import { roomRead } from '../../lib/roomRefresh'
import { useT } from '../../store/useI18n'
import { BrandIcon } from '../BrandIcon'
import { apiServices, chatService, linkedPlatform, names, useScopes, type Chat, type Service } from './AccessScope'
import { AssistantAccess, type DefaultAssistant } from './AssistantAccess'
import { IntegrationAccess } from './IntegrationAccess'
import { useIntegrationText } from './integrationText'
import { PlatformAccess } from './PlatformAccess'
import { RailwayAccess, type RailwayGrant } from './RailwayAccess'
import { useAccountText } from './accountText'
import { useSetupText } from './setupText'
import type { Channels } from './useChannels'
import './accountAccess.css'

const coreService = (id:AccessPlatform): id is Service => Object.hasOwn(names,id)
const isChat = (id: Service): id is Chat => id in apiServices
type Grants = { assistant?: DefaultAssistant | null; launch?: LaunchState | null; railway?: RailwayGrant | null }

// Read only public projections. The all-hands book supplies the optimistic
// revision for automatic setup, not the grant's scope or the active chat.
function useGrants(attempt: number) {
  const [data, set] = useState<Grants>({})
  useEffect(() => {
    const owner = new AbortController()
    const read = <T,>(method: string, ...args: string[]) => roomRead(
      signal => callWithSignal<T>(signal, 'CloudService', method, ...args), owner.signal
    ).catch(() => null)
    set({})
    void read<DefaultAssistant>('DefaultAssistant').then(assistant => {
      if (!owner.signal.aborted) set(d => ({...d, assistant: assistant ?? null}))
    })
    void read<LaunchState>('LaunchOptions', 'all').then(launch => {
      if (!owner.signal.aborted) set(d => ({...d, launch: launch ?? null}))
    })
    void read<RailwayGrant>('RailwayAccess').then(railway => {
      if (!owner.signal.aborted) set(d => ({...d, railway: railway ?? null}))
    })
    return () => owner.abort()
  }, [attempt])
  return data
}

export function AccountAccess({ channels, onBack }: { channels: Channels; onBack: () => void }) {
  const t = useT(), tx = useAccountText(), su = useSetupText()
  const [attempt, reload] = useState(0)
  const [active, select] = useState<AccessPlatform>()
  const [query, search] = useState('')
  const [category, filter] = useState<AccountCategory|'all'>('all')
  const request = useAccountRequest(s=>s.pending)
  const it = useIntegrationText()
  const panel = useRef<HTMLDivElement>(null)
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [saved, notify] = useState<AccessPlatform>()
  const { assistant, launch, railway } = useGrants(attempt)
  const scopes = useScopes(channels)
  const grant = launch?.autoSetup
  const currentAI = chatService(assistant?.provider || '')
  const loading = assistant === undefined || launch === undefined || railway === undefined || !channels.loaded && !channels.error
  const unavailable = [assistant === null && tx('chat'), launch === null && tx('git'), railway === null && names.railway].filter(Boolean)
  const failed = unavailable.length > 0 || !!channels.error
  const expanded = useRef<HTMLDivElement>(null)
  const pending = useRef(false)

  useEffect(() => {
    if (!request || busy) return
    const platform = accountPlatforms.find(p=>p.id===request.platform)
    useAccountRequest.setState({pending:undefined})
    search(platform?.name ?? request.query)
    filter('all')
    warn('')
    notify(undefined)
    select(platform?.id)
    panel.current?.scrollTo(0,0)
  }, [request,busy])
  useEffect(() => {
    if (!active || !expanded.current) return
    const anchor = error ? expanded.current.querySelector('[role=alert]') : expanded.current.querySelector('.aa-row')
    anchor?.scrollIntoView({ block:'nearest' })
  }, [active,error])

  function show(service?: AccessPlatform) {
    if (pending.current) return
    warn('')
    notify(undefined)
    select(service === active ? undefined : service)
  }
  function refresh() {
    if (pending.current) return
    show()
    channels.retry()
    reload(n => n + 1)
  }
  async function run(fn: () => Promise<void>, secrets: string[] = []) {
    if (pending.current) return
    pending.current = true
    warn('')
    wait(true)
    try {
      await fn()
      select(undefined)
      notify(active)
      reload(n => n + 1)
    } catch (e) {
      const message = e instanceof TypeError ? tx('failed') : errText(e) || tx('failed')
      warn(secrets.reduce((msg, key) => key ? msg.replaceAll(key, '•••') : msg, message))
    } finally {
      pending.current = false
      wait(false)
    }
  }
  const form = { scopes, run, busy, close: () => show() }
  const keyName = { codex:'OpenAI API', claude:'Anthropic API', gemini:'Google AI API', deepseek:'DeepSeek API' }

  function row(id: Service) {
    const ai = isChat(id)
    const git = id === 'github' || id === 'gitlab'
    const independent = id === 'railway'
    const source = ai ? assistant : independent ? railway : launch
    const label = ai ? currentAI === id && assistant ? assistant.model || tx('personal') : ''
      : independent ? railway?.id && tx('railway') : linkedPlatform(grant, id)
    const target = ai ? assistant : independent ? railway : grant
    const missing = !!label && target && !scopes.valid(target)
    const needsGit = !ai && !git && !independent && (!grant || !scopes.valid(grant))
    const needsHost = (id === 'neon' || id === 'cloudflare') && !grant?.team
    const remoteCLI = ai && assistant?.provider === id && !assistant.desktop
    const hint = ai ? ((id === 'codex' || id === 'claude') && assistant?.desktop ? tx('personal')+' / ' : '') + keyName[id]
      : independent ? tx('railway') : git ? su('nameNote') : id === 'vercel' ? su('host') : id === 'neon' ? su('db') : su('dns')
    const next = ai ? !!currentAI : git && !!grant
    // Global search may target a dependent service before grants finish loading.
    const ready = !!source && (independent || !!assistant) && channels.loaded && !channels.error && !needsGit && !needsHost
    const open = active === id && ready
    const disabled = busy || !ready
    const action = label ? tx('manage') : next ? tx('switch') : tx('link')
    const stateText = source === null ? tx('unknown') : source === undefined ? t('common.loading') :
      needsGit && grant ? tx('restoreGit') : missing ? tx('missing') : remoteCLI ? tx('personal') + ' · CLI' :
      label ? scopes.label(target!) : needsGit ? tx('gitNeed') : needsHost ? tx('hostNeed') : ''
    return <div className="aa-entry" key={id} ref={open ? expanded : null} data-expanded={open}>
      <button type="button" className="aa-row" data-access={id} onClick={() => show(id)}
        aria-expanded={open} aria-controls={open ? 'aa-panel' : undefined} disabled={disabled}>
        <span className="aa-logo"><BrandIcon brand={id} size={26}/></span>
        <span className="aa-service">
          <strong>{names[id]}</strong>
          <small>{label ? (ai && assistant?.model ? tx('saved') : tx('enabled'))+' · '+label : hint}</small>
        </span>
        <span className="aa-state" data-connected={!!label} data-warning={!!missing || remoteCLI || source === null}>
          {label && !missing && !remoteCLI && <CheckCircle2 size={14}/>}{stateText}
        </span>
        <span className="aa-toggle">{open ? <ChevronUp size={17}/> : action}</span>
      </button>
      {saved === id && !loading && source && <div className="aa-saved" role="status"><CheckCircle2 size={14}/>{tx('updated')}</div>}
      {open && <div id="aa-panel" aria-busy={busy}>
        {ai ? assistant && <AssistantAccess {...form} service={id} state={assistant}/> :
          independent ? railway && <RailwayAccess {...form} state={railway}/> :
          launch && <PlatformAccess {...form} service={id} state={launch}/>}
        {error && <div className="aa-issue" role="alert"><span>{error}</span>
          <button type="button" className="am-button" onClick={refresh}>{t('common.refresh')}</button>
        </div>}
      </div>}
    </div>
  }

  function categoryName(key: AccountCategory|'all') {
    return key==='chat'||key==='git'||key==='extras' ? tx(key) : it(key)
  }
  const entries = accountPlatforms.filter(p=> {
    const detail = coreService(p.id) ? '' : it(p.id)
    return (category==='all'||p.category===category) &&
      platformMatches(query,p.name,p.id,p.keywords,categoryName(p.category),detail,coreService(p.id)?'':'plugin 插件 外掛 '+it('room'))
  })
  function serviceRow({id,name}:typeof accountPlatforms[number]) {
    if(coreService(id)) return row(id)
    const open = active===id
    const gateway = id==='penpot'||id==='framer'
    const rest = id==='figma'||id==='v0'||id==='replicate'||id==='huggingface'
    return <div key={id} className="aa-entry" ref={open ? expanded : null} data-expanded={open}>
      <button type="button" className="aa-row" data-access={id} aria-expanded={open}
        aria-controls={open ? 'aa-panel' : undefined} disabled={busy} onClick={()=>show(id)}>
        <span className="aa-logo"><BrandIcon brand={id==='github-mcp'?'github':id} size={26}/></span>
        <span className="aa-service"><strong>{name}</strong><small>{it(id)}</small></span>
        <span className="aa-state">{gateway ? it('gateway') : (rest?'REST':'MCP')+' · '+it('room')}</span>
        <span className="aa-toggle">{open ? <ChevronUp size={17}/> : tx('manage')}</span>
      </button>
      {open && <div id="aa-panel"><IntegrationAccess platform={id} channels={channels} busy={busy} wait={wait}/></div>}
    </div>
  }
  function apply(next:string,kind:AccountCategory|'all') {
    if(busy) return
    show()
    search(next)
    filter(kind)
    panel.current?.scrollTo(0,0)
  }
  return <section className="aa-access" aria-label={tx('title')}>
    <header>
      <button className="am-icon-btn aa-back" aria-label={t('team.back')} onClick={onBack} disabled={busy}><ArrowLeft size={20}/><ChevronLeft size={24}/></button>
      <h1>{tx('title')}</h1>
      <button className="am-icon-btn aa-refresh" aria-label={t('common.refresh')} title={t('common.refresh')}
        onClick={refresh} disabled={busy || !!loading && !failed}>
        {loading && !failed ? <LoaderCircle className="aa-spin" size={18}/> : <RefreshCw size={17}/>}
      </button>
    </header>
    <div className="aa-tools">
      <div className="aa-search">
        <Search size={17}/>
        <input type="search" disabled={busy} value={query} placeholder={it('search')} aria-label={it('search')}
          maxLength={150} autoComplete="off" onChange={e=>apply(e.target.value,category)}
          onKeyDown={e=>{ if(e.key==='Escape'&&query) {e.preventDefault();e.stopPropagation();apply('',category)} }}/>
        {query && <button type="button" disabled={busy} aria-label={it('reset')} onClick={()=>apply('',category)}><X size={16}/></button>}
      </div>
      <div className="aa-filters" role="group" aria-label={it('filters')}>
        {(['all',...accountCategories] as const).map(key=><button key={key} data-category={key} type="button"
          disabled={busy} aria-pressed={category===key} onClick={()=>apply(query,key)}>{categoryName(key)}</button>)}
      </div>
    </div>
    <div className="aa-scroll" ref={panel}>
      <div className="aa-content">
        <p className="aa-intro">{tx('intro')}</p>
        {failed && <div className="aa-issue" role="alert">
          <span>{channels.error ? tx('directory') : tx('error')+' · '+unavailable.join(' / ')}</span>
          <button className="am-button" type="button" disabled={busy} onClick={refresh}>{t('common.retry')}</button>
        </div>}
        {!entries.length && <div className="aa-empty" role="status">
          <p>{it('noMatch')}</p><button className="rw-link" type="button" onClick={()=>apply('','all')}>{it('reset')}</button>
        </div>}
        {accountCategories.map(key=>{
          const matches = entries.filter(p=>p.category===key)
          if(!matches.length) return null
          return <section key={key}>
            <div className="aa-heading"><h2>{categoryName(key)}</h2>
              <span>{key==='chat'||key==='git'||key==='extras' ? tx(`${key}Hint`) : it('room')}</span>
            </div>
            <div className="aa-list">{matches.map(serviceRow)}</div>
          </section>
        })}
        <p className="aa-note"><Info size={15}/>{tx('keepLinks')}</p>
      </div>
    </div>
  </section>
}
