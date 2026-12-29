import { Pin, Plus, Search, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { stickerTitle } from '../../lib/expressions'
import { useFmt, useT } from '../../store/useI18n'
import { useMessageLabels } from './messageLabels'
import { GroupBadge } from './GroupBadge'
import type { Channels } from './useChannels'
import type { ChatSession } from './chatSession'

type Filter = 'all' | 'groups' | 'contacts' | 'pinned'
const filters: Filter[] = ['all', 'groups', 'contacts', 'pinned']

export function RoomLinks({ channels, open, drafts, members, create }: {
  channels: Channels
  open: () => void
  drafts?: Map<string, ChatSession>
  members?: (query: string) => ReactNode
  create?: () => void
}) {
  const t = useT()
  const tx = useMessageLabels()
  const fmt = useFmt()
  const { directory, previews, pins, pin } = channels
  const [query, search] = useState('')
  const [filter, select] = useState<Filter>('all')
  const profiles = new Map(directory.profiles.map(p => [p.agentId, p]))
  const groups = [{ id: 'all', name: t('room.all'), topic: t('room.topic'), memberIds: [] }, ...directory.groups]
    .filter(g => filter !== 'pinned' || pins.includes(g.id))
    .filter(g => [g.name, g.topic].some(text => text?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
    .sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)) ||
      (previews.get(b.id)?.at ?? 0) - (previews.get(a.id)?.at ?? 0))
  const today = fmt.date(Date.now() / 1000)
  return <section className="rw-links">
    <div className="mx-search-row">
      <label className="mx-search">
        <Search size={16}/>
        <input type="text" role="searchbox" value={query} placeholder={tx('find')} aria-label={tx('find')}
          onChange={e => search(e.target.value)} onKeyDown={e => {
            if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); search('') }
          }}/>
        {query && <button type="button" aria-label={t('overview.clear')} onClick={() => search('')}><X size={15}/></button>}
      </label>
      {create && <button className="mx-add" aria-label={t('room.create')} title={t('room.create')} onClick={create}><Plus size={19}/></button>}
    </div>
    <div className="mx-filters">
      {filters.filter(key => key !== 'contacts' || members).map(key =>
        <button key={key} aria-pressed={filter === key} onClick={() => select(key)}>{tx(key)}</button>)}
    </div>
    <div className="mx-channels">
      {filter !== 'contacts' && groups.map(group => {
        const latest = previews.get(group.id)
        const sender = latest?.agentId ? profiles.get(latest.agentId)?.nickname || latest.name : latest?.name || t('room.me')
        const draft = channels.id !== group.id && drafts?.get(group.id)?.draft().text.trim()
        const summary = draft || (latest ? [sender, latest.sticker ? '[' + stickerTitle(latest.sticker, t) + ']' : latest.text].filter(Boolean).join(' · ') :
          group.topic || t('room.members') + ' · ' + group.memberIds.length)
        const stamp = latest && latest.at / 1000
        const pinned = pins.includes(group.id)
        return <div key={group.id} className="mx-channel-row">
          <button className="d-nav-item rw-channel" aria-pressed={channels.id === group.id}
            title={group.name} onClick={() => { channels.pick(group.id); open() }}>
            <GroupBadge id={group.id} name={group.name}/>
            <span className="rw-channel-info">
              <span className="rw-channel-title">
                <strong>{group.name}</strong>
                {pinned && <Pin className="mx-pinned" size={12} fill="currentColor"/>}
                {stamp != null && <time dateTime={new Date(stamp * 1000).toISOString()} title={fmt.dateTime(stamp)}>
                  {fmt.date(stamp) === today ? fmt.shortTime(stamp) : fmt.shortDate(stamp)}
                </time>}
              </span>
              <span className="rw-channel-summary">
                {draft && <em>[{tx('draft')}]</em>}<span>{summary}</span>
                {latest?.status && !draft && <small data-status={latest.status}>{t(`team.${latest.status}`)}</small>}
              </span>
            </span>
          </button>
          <button className="mx-pin" aria-label={tx(pinned ? 'unpin' : 'pin') + ' ' + group.name}
            title={tx(pinned ? 'unpin' : 'pin')} aria-pressed={pinned} onClick={() => pin(group.id)}>
            <Pin size={15}/></button>
        </div>
      })}
      {!groups.length && (filter === 'pinned' || filter === 'groups') && <p className="rw-note">{t('room.noMatch')}</p>}
      {(filter === 'all' || filter === 'contacts') && members?.(query.trim())}
    </div>
  </section>
}
