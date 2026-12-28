import { employeeCode } from '../../lib/staff'
import { AtSign, Network, Pencil, Plus, Search, Users, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { modalKey } from '../../lib/modal'
import { stickerTitle } from '../../lib/expressions'
import { statusLabel } from '../../lib/agentStatus'
import { matchesMention, type Person } from '../../lib/rooms'
import { useFmt, useT } from '../../store/useI18n'
import { useConfirm } from '../../store/useConfirm'
import type { Channels } from './useChannels'
import './roomLinks.css'

export function Avatar({ person, size = 36 }: { person: Pick<Person, 'id' | 'name' | 'profile'>; size?: number }) {
  const color = Array.from(person.id).reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) % 8, 0)
  return <span className="rw-avatar" aria-hidden style={{ width: size, height: size, fontSize: size * .46 }}
    data-hue={color}>{person.profile?.avatar || Array.from(person.name)[0]?.toUpperCase()}</span>
}

export function RoomLinks({ channels, open, selected }: { channels: Channels; open: () => void; selected: boolean }) {
  const t = useT()
  const fmt = useFmt()
  const { directory, previews } = channels
  const profiles = new Map(directory.profiles.map(p => [p.agentId, p]))
  const groups = [...directory.groups].sort((a, b) => (previews.get(b.id)?.at ?? 0) - (previews.get(a.id)?.at ?? 0))
  const today = fmt.date(Date.now() / 1000)
  return <section className="rw-links">
    <h2>{t('room.groups')}
      <button className="d-icon" aria-label={t('room.create')} title={t('room.create')}
        onClick={() => { open(); channels.setEdit({ view: 'group', id: '' }) }}><Plus size={16} /></button>
    </h2>
    {[{ id: 'all', name: t('room.all'), topic: t('room.topic'), memberIds: [] }, ...groups].map(group => {
      const latest = previews.get(group.id)
      const sender = latest?.agentId ? profiles.get(latest.agentId)?.nickname || latest.name : t('room.me')
      const summary = latest ? [sender, latest.sticker ? '[' + stickerTitle(latest.sticker, t) + ']' : latest.text].filter(Boolean).join(' · ') :
        group.topic || t('room.members') + ' · ' + group.memberIds.length
      const timestamp = latest && latest.at / 1000
      const current = selected && channels.id === group.id
      const faces = group.memberIds.map(id => profiles.get(id)?.avatar).filter(Boolean).slice(0, 4)
      return <button key={group.id} className="d-nav-item rw-channel" aria-pressed={current}
        title={group.name} onClick={() => { channels.pick(group.id); open() }}>
        {group.id === 'all' ? <span className="rw-channel-all"><Users size={18}/></span> :
          faces.length > 1 ? <span className="rw-channel-faces" aria-hidden>{faces.map((face, i) => <b key={i}>{face}</b>)}</span> :
          <Avatar size={33} person={{ id: group.id, name: group.name }}/>}
        <span className="rw-channel-info">
          <span className="rw-channel-title">
            <strong>{group.name}</strong>
            {timestamp != null && <time dateTime={new Date(timestamp * 1000).toISOString()} title={fmt.dateTime(timestamp)}>
              {fmt.date(timestamp) === today ? fmt.shortTime(timestamp) : fmt.shortDate(timestamp)}
            </time>}
          </span>
          <span className="rw-channel-summary">
            <span>{summary}</span>
            {latest?.status && <small data-status={latest.status}>{t(`team.${latest.status}`)}</small>}
          </span>
        </span>
      </button>
    })}
  </section>
}

export function Sheet({ children, title, close, wide = false, busy = false }: {
  children: ReactNode; title: string; close: () => void; wide?: boolean; busy?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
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
  return <div className="rw-shade" onClick={e => { if (e.target === e.currentTarget) dismiss() }}>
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

export function MemberList({ people, activity, inspect, mention, edit, manage }: {
  activity: ReadonlyMap<string, string>
  people: Person[]; inspect: (p: Person) => void; mention: (p: Person) => void; edit: (id: string) => void; manage: () => void
}) {
  const t = useT()
  const [query, filter] = useState('')
  const matches = matchesMention(people, query)
  const groups = new Map<string, Person[]>()
  for (const p of matches) {
    const key = p.profile?.departmentId || ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p)
  }
  return <div className="rw-roster">
    <div className="rw-row"><strong>{t('room.members')} <small>{people.length}</small></strong>
      <button className="rw-link" onClick={manage}><Network size={14} />{t('room.people')}</button></div>
    <label className="rw-filter"><Search size={16} /><input type="search" value={query} placeholder={t('room.search')}
      aria-label={t('room.search')} onChange={e => filter(e.target.value)} /></label>
    <div className="rw-list">
      {Array.from(groups, ([id, members]) => <section key={id}>
        {(id || groups.size > 1) && <h3>{members[0].department || t('overview.other')} · {members.length}</h3>}
        {members.map(p => {
          const live = activity.get(p.id)
          const title = [p.name, employeeCode(p.agent.employeeNo), p.profile?.title, live, p.project.name, p.host.name, p.workspace.remotePath, t('overview.terminal') + ' · ' + statusLabel(p, t)].filter(Boolean).join(' · ')
          return <div className="rw-person" key={p.id}>
            <button className="rw-person-name" title={title} onClick={() => inspect(p)}>
              <span className="rw-face"><Avatar person={p} /><i data-activity={live ? 'room' : p.disconnected ? 'offline' : p.state} /></span>
              <span className="rw-meta"><strong>{p.name}<span className="rw-staff-id">{employeeCode(p.agent.employeeNo)}</span></strong>
                <small data-live={!!live}>{[live || p.profile?.title || (p.leads && t('room.leader')) || p.cli, p.host.name].filter(Boolean).join(' · ')}</small>
              </span>
            </button>
            <button className="rw-icon rw-mention" title={'@' + p.name} aria-label={'@' + p.name} onClick={() => mention(p)}><AtSign /></button>
            <button className="rw-icon" aria-label={t('room.profile') + ' ' + p.name} onClick={() => edit(p.id)}><Pencil /></button>
          </div>
        })}
      </section>)}
      {!matches.length && <p className="rw-note">{t(people.length ? 'room.noMatch' : 'room.empty')}</p>}
    </div>
  </div>
}
