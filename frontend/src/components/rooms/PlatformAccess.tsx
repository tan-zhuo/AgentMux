import { useState } from 'react'
import { launch, type AutoSetup, type LaunchState, type SetupKeys } from '../../lib/launch'
import { CredentialLink } from './CredentialLink'
import { linkedPlatform, validOwner, names, type AccessFormProps, type Platform, type Scope } from './AccessScope'
import { useAccountText } from './accountText'
import { useLaunchText } from './launchText'
import { useSetupText } from './setupText'

type Spec = Omit<AutoSetup, 'id'>
const emptyKeys: SetupKeys = { git: '', vercel: '', neon: '', cloudflare: '' }
const hints = {github:'gitScope', gitlab:'gitScope', vercel:'hostScope', neon:'dbScope', cloudflare:'dnsScope'} as const
// The service stores a single revocable grant. Editing a row never sends the
// other platforms' tokens back to the client. Their unchanged scopes allow reuse.
export function PlatformAccess({ state, service, run, scopes, busy, close }: AccessFormProps & {
  state: LaunchState; service: Platform
}) {
  const su = useSetupText(), lt = useLaunchText(), tx = useAccountText()
  const current = state.autoSetup
  const git = service === 'github' || service === 'gitlab'
  const provider = git ? service : current!.provider
  const linked = linkedPlatform(current, service)
  const [spec, setSpec] = useState<Spec>(() => ({
    provider, owner: git ? linked : current!.owner, team: current?.team || '', preview: !!current?.preview,
    org: current?.org || '', region: current?.region || (service === 'neon' ? 'aws-us-east-2' : ''),
    zone: current?.zone || '', root: current?.root || '',
    roomId: current?.roomId || '', projectId: current?.projectId || '', unavailable: current?.unavailable,
  }))
  const [token, setToken] = useState('')
  const [removing, remove] = useState(false)
  const [confirmation, confirm] = useState('')
  const { preview } = spec
  const owner = spec.owner.trim(), team = spec.team.trim(), org = spec.org.trim(), region = spec.region.trim()
  const root = spec.root.trim().toLowerCase(), zone = spec.zone.trim().toLowerCase()
  const reuse = !!linked && (git ? owner === linked : service === 'vercel' ? team === linked :
    service === 'neon' ? org === linked : zone === current?.zone && root === linked)
  const valid = scopes.valid(spec) && validOwner(provider, owner) &&
    (token.trim() ? token.trim().length >= 8 : reuse) &&
    (git || !!team) && (service !== 'neon' || (!!org && !!region)) &&
    (service !== 'cloudflare' || (!!zone && !!root))
  function change(patch: Partial<Spec>) {
    setSpec({...spec, ...patch})
    setToken('')
    confirm('')
  }
  function scope(s: Scope) {
    setSpec({...spec, roomId: s.roomId || '', projectId: s.projectId || '', unavailable: false })
    confirm('')
  }
  const extras = [team && 'Vercel', org && 'Neon', root && 'Cloudflare'].filter(Boolean).join(' · ')
  const cascade = git ? extras : service === 'vercel' ? [org && 'Neon', root && 'Cloudflare'].filter(Boolean).join(' · ') : ''
  async function save() {
    if (removing && git) {
      await launch.revokeAuto('all', state.revision, current!.id)
      return
    }
    const config = { provider, owner, team, org, region, zone, root, preview, roomId: spec.roomId, projectId: spec.projectId }
    const keys = { ...emptyKeys }
    if (removing) {
      if (service === 'vercel') Object.assign(config, { team: '', preview: false })
      if (service === 'neon' || service === 'vercel') Object.assign(config, { org: '', region: '' })
      if (service === 'cloudflare' || service === 'vercel') Object.assign(config, { zone: '', root: '' })
    } else {
      keys[git ? 'git' : service] = token.trim()
    }
    const reauthorize = !!current?.unavailable && git && !removing && valid && confirmation === owner
    await launch.authorizeAuto('all', state.revision, current?.id || '', config, keys, reauthorize)
  }
  function field(key: 'owner'|'team'|'org'|'region'|'zone'|'root', title: string, hint: string) {
    return <label>{title}
      <input className={'am-input aa-'+key} value={spec[key]} maxLength={253} placeholder={hint}
        autoComplete="off" spellCheck={false} autoCapitalize="none" autoCorrect="off"
        onChange={e => change({ [key]: e.target.value })}/>
    </label>
  }
  if (removing) return <fieldset className="aa-form" disabled={busy}>
    <p>{git ? su('revokeNote') : su('replaceNote')}</p>
    {cascade && <p className="aa-warn">{tx('cascade')} · {cascade}</p>}
    <div className="aa-actions">
      <button className="am-button" onClick={() => remove(false)}>{tx('cancel')}</button>
      <button className="am-button aa-confirm" data-variant="danger" onClick={() => run(save)}>{tx('confirm')}</button>
    </div>
  </fieldset>
  return <fieldset className="aa-form" disabled={busy}>
    <div className="aa-grid">
      {git ? field('owner', su(provider==='github' ? 'owner' : 'namespace'), provider==='github' ? 'acme' : 'acme/team')
        : service==='vercel' ? field('team',lt('team'),'team_…')
        : service==='neon' ? <>{field('org',su('org'),'org-…')}{field('region',su('region'),'aws-us-east-2')}</>
        : <>{field('zone','Zone ID','…')}{field('root',su('root'),'example.com')}</>}
      <div>
        <div className="aa-label"><label htmlFor="aa-token">{lt('token')}</label><CredentialLink provider={service} title={lt('tokenLink')} /></div>
        <input id="aa-token" type="password" className="am-input" autoComplete="new-password" maxLength={4096}
          placeholder={reuse ? su('reuse') : undefined} value={token} onChange={e => setToken(e.target.value)}/>
      </div>
    </div>
    {git && owner && !validOwner(provider, owner) && <small className="aa-warn">{su('invalidOwner')}</small>}
    <small>{su(hints[service])}</small>
    {service === 'vercel' && <label className="aa-check"><input type="checkbox" checked={preview}
      onChange={e => { setSpec({...spec, preview: e.target.checked}); confirm('') }}/>{su('preview')}</label>}
    <div className="aa-grid">
      {git ? scopes.picker(spec, scope) : <p>{tx('scope')} · {scopes.label(spec)}<br/>{names[provider]} · {owner}</p>}
      <label>{tx('ownerCheck')} · {owner || '…'}
        <input className="am-input aa-confirm-owner" spellCheck={false} autoComplete="off" autoCapitalize="none" value={confirmation}
          onChange={e => confirm(e.target.value)} disabled={!owner} placeholder={owner} />
      </label>
    </div>
    {current && <small className="aa-warn">{tx('replace')} · {names[current.provider]} / {current.owner} · {scopes.label(current)}{extras && git && ' · '+extras}<br/>{su('replaceNote')}</small>}
    <small>{git && extras && tx('gitScope')}{tx('gitCost')}</small>
    <div className="aa-actions">
      {linked && <button className="aa-revoke" onClick={() => { setToken(''); remove(true) }}>{tx('revoke')}</button>}
      <button className="am-button" onClick={close}>{tx('cancel')}</button>
      <button className="am-button aa-save" data-variant="primary" disabled={!valid || confirmation !== owner}
        onClick={() => run(save, [token.trim()])}>{busy ? lt('saving') : su('authorize')}</button>
    </div>
  </fieldset>
}
