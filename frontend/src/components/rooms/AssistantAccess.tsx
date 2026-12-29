import { useEffect, useRef, useState } from 'react'
import { call } from '../../lib/api'
import { cloudAccounts } from '../../lib/cloudAccounts'
import { useAccountText } from './accountText'
import { CredentialLink } from './CredentialLink'
import { apiServices, chatService, names, type AccessFormProps, type Chat, type Scope } from './AccessScope'
import { useBossText } from './bossText'
import { useLaunchText } from './launchText'
import type { BossState } from './useBoss'

export type DefaultAssistant = Scope & {
  revision: number; id: string; desktop: boolean; provider: string
  model: string; auto: boolean; models: BossState['models']
}

export function AssistantAccess({ state, service, run, scopes, close, busy }: AccessFormProps & {
  state: DefaultAssistant; service: Chat
}) {
  const tx = useAccountText(), bt = useBossText(), lt = useLaunchText()
  const current = chatService(state.provider) === service
  const api = apiServices[service]
  const client = service === 'codex' || service === 'claude' ? service : undefined
  const [local, setLocal] = useState(!!client && state.desktop && (!current || state.provider === client))
  const [model, setModel] = useState(state.provider === api ? state.model : state.models.find(m => m.provider === api)?.model ?? '')
  const [key, setKey] = useState('')
  const [auto, setAuto] = useState(state.auto)
  const [scope, change] = useState<Scope>(state)
  const [removing, remove] = useState(false)
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  const reuse = state.provider === api && !state.unavailable
  const valid = scopes.valid(scope) && (local || (!!model.trim() && (key.trim() ? key.trim().length >= 8 : reuse)))
  async function save() {
    let identity = ''
    if (local && client) {
      let info = await cloudAccounts.inspect(client)
      if (!mounted.current) return
      if (!info.installed) throw new Error(bt('install'))
      if (!info.signedIn) info = await cloudAccounts.login(client)
      if (!mounted.current) return
      if (!info.signedIn || !info.identity) throw new Error(bt('login'))
      identity = info.identity
    }
    await call('CloudService', 'SetDefaultAssistant', state.revision, {
      provider: local ? client : api, model: local ? '' : model.trim(), auto, identity,
      roomId: scope.roomId || '', projectId: scope.projectId || '', global: !scope.roomId && !scope.projectId,
    }, local ? '' : key.trim())
  }
  if (removing) return <fieldset className="aa-form" disabled={busy}>
    <p>{tx('removeAI')}</p>
    <div className="aa-actions">
      <button className="am-button" onClick={() => remove(false)}>{tx('cancel')}</button>
      <button className="am-button aa-confirm" data-variant="danger"
        onClick={() => run(async () => { await call('CloudService', 'SetDefaultAssistant', state.revision, { provider: '' }, '') })}>
        {tx('confirm')}
      </button>
    </div>
  </fieldset>

  return <fieldset className="aa-form" disabled={busy}>
    {client && (state.desktop ?
      <div className="aa-methods" role="group" aria-label={tx('connection')}>
        <button aria-pressed={local} onClick={() => { setKey(''); setLocal(true) }}>{tx('personal')}</button>
        <button aria-pressed={!local} onClick={() => setLocal(false)}>{api === 'openai' ? 'OpenAI' : 'Anthropic'} API</button>
      </div> : <small>{tx('remote')}</small>)}
    {local ? <p>{bt('personal')}</p> : <>
      <div className="aa-grid">
        <div>
          <div className="aa-label"><label htmlFor="aa-key">API Key</label><CredentialLink provider={api} title={tx('keyLink')} /></div>
          <input id="aa-key" type="password" className="am-input" autoComplete="new-password" maxLength={4096}
            placeholder={reuse ? tx('keepKey') : undefined} value={key} onChange={e => setKey(e.target.value)} />
        </div>
        <label>{bt('model')}<input className="am-input aa-model" value={model} maxLength={120} spellCheck={false}
          onChange={e => setModel(e.target.value)} /></label>
      </div>
      <small>{tx('verify')}</small>
    </>}
    <div className="aa-grid">
      {scopes.picker(scope, change)}
      <label className="aa-check"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)}/>{bt('auto')}</label>
    </div>
    <small>{bt('consent')}</small>
    {state.provider && <p className="aa-warn">{tx('replace')} · {names[chatService(state.provider) as Chat]} · {scopes.label(state)}<br/>{tx('replaceAI')}</p>}
    <div className="aa-actions">
      {current && <button className="aa-revoke" onClick={() => { setKey(''); remove(true) }}>{tx('revoke')}</button>}
      <button className="am-button" onClick={close}>{tx('cancel')}</button>
      <button className="am-button aa-save" data-variant="primary" disabled={!valid} onClick={() => run(save, [key.trim()])}>
        {busy ? lt('saving') : local ? tx('login') : lt('save')}
      </button>
    </div>
  </fieldset>
}
