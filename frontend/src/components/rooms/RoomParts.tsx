import { AtSign, ChevronRight, Hash, Library, Network, Pencil, Plus, Search, Users, X, Zap } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { modalKey } from '../../lib/modal'
import { statusLabel } from '../../lib/agentStatus'
import { matchesMention, type Person } from '../../lib/rooms'
import { useT } from '../../store/useI18n'
import { useConfirm } from '../../store/useConfirm'
import type { Channels } from './useChannels'

export function Avatar({ person, size = 36 }: { person: Pick<Person, 'id' | 'name' | 'profile'>; size?: number }) {
  const color = Array.from(person.id).reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) % 8, 0)
  return <span className="rw-avatar" aria-hidden style={{ width: size, height: size, fontSize: size * .46 }}
    data-hue={color}>{person.profile?.avatar || Array.from(person.name)[0]?.toUpperCase()}</span>
}

export function RoomLinks({ channels, open, selected }: { channels: Channels; open: () => void; selected: boolean }) {
  const t = useT()
  return <section className="rw-links">
    <h2>{t('room.groups')}
      <button className="d-icon" aria-label={t('room.create')} title={t('room.create')}
        onClick={() => { open(); channels.setEdit({ view: 'group', id: '' }) }}><Plus size={16} /></button>
    </h2>
    {[{ id: 'all', name: t('room.all') }, ...channels.directory.groups].map(group =>
      <button key={group.id} className="d-nav-item" aria-pressed={selected && channels.id === group.id}
        title={group.name} onClick={() => { channels.pick(group.id); open() }}>
        <Hash size={16} /><span>{group.name}</span>
        {channels.statuses.has(group.id) && <small data-status={channels.statuses.get(group.id)}>
          {t(`team.${channels.statuses.get(group.id)!}`)}
        </small>}
      </button>)}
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

export function MemberList({ people, inspect, mention, edit, manage }: {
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
          const title = [p.name, p.profile?.title, p.project.name, p.host.name, p.workspace.remotePath, statusLabel(p, t)].filter(Boolean).join(' · ')
          return <div className="rw-person" key={p.id}>
            <button className="rw-person-name" title={title} onClick={() => inspect(p)}>
              <span className="rw-face"><Avatar person={p} /><i data-activity={p.disconnected ? 'offline' : p.state} /></span>
              <span className="rw-meta"><strong>{p.name}</strong>
                <small>{[p.profile?.title || (p.leads && t('room.leader')) || p.cli, p.host.name].filter(Boolean).join(' · ')}</small>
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

export function Knowledge({ people, manage, library }: {
  people: Person[]; manage: (id: string) => void; library: (panel: 'skills' | 'memory') => void
}) {
  const t = useT()
  return <div className="rw-knowledge">
    <h2>{t('room.library')}</h2>
    {(['memory', 'skills'] as const).map(key => <button key={key} className="rw-resource" onClick={() => library(key)}>
      {key === 'skills' ? <Zap /> : <Library />}
      <span><strong>{t(`tools.${key}`)}</strong><small>{t(key === 'memory' ? 'room.memoryHint' : 'room.skillHint')}</small></span><ChevronRight />
    </button>)}
    <h2>{t('room.settings')}</h2><p className="rw-note">{t('room.perMember')}</p>
    {people.map(p => <button className="rw-resource" key={p.id} onClick={() => manage(p.id)}>
      <Avatar person={p}/><span><strong>{p.name}</strong>
        <small>{t('room.resources', { n: p.profile?.skillIds?.length ?? 0, k: p.profile?.memoryIds?.length ?? 0 })}</small></span><Pencil size={16}/>
    </button>)}
    {!people.length && <p className="rw-note"><Users size={16}/>{t('room.empty')}</p>}
  </div>
}
