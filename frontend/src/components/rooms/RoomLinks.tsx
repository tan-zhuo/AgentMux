import { Pin, Plus, Search, X } from 'lucide-react'
import { useState } from 'react'
import { useSearchText } from '../searchText'
import { useAppStore } from '../../store/useAppStore'
import { SelfAvatar } from './SelfProfile'
import { stickerTitle } from '../../lib/expressions'
import { useFmt, useT } from '../../store/useI18n'
import { useMessageLabels } from './messageLabels'
import { GroupBadge } from './GroupBadge'
import type { Channels } from './useChannels'
import type { ChatSession } from './chatSession'

const filters = ['all','pinned'] as const

export function RoomLinks({ channels, open, drafts, mobile, create }: {
  channels: Channels
  open: () => void
  drafts?: Map<string, ChatSession>
  mobile?: boolean
  create?: () => void
}) {
  const t = useT()
  const tx = useMessageLabels()
  const fmt = useFmt()
  const st = useSearchText()
  const { directory, previews, pins, pin } = channels
  const [query, search] = useState('')
  const [filter, select] = useState<typeof filters[number]>('all')
  const profiles = new Map(directory.profiles.map(p => [p.agentId, p]))
  const groups = [{ id: 'all', name: t('room.all'), topic: t('room.topic'), memberIds: [] }, ...directory.groups]
    .filter(g => filter !== 'pinned' || pins.includes(g.id))
    .filter(g => [g.name, g.topic].some(text => text?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
    .sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)) ||
      (previews.get(b.id)?.at ?? 0) - (previews.get(a.id)?.at ?? 0))
  const today = fmt.date(Date.now() / 1000)
  return <section className="rw-links">
    {mobile && <header className="mx-mobile-heading">
      <SelfAvatar size={32}/>
      <h1>{tx('rooms')}</h1>
      <button className="mx-global" data-global-search aria-label={st('search')}
        onClick={() => useAppStore.getState().setPaletteOpen(true)}><Search size={21}/></button>
      {create && <button className="mx-add" aria-label={t('room.create')} onClick={create}><Plus size={23}/></button>}
    </header>}
    <div className="mx-search-row">
      <label className="mx-search">
        <Search size={16}/>
        <input type="text" role="searchbox" value={query} placeholder={tx('find')} aria-label={tx('find')}
          onChange={e => search(e.target.value)} onKeyDown={e => {
            if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); search('') }
          }}/>
        {query && <button type="button" aria-label={t('overview.clear')} onClick={() => search('')}><X size={15}/></button>}
      </label>
      {!mobile && create && <button className="mx-add" aria-label={t('room.create')} title={t('room.create')} onClick={create}><Plus size={19}/></button>}
    </div>
    <div className="mx-filters">
      {filters.map(key =>
        <button key={key} aria-pressed={filter === key} onClick={() => select(key)}>{tx(key)}</button>)}
    </div>
    <div className="mx-channels">
      {groups.map(group => {
        const latest = previews.get(group.id)
        const sender = latest?.agentId ? profiles.get(latest.agentId)?.nickname || latest.name : latest?.name || t('room.me')
        const pending = !mobile && channels.id === group.id ? undefined : drafts?.get(group.id)?.draft()
        const draft = pending?.text.trim() || pending?.files?.[0]?.name
        const preview = latest?.text?.replace(/\x60{3,}[\s\S]*/u,'['+tx('code')+']')
        const summary = draft || (latest ? [sender, latest.sticker ? '[' + stickerTitle(latest.sticker, t) + ']' : preview || latest.attachments?.[0]?.name].filter(Boolean).join(' · ') :
          group.topic || t('room.members') + ' · ' + group.memberIds.length)
        const stamp = latest && latest.at / 1000
        const pinned = pins.includes(group.id)
        return <div key={group.id} className="mx-channel-row">
          <button className="d-nav-item rw-channel" aria-pressed={mobile ? undefined : channels.id === group.id}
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
      {!groups.length && <p className="rw-note">{tx(filter === 'pinned' && !query.trim() ? 'noPinned' : 'noGroups')}</p>}
    </div>
  </section>
}
