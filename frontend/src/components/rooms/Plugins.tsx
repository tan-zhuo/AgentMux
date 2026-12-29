import {
  Bot, Cable, Check, ChevronLeft, ChevronRight, Copy, ExternalLink,
  KeyRound, MessageSquarePlus, Plus, RefreshCw, ShieldCheck, Trash2, Wrench,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { errText } from '../../lib/api'
import { copyText } from '../../lib/clipboard'
import { itRoles, rolePreset, type ITRole } from '../../lib/itRoles'
import { createConnection, plugins, type PluginConnection, type PluginPreset, type PluginState, type PluginTool } from '../../lib/plugins'
import type { Person, RoomGroup } from '../../lib/rooms'
import { employeeCode } from '../../lib/staff'
import { confirmAction } from '../../store/useConfirm'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { BrandIcon } from '../BrandIcon'
import { Avatar } from './RoomParts'
import { useIntegrationText } from './integrationText'
import { usePluginText } from './pluginText'
import { useProjectText } from './projectTeamText'
import './plugins.css'

interface Context {
  group: RoomGroup
  people: Person[]
  busy: boolean
  wait: (pending: boolean) => void
}
interface Selection {
  preset: PluginPreset
  connection: PluginConnection
  mode: 'edit' | 'run'
}
type FormProps = Context & Selection & { revision: number }

function authorized(group: RoomGroup, people: Person[], roles: ITRole[]) {
  const ids = new Set(roles.flatMap(role => group.roles?.[role] ?? []))
  return people.filter(p => ids.has(p.id) && (!group.projectId || p.project.id === group.projectId))
}

function Provider({ preset }: { preset: PluginPreset }) {
  return <span className="pl-symbol" data-protocol={preset.protocol}>
    <BrandIcon brand={preset.kind} size={22} fallback={preset.protocol === 'ai' ? Bot : Cable}/>
  </span>
}

function Catalog({ data, group, people, select }: Pick<Context,'group'|'people'> & {
  data: PluginState; select: (item: Selection) => void
}) {
  const tx = usePluginText()
  const t = useT()
  const fmt = useFmt()
  const lang = useI18n(s => s.lang)
  const { connections = [], presets = [], history = [] } = data
  const full = connections?.length >= 24
  return <>
    <p className="rw-note pl-scope"><ShieldCheck size={16}/>{tx('scope')}</p>
    {!!connections?.length && <section className="pl-section">
      <h3>{tx('connected')} <small>{connections.length} / 24</small></h3>
      {connections.map(connection => {
        const preset = presets.find(p => p.kind === connection.kind)
        if (!preset) return null
        const members = authorized(group, people, connection.roles ?? [])
        return <article key={connection.id} className="pl-connection" data-kind={connection.kind}>
          <Provider preset={preset}/>
          <div className="pl-summary">
            <div><strong>{connection.name}</strong><small data-ok={connection.enabled}>{tx(connection.enabled ? 'enabled' : 'disabled')}</small></div>
            <small>{connection.model || connection.endpoint}</small>
            <small>{(connection.roles ?? []).map(r => rolePreset(r, lang).title).join(' · ')}</small>
            {connection.enabled && !members.length && <small className="pl-risk">{tx('noMember')}</small>}
          </div>
          <div className="pl-commands">
            <button className="rw-btn pl-edit" onClick={() => select({preset, connection, mode:'edit'})}>{tx('edit')}</button>
            <button className="rw-btn rw-primary pl-open" disabled={!connection.enabled || !members.length || !connection.tools?.length}
              onClick={() => select({preset, connection, mode:'run'})}>{tx('open')}<ChevronRight/></button>
          </div>
        </article>
      })}
    </section>}
    <section className="pl-section">
      <h3>{tx('add')} {full && <small>24 / 24</small>}</h3>
      <div className="pl-catalog">
        {presets.map(preset => <button key={preset.kind} disabled={full} className="pl-preset" data-kind={preset.kind}
          onClick={() => select({preset,connection:createConnection(preset),mode:'edit'})}>
          <Provider preset={preset}/>
          <span><strong>{preset.name}</strong><small>{preset.protocol.toUpperCase()} · {preset.model || preset.endpoint || 'HTTPS'}</small></span>
          <Plus size={16}/>
        </button>)}
      </div>
    </section>
    {!!history?.length && <details className="pl-history">
      <summary>{tx('history')} · {history.length}</summary>
      {history.map((entry, i) => <div key={i}>
        <time>{fmt.dateTime(entry.at)}</time>
        <span>{[entry.action==='run' ? tx('run') : t(entry.action==='save' ? 'common.save' : 'common.delete'),
          entry.name, entry.tool, people.find(p => p.id === entry.agentId)?.name ?? entry.agentId].filter(Boolean).join(' · ')}</span>
        <small data-ok={entry.ok}>{tx(entry.ok ? 'success' : 'failure')}</small>
      </div>)}
    </details>}
  </>
}

function toggle<T>(items: T[], value: T) {
  return items.includes(value) ? items.filter(i => i !== value) : [...items, value]
}

function ToolInfo({ tool }: {tool: PluginTool}) {
  const tx = usePluginText()
  return <>
    {tool.description && <p className="rw-note">{tool.description}</p>}
    {tool.schema && <details><summary>{tx('schema')}</summary><pre>{JSON.stringify(tool.schema, null, 2)}</pre></details>}
  </>
}

function toolLabel(name: string, ai: boolean, tx: ReturnType<typeof usePluginText>) {
  return ai && (name === 'summarize' || name === 'translate' || name === 'review') ? tx(name) + ' · ' + name : name
}

export function PluginEditor({ group, people, revision, preset, connection, busy, wait, done }: FormProps & {
  done: (data: PluginState, notice: 'saved'|'deleted') => void
}) {
  const t = useT()
  const tx = usePluginText()
  const lang = useI18n(s => s.lang)
  const [draft, edit] = useState({...connection, roles:connection.roles ?? [], tools:connection.tools ?? []})
  const [secret, setSecret] = useState('')
  const [discovered, setDiscovered] = useState<PluginTool[]>()
  const [error, warn] = useState('')
  const ai = preset.protocol === 'ai'
  const it = useIntegrationText()
  const rest = preset.protocol === 'rest'
  const gateway = preset.kind === 'penpot' || preset.kind === 'framer'
  const newEndpoint = connection.hasKey && draft.endpoint !== connection.endpoint
  const required = newEndpoint || (preset.needsKey && !connection.hasKey)
  const invalidModel = ai && !/^[A-Za-z0-9._:-]{1,120}$/.test(draft.model)
  const valid = draft.name.trim() && /^https:\/\//i.test(draft.endpoint) && (!required || secret.trim()) && !invalidModel
  const missing = draft.enabled && (!draft.roles.length || !draft.tools.length)
  const originalTools = !secret && draft.endpoint===connection.endpoint && draft.model===connection.model
  const names = discovered ? discovered.map(tool => tool.name) : originalTools ? connection.tools ?? [] : []
  function patch(change: Partial<PluginConnection>, reset = false) {
    warn('')
    if (reset) setDiscovered(undefined)
    edit({...draft, ...change, tools:reset ? [] : change.tools ?? draft.tools})
  }
  async function apply(action: 'probe'|'save'|'delete') {
    if (action === 'delete' && !await confirmAction({
      title: tx('remove'), message: connection.name + ' · ' + connection.endpoint,
      points:[tx('removeHelp')], tone:'danger', confirmLabel:t('common.delete'),
    })) return
    warn('')
    wait(true)
    try {
      if (action === 'delete') {
        done(await plugins.remove(group.id, revision, connection.id), 'deleted')
      } else if (action === 'save') {
        done(await plugins.save(group.id, revision, draft, secret.trim()), 'saved')
      } else {
        const tools = await plugins.probe(group.id, revision, draft, secret.trim()) ?? []
        setDiscovered(tools)
        edit({...draft, tools:draft.tools.filter(name => tools.some(tool => tool.name===name))})
      }
    } catch(e) {
      const message = errText(e)
      warn(secret.trim() ? message.replaceAll(secret.trim(), '•••') : message)
    } finally { wait(false) }
  }
  return <>
    {rest && <p className="rw-note">{it(preset.kind === 'figma' ? 'authFigma' : preset.kind === 'v0' ? 'authV0' : preset.kind === 'replicate' ? 'authReplicate' : 'authHub')}</p>}
    {gateway && <p className="pl-risk">{it('gatewayHelp')}</p>}
    {connection.id && !connection.enabled && <p className="rw-note">{tx('project')}</p>}
    <section className="pl-fields">
      <label>{tx('name')}<input className="pl-name" maxLength={64} value={draft.name} onChange={e => patch({name:e.target.value})}/></label>
      {ai && <label>{tx('model')}<input className="pl-model" maxLength={120} value={draft.model} spellCheck={false}
        aria-invalid={invalidModel} onChange={e => patch({model:e.target.value}, true)}/></label>}
      {invalidModel && <p className="pl-wide pl-risk">{tx('badModel')}</p>}
      <label className={ai ? 'pl-wide' : ''}>{tx('endpoint')}
        <input className="pl-endpoint" type="url" placeholder="https://" spellCheck={false} autoComplete="off" readOnly={!!preset.endpoint}
          value={draft.endpoint} onChange={e => { setSecret(''); patch({endpoint:e.target.value},true) }}/>
      </label>
      {!preset.endpoint && <p className="pl-wide rw-note">{tx('https')}</p>}
      <label className="pl-wide"><span><KeyRound size={14}/>{tx('key')}</span>
        <input className="pl-key" type="password" value={secret} autoComplete="new-password" spellCheck={false} maxLength={4096}
          placeholder={tx(required ? 'required' : connection.hasKey ? 'keep' : 'optional')}
          onChange={e => { setSecret(e.target.value); patch({}, true) }}/>
      </label>
      {newEndpoint && <p className="pl-wide pl-risk">{tx('newKey')}</p>}
    </section>
    <section className="pl-section">
      <h3>{tx('roles')} <small>{tx('rolesHelp')}</small></h3>
      <div className="pl-roles">{itRoles.map(role => {
        const members = authorized(group, people, [role])
        const names = members.map(p => p.name).join(' · ') || tx('empty')
        return <label key={role}>
          <input type="checkbox" className="pl-role" data-role={role} checked={draft.roles.includes(role)}
            onChange={() => patch({roles:toggle(draft.roles, role)})}/>
          <span>{rolePreset(role,lang).title}<small title={names}>{names}</small></span>
        </label>
      })}</div>
    </section>
    <section className="pl-section">
      <div className="pl-bar">
        <h3>{tx('tools')} <small>{draft.tools.length} / 64</small></h3>
        <button className="rw-btn pl-probe" disabled={!valid} onClick={() => void apply('probe')}><Wrench/>{tx('probe')}</button>
      </div>
      <p className="rw-note">{rest ? it('probe') : tx(ai ? 'probeAI' : 'probeHelp')}</p>
      {preset.protocol === 'mcp' && <p className="pl-risk">{tx('write')}</p>}
      {rest && (preset.kind==='v0'||preset.kind==='replicate') && <p className="pl-risk">{it('cost')}</p>}
      {discovered && !names.length && <p role="status">{tx('noTools')}</p>}
      {!!names.length && <div className="pl-tools">{names.map((name,i) => {
        const tool = discovered?.[i]
        const paid = rest && name.startsWith('generate_')
        const readOnly = rest ? !paid : tool?.readOnly
        const selected = draft.tools.includes(name)
        return <div key={name}><label>
          <input type="checkbox" className="pl-tool" data-tool={name} checked={selected}
            disabled={!selected && draft.tools.length>=64} onChange={() => patch({tools:toggle(draft.tools,name)})}/>
          <strong>{toolLabel(name,ai,tx)}</strong>
          {!ai && <small className={readOnly ? '' : 'pl-risk'}>{paid ? it('billable') : tx(readOnly ? 'readOnly' : 'mayWrite')}</small>}
        </label>
        {tool && <ToolInfo tool={tool}/>}</div>
      })}</div>}
    </section>
    {missing && <p className="rw-note">{tx('choose')}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="pl-end">
      {connection.id && <button className="rw-link pl-delete" onClick={() => void apply('delete')}><Trash2 size={15}/>{t('common.delete')}</button>}
      <label><input type="checkbox" className="pl-enabled" checked={draft.enabled} onChange={e => patch({enabled:e.target.checked})}/>{tx('enabled')}</label>
      <button className="rw-btn rw-primary pl-save" disabled={!valid || missing} onClick={() => void apply('save')}>
        {busy ? t('common.loading') : t('common.save')}</button>
    </div>
  </>
}

function Preview({ output, insert }: {output: string; insert: (text:string) => void}) {
  const tx = usePluginText()
  const t = useT()
  const [copied, mark] = useState<boolean>()
  const [error, warn] = useState('')
  if (!output) return <p role="status">{tx('noOutput')}</p>
  return <section className="pl-section">
    <h3>{tx('preview')}</h3>
    <pre className="pl-output" tabIndex={0}>{output}</pre>
    <p className="rw-note">{tx('outputHelp')}</p>
    {output.length>4000 && <p className="pl-risk">{tx('long')}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="pl-commands">
      {copied !== undefined && <small role="status">{t(copied ? 'room.copyDone' : 'term.copyFailed')}</small>}
      <button className="rw-btn pl-copy" onClick={async () => mark(await copyText(output))}>
        {copied ? <Check/> : <Copy/>}{t('common.copy')}</button>
      <button className="rw-btn rw-primary pl-insert" disabled={output.length>4000} onClick={() => {
        try { insert(output) } catch (e) { warn(errText(e)) }
      }}><MessageSquarePlus/>{tx('insert')}</button>
    </div>
  </section>
}

function argumentError(args: string): 'invalid'|'size'|undefined {
  if (new TextEncoder().encode(args).length > 32*1024) return 'size'
  try {
    const value: unknown = JSON.parse(args)
    if (!value || Array.isArray(value) || typeof value !== 'object') return 'invalid'
  } catch { return 'invalid' }
}

// Never copy external defaults, examples, enum values or text into a request.
function argumentSample(tool: PluginTool | undefined) {
  const props = tool?.schema?.properties
  if (!props || typeof props!=='object' || Array.isArray(props)) return ''
  const keys = Object.entries(props).filter(([key]) => /^[a-zA-Z0-9_.-]{1,80}$/.test(key)).slice(0,32)
  if (!keys.length) return ''
  return JSON.stringify(Object.fromEntries(keys.map(([key, spec]) => {
    switch (spec?.type) {
      case 'array': return [key, []]
      case 'object': return [key, {}]
      case 'boolean': return [key, false]
      case 'integer':
      case 'number': return [key, 0]
      default: return [key, '']
    }
  })), null, 2)
}

// Only first-party REST adapters have fixed fields. A remote MCP catalog
// cannot inject field labels, sample prompts or default arguments here.
const restHints = { fileKey:'…figma.com/design/<fileKey>/…', nodeId:'12:34', model:'owner/model', dataset:'owner/dataset',
  predictionId:'', chatId:'', prompt:'' }
type RestField = keyof typeof restHints
const restFields = new Map<string, RestField[]>([
  ['file_outline',['fileKey']], ['node_outline',['fileKey','nodeId']], ['list_projects',[]], ['chat_status',['chatId']],
  ['generate_prototype',['prompt']], ['model_info',['model']], ['dataset_info',['dataset']],
  ['prediction_status',['predictionId']], ['generate_prediction',['model','prompt']],
])

function Runner({ group, people, preset, revision, connection, busy, wait, insert, refresh }: FormProps & {
  insert: (text: string) => void; refresh: () => Promise<void>
}) {
  const tx = usePluginText()
  const t = useT()
  const lang = useI18n(s => s.lang)
  const members = authorized(group, people, connection.roles)
  const ai = preset.protocol === 'ai'
  const [id, setId] = useState(members[0]?.id)
  const [tool, setTool] = useState(connection.tools[0])
  const [text, setText] = useState(ai ? '' : '{}')
  const [advanced, toggleJSON] = useState(false)
  const [language, setLanguage] = useState('')
  const [output, show] = useState<string>()
  const [tools, setTools] = useState<PluginTool[]>()
  const [error, warn] = useState('')
  const it = useIntegrationText()
  const paid = preset.protocol==='rest' && tool?.startsWith('generate_')
  const agent = members.find(p => p.id === id)
  const translate = ai && tool==='translate'
  const args = ai ? JSON.stringify(translate ? {text, language:language.trim()} : {text}) : text
  const issue = argumentError(args)
  const fields = preset.protocol==='rest' ? restFields.get(tool) : undefined
  const values: Record<string,string> = fields && !issue ? JSON.parse(text) : {}
  const mismatch = fields && Object.keys(values).some(key=>!fields.includes(key as RestField)||typeof values[key]!=='string')
  const incomplete = fields?.some(key=>!values[key]?.trim() || (key==='prompt' && [...values[key]].length>4000))
  const form = !!fields && !advanced && !issue && !mismatch
  const spec = tools?.find(item => item.name===tool)
  const sample = argumentSample(spec)
  function label(p:Person) {
    const role = connection.roles.find(r => group.roles?.[r]?.includes(p.id))
    return [p.name,employeeCode(p.agent.employeeNo),role && rolePreset(role,lang).title].filter(Boolean).join(' · ')
  }
  async function inspect() {
    wait(true)
    warn('')
    try { setTools(await plugins.probe(group.id, revision, connection, '') ?? []) }
    catch (e) { warn(errText(e)) }
    finally { wait(false) }
  }
  async function run() {
    if (!agent || !await confirmAction({
      title: tx('run') + ' · ' + tool,
      message:[connection.name,connection.model,connection.endpoint].filter(Boolean).join(' · '),
      points:[group.name + ' · ' + label(agent), tx('fee'), ...(paid ? [it('cost')] : preset.protocol==='mcp' ? [tx('write')] : []), args],
      confirmLabel:paid ? it('approve') : tx('approve'), tone:'warning',
    })) return
    wait(true)
    show(undefined)
    warn('')
    try { show(await (paid ? plugins.generate : plugins.run)(group.id, revision, connection.id, agent.id, tool, args)) }
    catch(e) { warn(errText(e) + ' ' + tx('check')) }
    finally { await refresh(); wait(false) }
  }
  return <>
    <div className="pl-summary">
      <strong>{connection.name}</strong>
      <small>{[connection.model,connection.endpoint].filter(Boolean).join(' · ')}</small>
    </div>
    <section className="pl-section">
      <h3>{tx('members')} <small>{members.length}</small></h3>
      <div className="pl-members">{members.map(p => <button key={p.id} aria-pressed={p.id===id}
        onClick={() => { setId(p.id); show(undefined); warn('') }}>
        <Avatar person={p} size={24}/>{label(p)}
      </button>)}</div>
      {!members.length && <p className="pl-risk">{tx('noMember')}</p>}
    </section>
    <div onChange={() => { show(undefined); warn('') }}>
      <div className="pl-fields">
        <label>{tx('agent')}<select className="pl-agent" value={id} onChange={e => setId(e.target.value)}>
          {members.map(p => <option key={p.id} value={p.id}>{label(p)}</option>)}
        </select></label>
        <label>{tx('method')}<select className="pl-method" value={tool} onChange={e => {
          setTool(e.target.value)
          if (!ai) setText('{}')
          toggleJSON(false)
        }}>
          {connection.tools.map(name => <option key={name} value={name}>{toolLabel(name,ai,tx)}</option>)}
        </select></label>
      </div>
      {!ai && <div className="pl-schema">
        {paid && <p className="pl-risk">{it('cost')}</p>}
        {preset.protocol==='mcp' && <p className="pl-risk">{tx('write')}</p>}
        <button className="rw-link pl-inspect" onClick={() => void inspect()}><RefreshCw size={14}/>{tx('probe')}</button>
        {spec ? <ToolInfo tool={spec}/> : tools && <p role="status">{tx('noTools')}</p>}
        {!form && sample && (!text.trim() || text.trim()==='{}') &&
          <button className="rw-link pl-sample" onClick={() => { setText(sample); show(undefined); warn('') }}>{tx('sample')}</button>}
        {sample && text===sample && <p className="pl-risk">{tx('checkSample')}</p>}
      </div>}
      <p className="rw-note">{tx('privacy')}</p>
      <div className="pl-fields">
        {translate && <label className="pl-wide">{tx('language')}
          <input className="pl-language" maxLength={64} value={language} onChange={e => setLanguage(e.target.value)}/></label>}
        {fields && <button type="button" className="rw-link pl-format" disabled={!!issue||!!mismatch}
          onClick={()=>toggleJSON(form)}>{it(form?'advanced':'simple')}</button>}
        {form && !fields.length && <small className="pl-wide">{it('none')}</small>}
        {form ? fields.map(field=>{
          const input = {
            value:values[field]??'', placeholder:restHints[field], autoComplete:'off', 'data-field':field,
            onChange:(e:React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>)=>setText(JSON.stringify({...values,[field]:e.target.value},null,2)),
          }
          return <label key={field} className="pl-wide">{it(field)}
            {field==='prompt' ? <textarea {...input} rows={4} maxLength={4000}/> : <input {...input} spellCheck={false} maxLength={256}/>}
          </label>
        }) : <label className="pl-wide">{tx(ai ? 'text' : 'args')}
          <textarea className="pl-args" rows={5} maxLength={ai ? 8000 : 32768} value={text} spellCheck={false}
            onChange={e => setText(e.target.value)}/></label>}
      </div>
      {issue && <p role="alert">{tx(issue)}</p>}
      {mismatch && <p role="alert">{it('badArgs')}</p>}
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="pl-bar">
      <small>{tx('fee')}</small>
      <button className="rw-btn rw-primary pl-run" disabled={!agent || !!issue || mismatch || incomplete || !text.trim() || (translate && !language.trim()) || (!!tools && !spec)}
        onClick={() => void run()}>{busy ? t('common.loading') : tx('run')}<ChevronRight/></button>
    </div>
    {output !== undefined && <Preview output={output} insert={insert}/>}
  </>
}

export function Plugins({ group, people, busy, wait, insert, leave, mark, changed }: Context & {
  insert: (text:string) => void; leave: (next: () => void) => void
  mark: (dirty: boolean) => void; changed: boolean
}) {
  const tx = usePluginText()
  const team = useProjectText()
  const t = useT()
  const [data, update] = useState<PluginState>()
  const [selection, select] = useState<Selection>()
  const [notice, notify] = useState<'saved'|'deleted'>()
  const [attempt, retry] = useState(0)
  const [error, warn] = useState('')
  useEffect(() => {
    let live = true
    void plugins.list(group.id).then(next => { if (live) update(next) }, e => { if (live) warn(errText(e)) })
    return () => { live = false }
  }, [group.id,attempt])
  function reload() {
    warn('')
    notify(undefined)
    update(undefined)
    retry(n => n+1)
  }
  async function refresh() {
    try { update(await plugins.list(group.id)); warn('') }
    catch(e) { warn(errText(e)) }
  }
  const props = { group, people, busy, wait, revision:data?.revision ?? 0 }
  const editing = selection?.mode==='edit'
  const stale = changed || (selection?.mode==='run' &&
    JSON.stringify(selection.connection) !== JSON.stringify(data?.connections?.find(item => item.id===selection.connection.id)))
  return <div key={selection?.mode ?? 'catalog'} className="rw-scroll pt-content pl-root" aria-busy={busy}>
    <div className="pl-bar">
      {selection && <button className="rw-link pl-back" disabled={busy} onClick={() => leave(() => select(undefined))}>
        <ChevronLeft size={15}/>{tx('back')}</button>}
      {!selection && <strong>{tx('tab')}</strong>}
      {selection && <strong className="pl-title"><BrandIcon brand={selection.preset.kind} size={20}/>{selection.preset.name}</strong>}
      {selection ? selection.preset.docs?.startsWith('https://') &&
        <a className="rw-link pl-docs" href={selection.preset.docs} target="_blank" rel="noopener noreferrer">
          {tx('docs')}<ExternalLink size={13}/></a> :
        <button className="rw-icon" aria-label={t('common.refresh')} onClick={reload}><RefreshCw/></button>}
    </div>
    {error && <p role="alert">{error} <button className="rw-link" onClick={() => selection ? void refresh() : reload()}>
      {t('common.retry')}</button></p>}
    {stale && <p role="alert">{team('stale')}</p>}
    {notice && <p role="status">{tx(notice)}</p>}
    {!data ? !error && <p>{t('common.loading')}</p> :
      <fieldset disabled={busy || stale || !!error} onChange={() => { if (editing) mark(true) }}>
        {!selection ? <Catalog data={data} group={group} people={people} select={item => { notify(undefined); select(item) }}/> :
          editing ? <PluginEditor {...props} {...selection} done={(next, message) => {
            mark(false)
            update(next)
            select(undefined)
            notify(message)
          }}/> : <Runner {...props} {...selection} insert={insert} refresh={refresh}/>}
      </fieldset>}
  </div>
}
