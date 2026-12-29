import type { AutoSetup } from '../../lib/launch'
import { useAppStore } from '../../store/useAppStore'
import { useT } from '../../store/useI18n'
import { useAccountText } from './accountText'
import type { Channels } from './useChannels'

export type Scope = { projectId?: string; roomId?: string; unavailable?: boolean }
export function useScopes(channels: Channels) {
  const t = useT(), tx = useAccountText()
  const projects = useAppStore(s => s.snapshot.projects)
  const groups = [{ id: 'all', name: t('room.all') }, ...channels.directory.groups]
  const id = (s?: Scope) => s?.projectId ? 'p/' + s.projectId : s?.roomId ? 'g/' + s.roomId : ''
  const read = (value: string) => ({
    projectId: value.startsWith('p/') ? value.slice(2) : '',
    roomId: value.startsWith('g/') ? value.slice(2) : '',
  })
  const label = (s?: Scope) => {
    if (s?.unavailable) return tx('missing')
    const key = s?.projectId || s?.roomId
    if (!key) return tx('global')
    const item = (s?.projectId ? projects : groups).find(g => g.id === key)
    return item ? tx(s?.projectId ? 'project' : 'group') + ' · ' + item.name : tx('missing')
  }
  const valid = (s: Scope) => !s.unavailable && (!id(s) || label(s) !== tx('missing'))
  function picker(scope: Scope, change: (next: Scope) => void) {
    const missing = !valid(scope)
    return <label>{tx('scope')}
      <select className="aa-scope am-input" value={missing ? '-' : id(scope)}
        onChange={e => change(read(e.target.value))}>
        {missing && <option disabled value="-">{tx('missing')}</option>}
        <option value="">{tx('global')}</option>
        {projects.length > 0 && <optgroup label={tx('project')}>
          {projects.map(p => <option value={'p/'+p.id} key={p.id}>{tx('project')} · {p.name}</option>)}
        </optgroup>}
        <optgroup label={tx('group')}>
          {groups.map(g => <option value={'g/'+g.id} key={g.id}>{tx('group')} · {g.name}</option>)}
        </optgroup>
      </select>
      {scope.projectId && <small>{tx('scopeBinding')}</small>}
    </label>
  }
  return { label, valid, picker }
}

export const apiServices = { codex: 'openai', claude: 'anthropic', gemini: 'gemini', deepseek: 'deepseek' } as const
export const names = {
  codex: 'ChatGPT · Codex', claude: 'Claude Code', gemini: 'Gemini', deepseek: 'DeepSeek',
  github: 'GitHub', gitlab: 'GitLab', railway: 'Railway', vercel: 'Vercel', neon: 'Neon', cloudflare: 'Cloudflare',
}
export type Chat = keyof typeof apiServices
// Auto-setup services share the Git grant. Railway is independently revocable.
export type Platform = Exclude<keyof typeof names, Chat | 'railway'>
export type Service = keyof typeof names
export type AccessFormProps = {
  scopes: ReturnType<typeof useScopes>
  close: () => void
  busy: boolean
  run: (fn: () => Promise<void>, secrets?: string[]) => void
}
export const chatService = (provider: string) => provider === 'openai' ? 'codex' : provider === 'anthropic' ? 'claude' : provider


export function validOwner(provider: AutoSetup['provider'], owner: string) {
  return provider === 'github' ? /^[a-z0-9][a-z0-9-]{0,38}$/i.test(owner) && !owner.endsWith('-') :
    owner.split('/').every(v => /^[a-z0-9][a-z0-9_.-]{0,99}$/i.test(v) && !v.includes('..') && !v.endsWith('.'))
}
export function linkedPlatform(account: AutoSetup | undefined, service: Platform) {
  if (!account) return ''
  if (service === 'vercel') return account.team
  if (service === 'neon') return account.org
  if (service === 'cloudflare') return account.root
  return account.provider === service ? account.owner : ''
}
