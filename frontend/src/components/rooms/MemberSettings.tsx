import { BrandIcon } from '../BrandIcon'
import { ArrowUpRight, BookOpen, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errText, memory, skills } from '../../lib/api'
import type { RoomDirectory, RoomProfile } from '../../lib/rooms'
import type { MemoryScope, SkillScope } from '../../lib/types'
import { confirmAction } from '../../store/useConfirm'
import { employeeCode } from '../../lib/staff'
import { itRoles, rolePreset } from '../../lib/itRoles'
import { useI18n, useT } from '../../store/useI18n'
import { Button, Field, inputClass, textareaClass } from '../ui'
import { canUseMemory, canUseSkill, descendants, hierarchy, type Person } from './directoryData'
import { Avatar } from './RoomParts'
import { directoryText } from './directoryText'

type Panel = 'skills' | 'memory'
interface Props {
  person: Person
  people: Person[]
  profile: RoomProfile
  directory: RoomDirectory
  update: (next: RoomProfile) => void
  library: (panel: Panel) => void
}

const avatars = [...Array.from({ length: 12 }, (_, i) => 'portrait:' + (i + 1)), '🦊', '🐼', '🐧', '🐱', '🐶', '🦉', '🐳', '🐯', '🦁', '🐙', '🤖', '🛸']
const roles = ['CEO', 'VP', 'Leader', 'engineer', 'designer', 'reviewer'] as const

type Entry = { id: string; name: string; content: string; scope: SkillScope | MemoryScope }
const pageSize = 80

// Only request the selected kind of knowledge. Both sources are available
// without a model, including text memories waiting for an embedding.
async function entries(panel: Panel, agentId: string, projectId: string, command: string, text: string, offset: number) {
  if (panel === 'skills') {
    const list = await skills.list({ statuses: ['active'] })
    const rows = list.filter(item => canUseSkill(item, projectId, command)).map(item => ({
      id: item.id, name: item.name, scope: item.scope,
      content: [item.description, item.trigger,
        ...(item.steps ?? []).flatMap(s => [s.description, s.notes, s.recommendedTools?.join(', ')]),
        ...(item.constraints ?? []),
      ].filter(Boolean).join('\n'),
    }))
    return { rows, more: false }
  }
  // MemoryService defaults to the newest 200 items. Search the whole library
  // on the server and page each allowed scope separately.
  const filter = { text, offset, limit: pageSize + 1 }
  const pages = await Promise.all([
    memory.list({ ...filter, scope: 'global' }),
    memory.list({ ...filter, scope: 'project', projectId }),
    memory.list({ ...filter, scope: 'agent', agentId }),
  ])
  const rows = pages.flatMap(page => page.slice(0, pageSize)).filter(m => canUseMemory(m, projectId, agentId))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(m => ({ id: m.id, scope: m.scope, name: m.title || m.body.slice(0, 54), content: m.body }))
  return { rows, more: pages.some(page => page.length > pageSize) }
}

function Knowledge({ person, panel, profile, library, update }: Pick<Props, 'person' | 'profile' | 'library' | 'update'> & { panel: Panel }) {
  const tx = directoryText(useI18n(s => s.lang))
  const t = useT()
  const [retry, reload] = useState(0)
  const [list, setList] = useState<Entry[]>()
  const [failure, error] = useState('')
  const [query, search] = useState('')
  const [offset, setOffset] = useState(0)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [opened, expand] = useState('')
  const key = panel === 'skills' ? 'skillIds' : 'memoryIds'
  const selected = profile[key]
  const agentId = person.id
  const projectId = person.project.id
  const command = person.agent.command
  const term = panel === 'memory' ? query.trim() : ''
  useEffect(() => {
    let active = true
    error('')
    if (!offset) setList(undefined)
    setLoading(true)
    const timer = window.setTimeout(async () => {
      try {
        const page = await entries(panel, agentId, projectId, command, term, offset)
        if (!active) return
        setList(old => {
          if (!offset || !old) return page.rows
          return [...new Map([...old, ...page.rows].map(row => [row.id, row])).values()]
        })
        setMore(page.more)
      } catch (e) {
        if (active) error(errText(e))
      } finally {
        if (active) setLoading(false)
      }
    }, term && !offset ? 200 : 0)
    return () => { active = false; clearTimeout(timer) }
    // Status changes should not trigger a reload or reset the knowledge list.
  }, [panel, retry, agentId, projectId, command, term, offset])
  const visible = panel === 'memory' ? list :
    list?.filter(item => [item.name, item.content].some(s => s.toLowerCase().includes(query.trim().toLowerCase())))
  function toggle(id: string) {
    const ids = selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id]
    if (ids.length <= 8) update({ ...profile, [key]: ids })
  }
  return <>
    <div className="rd-line">
      <strong><BookOpen size={16} />{tx('knowledge')} · {selected.length}/8</strong>
      <button className="rd-action" onClick={() => library(panel)}>{t(panel === 'skills' ? 'tools.skills' : 'tools.memory')}<ArrowUpRight size={15} /></button>
    </div>
    <p className="rd-note">{tx('libraryHint')}</p>
    <label className="rd-search">
      <Search size={16} /><input type="search" value={query} className={inputClass} aria-label={tx('searchKnowledge')}
        placeholder={tx('searchKnowledge')} onChange={e => { search(e.target.value); setOffset(0) }} />
    </label>
    {failure ? <div role="alert" className="rd-blank">{failure} <Button onClick={() => reload(n => n + 1)}>{t('common.retry')}</Button></div>
      : !list ? <p role="status" className="rd-blank">{t('common.loading')}</p> : <>
        {!more && !term && selected.filter(id => !list.some(row => row.id === id)).map(id =>
          <label className="rd-row" key={id}><input type="checkbox" checked onChange={() => toggle(id)} />{tx('unavailable')} · {id.slice(0, 8)}</label>)}
        {selected.length === 8 && <p className="rd-note" role="status">{tx('limit')}</p>}
        {visible?.map(item => {
          const checked = selected.includes(item.id)
          return <div className="rd-entry" key={item.id} data-selected={checked}>
            <label className="rd-row">
              <input type="checkbox" disabled={!checked && selected.length >= 8} checked={checked} onChange={() => toggle(item.id)} />
              <span>{item.name}</span><small>{tx(item.scope)}</small>
            </label>
            {item.content && <button aria-expanded={opened === item.id} onClick={() => expand(opened === item.id ? '' : item.id)}>
              {item.content}
            </button>}
          </div>
        })}
        {more && <Button disabled={loading} onClick={() => setOffset(n => n + pageSize)}>{t(loading ? 'common.loading' : 'common.more')}</Button>}
        {!visible?.length && <p className="rd-blank">{tx(query.trim() ? 'noMatch' : panel === 'memory' ? 'emptyMemory' : 'emptySkills')}</p>}
      </>}
  </>
}

export function MemberSettings({ directory, person, people, profile, library, update }: Props) {
  const lang = useI18n(s => s.lang)
  const tx = directoryText(lang)
  const [panel, show] = useState<'member' | Panel>('member')
  const [choosing, choose] = useState(false)
  const t = useT()
  const blocked = descendants(people, person.id)
  const defaults = roles.map(role => {
    if (role === 'CEO' || role === 'VP' || role === 'Leader') return { role, title: role, duty: tx(role) }
    return { role, title: tx(role), duty: tx(`${role}Duty`) }
  })

  const presets = [...itRoles.map(role => ({ role, ...rolePreset(role, lang) })), ...defaults]
  async function apply(role: string) {
    const preset = presets.find(p => p.role === role)
    if (!preset) return
    if ((profile.duty.trim() || profile.title.trim()) && !await confirmAction({
      title: preset.title, message: tx('roleHint'), points: [preset.duty], confirmLabel: tx('roleAction'), tone: 'warning',
    })) return
    update({ ...profile, title: preset.title, duty: preset.duty })
  }
  return <>
    <div className="rd-person">
      <button className="rd-avatar" title={tx('avatar')} aria-label={tx('avatar')} aria-expanded={choosing}
        onClick={() => choose(!choosing)}><Avatar size={46} person={{ agent: person.agent, id: person.id, profile, name: profile.nickname || person.agent.name }} /></button>
      <span className="rd-description">
        <strong>{person.agent.name} {employeeCode(person.agent.employeeNo)}</strong>
        <span><BrandIcon brand={person.cli} size={14} className="mr-1" fallback={null}/>{[person.cli, person.host.name, person.project.name, person.workspace.remotePath].filter(Boolean).join(' · ')}</span>
      </span>
      <button className="rd-action" aria-expanded={choosing} onClick={() => choose(!choosing)}>{tx('avatar')}</button>
    </div>
    {choosing && <div className="rd-avatars">
      {['', ...avatars].map((avatar, index) => <button key={avatar} aria-pressed={profile.avatar === avatar}
        aria-label={tx('avatar') + ' ' + (avatar.startsWith('portrait:') ? index : avatar || person.name)}
        onClick={() => { update({ ...profile, avatar }); choose(false) }}><Avatar person={{ ...person, profile: { ...profile, avatar } }} size={30}/></button>)}
    </div>}
    <nav className="rd-tabs">
      <button aria-pressed={panel === 'member'} onClick={() => show('member')}>{tx('member')}</button>
      <button aria-pressed={panel === 'skills'} onClick={() => show('skills')}>{tx('skills')} · {profile.skillIds.length}</button>
      <button aria-pressed={panel === 'memory'} onClick={() => show('memory')}>{tx('memory')} · {profile.memoryIds.length}</button>
    </nav>
    {panel === 'member' ? <>
      <div className="rd-fields">
        <Field label={tx('nickname')}>
          <input className={inputClass} value={profile.nickname} maxLength={40} placeholder={person.agent.name}
            onChange={e => update({ ...profile, nickname: e.target.value })} />
        </Field>
        <Field label={tx('title')}>
          <input className={inputClass} value={profile.title} maxLength={60} placeholder="Leader / VP / CEO"
            onChange={e => update({ ...profile, title: e.target.value })} />
        </Field>
        <Field label={tx('department')}>
          <select className={inputClass} value={profile.departmentId} onChange={e => update({ ...profile, departmentId: e.target.value })}>
            <option value="">{tx('unassigned')}</option>
            {hierarchy(directory.departments).map(({item, depth}) =>
              <option key={item.id} value={item.id}>{'— '.repeat(depth)}{item.name}</option>)}
          </select>
        </Field>
        <Field label={tx('manager')}>
          <select className={inputClass} value={profile.managerId} onChange={e => update({ ...profile, managerId: e.target.value })}>
            <option value="">{tx('noManager')}</option>
            {profile.managerId && !people.some(p => p.id === profile.managerId) &&
              <option disabled value={profile.managerId}>{t('room.staffInactive')}</option>}
            {people.filter(p => !blocked.has(p.id)).map(p =>
              <option key={p.id} value={p.id}>{p.name} · {p.host.name} · {p.project.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="rd-line">
        <label htmlFor="rd-duty">{tx('duty')}</label>
        <select aria-label={tx('template')} value="" onChange={e => void apply(e.target.value)}>
          <option value="" disabled>{tx('template')}</option>
          {presets.map(p => <option key={p.role} value={p.role}>{p.title}</option>)}
        </select>
      </div>
      <textarea id="rd-duty" rows={4} maxLength={2000} className={textareaClass} value={profile.duty}
        onChange={e => update({ ...profile, duty: e.target.value })} />
      <p className="rd-note">{tx('titleHint')}</p>
    </> : <Knowledge key={[panel, person.id, person.project.id, person.agent.command].join('/')}
      person={person} profile={profile} panel={panel} library={library} update={update} />}
  </>
}
