import { BrandIcon } from '../BrandIcon'
import type { BossControl } from './useBoss'
import { useBossText } from './bossText'
import { rolePreset } from '../../lib/itRoles'
import { useI18n } from '../../store/useI18n'
import type { CloudAccount } from '../../lib/cloudAccounts'
import { useDeliveryText } from './deliveryText'
import { useProfilePosition } from './useProfilePosition'
import { ProfileButton } from './MemberProfile'
import { employeeCode } from '../../lib/staff'
import { AtSign, Crown, Network, Pencil, Search, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { modalKey } from '../../lib/modal'
import { Portrait } from './Portrait'
import { statusLabel } from '../../lib/agentStatus'
import { matchesMention, type Person } from '../../lib/rooms'
import { useT } from '../../store/useI18n'
import { useConfirm } from '../../store/useConfirm'
import './roomLinks.css'

import { SelfAvatar } from './SelfProfile'
export { SelfAvatar }

export function Avatar({ person, size = 36 }: { person: Pick<Person, 'id' | 'name' | 'profile'> & Partial<Pick<Person, 'agent'>> & {avatar?:string}; size?: number }) {
  if (person.id === 'me') return <SelfAvatar size={size}/>
  const color = Array.from(person.id).reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) % 8, 0)
  const portrait = /^portrait:([1-9]\d{0,2})$/.exec(person.profile?.avatar ?? person.avatar ?? '')
  if (person.profile?.avatar && !portrait) {
    return <span className="rw-avatar" aria-hidden style={{ width:size, height:size, fontSize:size * .59 }}
      data-hue={color}>{person.profile.avatar}</span>
  }
  return <span className="rw-avatar rw-portrait" aria-hidden style={{width:size, height:size}}>
    <Portrait seed={portrait?.[1] ?? String(person.agent?.employeeNo || person.id)} size={size}/>
  </span>
}

export function Sheet({ children, title, close, wide = false, busy = false, profileAnchor }: {
  children: ReactNode; title: string; close: () => void; wide?: boolean; busy?: boolean; profileAnchor?: DOMRect | null
}) {
  const ref = useRef<HTMLDivElement>(null)
  useProfilePosition(ref,profileAnchor)
  const blocked = useConfirm(s => !!s.request)
  const dismiss = () => {
    if (busy || blocked) return
    const back = ref.current?.querySelector<HTMLButtonElement>('.rd-close')
    if (back) back.click()
    else close()
  }
  useLayoutEffect(() => {
    const previous = document.activeElement
    ref.current?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  useLayoutEffect(() => {
    function back(e: Event) {
      if (e.defaultPrevented) return
      e.preventDefault()
      dismiss()
    }
    window.addEventListener('phone:back', back)
    return () => window.removeEventListener('phone:back', back)
  })
  return <div className="rw-shade" data-contact={profileAnchor !== undefined || undefined} onClick={e => { if (e.target === e.currentTarget) dismiss() }}>
    <div ref={ref} aria-modal="true" role="dialog" tabIndex={-1} aria-label={title} inert={blocked}
      className="rw-dialog" data-wide={wide} onKeyDown={e => modalKey(e, dismiss)}>{children}</div>
  </div>
}

export function SheetTitle({ title, close, busy }: { title: string; close: () => void; busy?: boolean }) {
  const t = useT()
  return <header className="rw-sheet-title"><h2>{title}</h2>
    <button className="rw-icon" disabled={busy} aria-label={t('common.close')} onClick={close}><X /></button>
  </header>
}

export function MemberList({ boss,talkTo,cloudStaff, deliver, headcount, people, activity, mention, edit, manage }: {
  boss:BossControl; talkTo:(name:string,id:string)=>void
  cloudStaff: CloudAccount[]; headcount: number; deliver: (id: string) => void
  activity: ReadonlyMap<string, string>
  people: Person[]; mention: (p: Person) => void; edit: (id: string) => void; manage: () => void
}) {
  const t = useT()
  const [query, filter] = useState('')
  const tx = useDeliveryText()
  const lang=useI18n(s=>s.lang)
  const bt=useBossText()
  const term = query.trim().toLowerCase()
  const bots=boss.people.filter(p=>[p.name,rolePreset(p.role,lang).title].join(' ').toLowerCase().includes(term))
  const clouds = cloudStaff.filter(a => [a.name,a.provider,a.repository].join(' ').toLowerCase().includes(term))
  const linked = new Map(people.filter(p => !p.agent.archived).map(p => [p.id, p]))
  const matches = matchesMention(people, query)
  matches.sort((a, b) => Number(b.leads) - Number(a.leads))
  const groups = new Map<string, Person[]>()
  for (const p of matches) {
    const key = p.profile?.departmentId || ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p)
  }
  return <div className="rw-roster">
    <div className="rw-row"><strong>{t('room.members')} <small>{headcount}</small></strong>
      <button className="rw-link" onClick={manage}><Network size={14} />{t('room.people')}</button></div>
    <label className="rw-filter"><Search size={16} /><input type="search" value={query} placeholder={t('room.search')}
      aria-label={t('room.search')} onChange={e => filter(e.target.value)} onKeyDown={e => {
        if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); filter('') }
      }}/></label>
    <div className="rw-list">
      {bots.length>0 && <section><h3>{bt('staff')} · {bots.length}</h3>
        {bots.map(p=><div className="rw-person ba-person" key={p.id}>
          <ProfileButton className="rw-person-name" kind="chat" person={p} title={p.duty}>
            <span className="rw-face"><Avatar person={p} size={36}/></span>
            <span className="rw-meta"><strong>{p.name}</strong><small>{rolePreset(p.role,lang).title} · AI</small></span>
          </ProfileButton>
          <button className="rw-icon rw-mention" aria-label={'@'+p.name} onClick={()=>talkTo(p.name,p.id)}><AtSign/></button>
        </div>)}
      </section>}
      {Array.from(groups, ([id, members]) => <section key={id}>
        {(id || groups.size > 1) && <h3>{members[0].department || t('overview.other')} · {members.length}</h3>}
        {members.map(p => {
          const live = activity.get(p.id)
          const role = live || p.profile?.title || (p.leads ? t('room.leader') : '')
          const title = [p.name, employeeCode(p.agent.employeeNo), p.profile?.title, live, p.project.name, p.host.name, p.workspace.remotePath, t('overview.terminal') + ' · ' + statusLabel(p, t)].filter(Boolean).join(' · ')
          return <div className="rw-person" key={p.id}>
            <ProfileButton className="rw-person-name" title={title} person={p}>
              <span className="rw-face"><Avatar person={p} size={36} /><i data-activity={live ? 'room' : p.disconnected ? 'offline' : p.state} /></span>
              <span className="rw-meta"><strong>{p.name}{p.leads && <Crown size={13} aria-label={t('room.leader')}/>}<span className="rw-staff-id">{employeeCode(p.agent.employeeNo)}</span></strong>
                <small data-live={!!live}>{(p.cli !== role) && <BrandIcon brand={p.cli} size={13} fallback={null} className="mr-1"/>}{[role || p.cli, p.host.name].filter(Boolean).join(' · ')}</small>
              </span>
            </ProfileButton>
            <button className="rw-icon rw-mention" title={'@' + p.name} aria-label={'@' + p.name} onClick={() => mention(p)}><AtSign /></button>
            <button className="rw-icon" aria-label={t('room.profile') + ' ' + p.name} onClick={() => edit(p.id)}><Pencil /></button>
          </div>
        })}
      </section>)}
      {clouds.length > 0 && <section>
        <h3>{tx('title')} · {clouds.length}</h3>
        {clouds.map(a => <div key={a.id} className="rw-person">
          <ProfileButton className="rw-person-name" kind="cloud" person={a}>
            <span className="rw-face"><Avatar person={linked.get(a.agentId) || a} size={36}/></span>
            <span className="rw-meta"><strong>{a.name}</strong><small><BrandIcon brand={a.provider} size={13} fallback={null} className="mr-1"/>{[a.provider,a.repository].filter(Boolean).join(' · ')}</small></span>
          </ProfileButton>
          <button className="rw-icon rw-mention" title={'@'+a.name} aria-label={'@'+a.name} onClick={() => deliver(a.id)}><AtSign/></button>
        </div>)}
      </section>}
      {!matches.length && !clouds.length && !bots.length && <p className="rw-note">{t('room.noMatch')}</p>}
    </div>
  </div>
}
