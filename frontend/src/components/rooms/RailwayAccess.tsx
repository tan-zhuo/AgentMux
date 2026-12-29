import { useState } from 'react'
import { call } from '../../lib/api'
import type { AccessFormProps, Scope } from './AccessScope'
import { CredentialLink } from './CredentialLink'
import { useAccountText } from './accountText'
import { useLaunchText } from './launchText'

export type RailwayGrant = Scope & { id: string; revision: number }

export function RailwayAccess({ state, run, scopes, busy, close }: AccessFormProps & { state: RailwayGrant }) {
  const tx = useAccountText(), lt = useLaunchText()
  const [token, setToken] = useState('')
  const [scope, select] = useState<Scope>(state)
  const [removing, remove] = useState(false)
  const key = token.trim()
  const valid = scopes.valid(scope) && /^[!-~]{8,4096}$/.test(key)
  async function save() {
    const grant = removing ? { revoke: true } : {
      roomId: scope.roomId || '', projectId: scope.projectId || '', global: !scope.roomId && !scope.projectId,
    }
    await call('CloudService', 'SetRailwayAccess', state.revision, grant, removing ? '' : key)
  }
  if (removing) return <fieldset className="aa-form" disabled={busy}>
    <p>{tx('railwayRemove')}</p>
    <div className="aa-actions">
      <button className="am-button" onClick={() => remove(false)}>{tx('cancel')}</button>
      <button className="am-button aa-confirm" data-variant="danger" onClick={() => run(save)}>{tx('confirm')}</button>
    </div>
  </fieldset>
  return <fieldset className="aa-form" disabled={busy}>
    <div className="aa-grid">
      <div>
        <div className="aa-label"><label htmlFor="aa-railway-token">{tx('railwayKey')}</label>
          <CredentialLink provider="railway" title={lt('tokenLink')} />
        </div>
        <input id="aa-railway-token" type="password" className="am-input" autoComplete="new-password"
          maxLength={4096} spellCheck={false} value={token} onChange={e => setToken(e.target.value)} />
      </div>
      {scopes.picker(scope, select)}
    </div>
    <small>{tx('railwayUse')}</small>
    {state.id && <small className="aa-warn">{tx('railwayReplace')}</small>}
    <div className="aa-actions">
      {state.id && <button className="aa-revoke" onClick={() => { setToken(''); remove(true) }}>{tx('revoke')}</button>}
      <button className="am-button" onClick={close}>{tx('cancel')}</button>
      <button className="am-button aa-save" data-variant="primary" disabled={!valid} onClick={() => run(save, [key])}>
        {busy ? lt('saving') : tx('railwayConnect')}
      </button>
    </div>
  </fieldset>
}
