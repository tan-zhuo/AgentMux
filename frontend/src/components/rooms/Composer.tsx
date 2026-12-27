import { AtSign, ChartNoAxesColumn, ChevronDown, CornerDownLeft, Crown, SendHorizontal, UserPlus, Users, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { errText, rooms } from '../../lib/api'
import { matchesMention, parseMentions, type Person, type RoomMessage } from '../../lib/rooms'
import { useT } from '../../store/useI18n'
import { Avatar } from './RoomParts'

export interface Draft { ids: string[]; text: string }

export function Composer({ room, people, draft, change, review, post, progress, disabled, configure }: {
  room: string; people: Person[]; draft: Draft; change: (next: Draft) => void; review: (p: Person[], text: string) => void
  post: (message: RoomMessage) => void; progress: (ids: string[]) => void; disabled: boolean; configure: () => void
}) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState('')
  const [picker, setPicker] = useState<'all' | 'leads' | 'inline'>()
  const [index, highlight] = useState(0)
  const [cursor, at] = useState(0)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const shell = useRef<HTMLDivElement>(null)
  const { ids, text } = draft
  const match = text.slice(0, cursor).match(/(?:^|\s)[@＠]([^\s@＠，。！？、,!?;]*)$/u)
  const byId = new Map(people.map(p => [p.id, p]))
  const search = picker === 'inline' ? match?.[1] ?? '' : ''
  const list = (picker === 'leads' ? people.filter(p => p.leads) : matchesMention(people, search))
    .filter(p => !ids.includes(p.id))
  const reports = people.filter(p => p.profile?.managerId && ids.includes(p.profile.managerId) && !ids.includes(p.id))
  const parsed = parseMentions(text, people)
  const targeted = !!(ids.length || parsed.ids.length || parsed.unresolved.length)
  const asking = /^(?:\/status|\/?进度|\/?進度|进度如何|進度如何|汇报进度|回報進度|進捗)[?？!！。]?$/i.test(parsed.body)
  function type(next: string, position: number) {
    change({ ids, text: next })
    warn('')
    at(position)
    highlight(0)
    setPicker(/(?:^|\s)[@＠][^\s@＠，。！？、,!?;]*$/u.test(next.slice(0, position)) ? 'inline' : undefined)
  }
  function add(next: Person[]) {
    const selected = [...new Set([...ids, ...next.map(p => p.id)])]
    if (selected.length > 12) { warn(t('room.limit')); setPicker(undefined); return }
    const start = match && picker ? cursor - match[1].length - 1 : cursor
    at(start)
    change({ ids: selected, text: text.slice(0, start) + text.slice(cursor) })
    setPicker(undefined)
    warn('')
    requestAnimationFrame(() => {
      textarea.current?.focus()
      textarea.current?.setSelectionRange(start, start)
    })
  }
  function toggle(kind: 'leads' | 'all') {
    highlight(0)
    const heads = people.filter(p => p.leads)
    if (kind === 'leads' && heads.length === 1) return add(heads)
    setPicker(picker === kind ? undefined : kind)
  }
  useEffect(() => {
    if (!picker) return
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !shell.current?.contains(e.target)) setPicker(undefined)
    }
    const back = (e: Event) => { if (!e.defaultPrevented) { e.preventDefault(); setPicker(undefined) } }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('phone:back', back)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('phone:back', back)
    }
  }, [picker])
  useEffect(() => {
    shell.current?.querySelector('[role=option][aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index, search])
  async function submit() {
    if (busy || disabled || !text.trim()) return
    setPicker(undefined)
    warn('')
    if (parsed.unresolved.length) return warn(t('room.unresolved') + ' · @' + parsed.unresolved.join(' @'))
    const chosen = [...new Set([...ids, ...parsed.ids])]
    if (chosen.some(id => !byId.has(id))) return warn(t('room.missing'))
    if (asking) {
      progress(chosen)
      change({ ids: [], text: '' })
      return
    }
    if (chosen.length > 12) return warn(t('room.limit'))
    if (!parsed.body) return warn(t('room.goal'))
    if (chosen.length) return review(chosen.map(id => byId.get(id)!), parsed.body)
    setBusy(true)
    try {
      const message = await rooms.post(room, text.trim())
      post(message)
      change({ ids: [], text: '' })
    } catch (e) { warn(errText(e)) }
    finally { setBusy(false) }
  }
  return <div className="rw-compose" ref={shell}>
    {error && <p role="alert">{error}</p>}
    <div className="rw-box">
      {picker && <div className="rw-picker" role="listbox" id="room-picks" aria-label={t('room.mention')}>
        <div className="rw-row"><small>{t(picker === 'leads' ? 'room.leadPick' : 'room.mention')}</small>
          {picker === 'all' && people.length > 1 && people.length <= 12 &&
            <button className="rw-link" onClick={() => add(people)}><Users size={14}/>{t('room.allMembers')}</button>}
          <button className="rw-icon" aria-label={t('common.close')} onClick={() => setPicker(undefined)}><X /></button>
        </div>
        {list.map((p, i) => <button role="option" key={p.id} id={'room-option-' + i} aria-selected={index === i}
          className="rw-option" onClick={() => add([p])}>
          <Avatar person={p} size={30}/><span className="rw-meta"><strong>{p.name}</strong>
            <small>{[p.profile?.title, p.department, p.project.name, p.host.name, p.cli].filter(Boolean).join(' · ')}</small></span>
          {p.leads && <Crown size={15}/>} {index === i && <CornerDownLeft size={15}/>}
        </button>)}
        {!list.length && <p className="rw-note">{t(picker === 'leads' ? 'room.noLead' : 'room.noMatch')}
          {picker === 'leads' && <button className="rw-link" onClick={() => { setPicker(undefined); configure() }}>{t('room.settings')}</button>}</p>}
      </div>}
      {ids.length > 0 && <div className="rw-picks">
        {ids.map(id => <button key={id} title={t('room.remove')} onClick={() => change({ text, ids: ids.filter(i => i !== id) })}>
          @{byId.get(id)?.name || t('room.missing')} <X size={13} />
        </button>)}
        {reports.length > 0 && <button onClick={() => add(reports)}><UserPlus size={14} />{t('room.invite')} · {reports.length}</button>}
      </div>}
      <textarea ref={textarea} rows={2} disabled={disabled || busy} placeholder={t('room.compose')} aria-label={t('room.compose')}
        aria-autocomplete="list" aria-controls={picker ? 'room-picks' : undefined}
        aria-activedescendant={picker && list[index] ? 'room-option-' + index : undefined}
        value={text} maxLength={4000} onChange={e => type(e.target.value, e.target.selectionStart)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (picker && e.key === 'Escape') { e.preventDefault(); setPicker(undefined); return }
          if (picker && list.length && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault()
            highlight(i => (i + (e.key === 'ArrowUp' ? -1 : 1) + list.length) % list.length)
            return
          }
          if (picker && list[index] && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
            if (picker === 'inline' && list.length > 1 && !index && e.key === 'Enter' && parsed.unresolved.length) {
              e.preventDefault()
              warn(t('room.unresolved'))
              return
            }
            e.preventDefault(); add([list[index]]); return
          }
          if (e.key === 'Enter' && !e.shiftKey && (e.ctrlKey || e.metaKey || !matchMedia('(pointer:coarse)').matches)) {
            e.preventDefault()
            void submit()
          }
        }} />
      <div className="rw-compose-bar">
        <button className="rw-icon" aria-label={t('room.mention')} title={t('room.mention')} onClick={() => toggle('all')}><AtSign /></button>
        <button className="rw-link" onClick={() => toggle('leads')} title={t('room.leadPick')}><Crown />@{t('room.leader')}<ChevronDown size={13}/></button>
        <button className="rw-link" title={t('room.summary')} aria-label={t('room.summary')} onClick={() => { setPicker(undefined); progress(ids) }}><ChartNoAxesColumn /><span>{t('room.summary')}</span></button>
        <small>{t(!targeted ? 'room.note' : 'room.readonly')}</small>
        <button className="rw-btn rw-primary" disabled={disabled || busy || !text.trim()} onClick={() => void submit()}>
          {t(asking ? 'room.summary' : targeted ? 'room.next' : 'room.send')}<SendHorizontal /></button>
      </div>
    </div>
  </div>
}
