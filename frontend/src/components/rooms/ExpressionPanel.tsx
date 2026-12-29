import { useState, type KeyboardEvent } from 'react'
import { CircleCheck, Clock3, Coffee, Heart, PawPrint, Rocket, Search, Smile, Hand, Star, X } from 'lucide-react'
import { categories, emojiSearchEnter, stickerTitle, isBuiltin, packItems, recentItems, searchEmoji, type Category, type Pack } from '../../lib/expressions'
import { useT } from '../../store/useI18n'
import { Tooltip } from '../Tooltip'
import { Artwork, CustomLibrary } from './Artwork'

// Adapt to grid density after a resize. Arrow navigation only moves focus.
// A click or a native button activation is still required to send a sticker.
function moveInGrid(e: KeyboardEvent<HTMLDivElement>) {
  if (e.nativeEvent.isComposing || !(e.target instanceof HTMLButtonElement)) return
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
  const row = getComputedStyle(e.currentTarget).gridTemplateColumns.split(' ').length
  const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row }
  const items = Array.from(e.currentTarget.querySelectorAll('button'))
  const next = items.indexOf(e.target) + steps[e.key as keyof typeof steps]
  e.preventDefault()
  items[next]?.focus()
}

const groupIcons = { faces: Smile, hands: Hand, nature: PawPrint, hearts: Heart, food: Coffee, work: Rocket }
type Tab = 'emoji' | Pack | 'custom'
const recentKey = 'agentmux.room.expressions'
function readRecents(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(recentKey) || '[]')
    return Array.isArray(saved) ? recentItems(saved.filter(v => typeof v === 'string')) : []
  } catch { return [] }
}
type Props = {
  initial: Tab; insert: (value: string) => boolean; send: (id: string) => Promise<boolean>; close: () => void
}

export function ExpressionPanel({ initial, insert, send, close }: Props) {
  const t = useT()
  const [tab, switchTab] = useState<Tab>(initial)
  const [group, select] = useState<Category | 'recent'>('faces')
  const [query, search] = useState('')
  const [recent, remember] = useState(readRecents)
  const [hovered, hover] = useState('')
  const [sending, setSending] = useState(false)
  function store(list: string[]) {
    remember(list)
    try { localStorage.setItem(recentKey, JSON.stringify(list)) } catch { /* optional history */ }
  }
  async function pick(item: string) {
    if (sending) return
    if (!isBuiltin(item) && !item.startsWith('custom-')) {
      if (insert(item)) store(recentItems(recent, item))
      return
    }
    setSending(true)
    try {
      if (await send(item)) {
        if (isBuiltin(item)) store(recentItems(recent, item))
        close()
      }
    } finally { setSending(false) }
  }
  const stickerTab = tab === 'fox' || tab === 'bun'
  const results = query.trim() ? searchEmoji(query) : group === 'recent' ? recent :
    categories.find(c => c.key === group)!.items.map(item => item.icon)
  const sticker = (id: string) => <button key={id} disabled={sending} data-sticker={id}
    onPointerEnter={() => hover(id)} onPointerLeave={() => hover('')}
    onFocus={() => hover(id)} onBlur={() => hover('')}
    aria-label={stickerTitle(id, t)} onClick={() => void pick(id)}>
    <Artwork id={id} size={74}/>
  </button>
  return <section role="dialog" className="rw-expression-panel" aria-label={t('room.expressions')}
    id="room-expressions" onMouseDown={e => { if (e.target instanceof Element && e.target.closest('button')) e.preventDefault() }}>
    <div className="rw-expression-tabs">
      {(['emoji', 'fox', 'bun', 'custom'] as const).map(key =>
        <button key={key} data-pack={key} aria-label={t(`room.${key}`)} aria-pressed={key === tab} disabled={sending}
          onClick={() => { switchTab(key); hover(''); search('') }}>
          {key === 'emoji' ? <Smile size={18}/> : key === 'custom' ? <Star size={18}/> :
            <Artwork id={key + '-03'} size={25}/>}<span>{t(`room.${key}`)}</span></button>)}
      <button className="rw-panel-close" aria-label={t('common.close')} onClick={close}><X size={16}/></button>
    </div>
    {tab === 'emoji' && <>
      <label className="rw-search-field">
        <Search size={15}/><input className="rw-emoji-search" placeholder={t('room.searchEmoji')} aria-label={t('room.searchEmoji')}
          value={query} maxLength={48} onChange={e => search(e.target.value)} onKeyDown={e => {
            const item = emojiSearchEnter(query, e.nativeEvent)
            if (item) { e.preventDefault(); void pick(item) }
          }}/>
        {query && <button aria-label={t('overview.clear')} onClick={() => search('')}><X size={15}/></button>}
      </label>
      <div className="rw-category">
        {(['recent', ...categories.map(c => c.key)] as const).map(key => {
          const Icon = key === 'recent' ? Clock3 : groupIcons[key]
          return <Tooltip key={key} label={t(`room.${key}`)}>
            <button data-category={key} aria-label={t(`room.${key}`)}
              aria-pressed={!query.trim() && key === group} onClick={() => { select(key); search('') }}><Icon size={18}/></button>
          </Tooltip>
        })}
      </div>
      <div className="rw-palette-scroll" key={group + query}>
        <div className="rw-palette-label">{query.trim() ? t('room.emoji') : t(`room.${group}`)}
          {!query.trim() && group === 'recent' && recent.length > 0 &&
            <button onClick={() => store([])}>{t('room.clearRecent')}</button>}
        </div>
        <div className="rw-emoji-grid" onKeyDown={moveInGrid}>
          {results.map(item => isBuiltin(item) ? sticker(item) :
            <button key={item} data-emoji={item} onClick={() => void pick(item)}>{item}</button>)}
        </div>
        {!results.length && <p className="rw-expression-empty">{t(query.trim() ? 'room.noEmoji' : 'room.recentEmpty')}</p>}
      </div>
    </>}
    {stickerTab && <div className="rw-palette-scroll" key={tab}>
      <div className="rw-palette-label">{t(tab === 'fox' ? 'room.foxTitle' : 'room.bunTitle')}</div>
      <div className="rw-sticker-grid" onKeyDown={moveInGrid}>{packItems(tab).map(sticker)}</div>
    </div>}
    {tab === 'custom' && <CustomLibrary send={id => void pick(id)}/>}
    {(stickerTab || tab === 'custom' || (!query.trim() && group === 'recent')) &&
      <div className="rw-palette-foot"><CircleCheck size={13}/>
        {t('room.stickHint')}
        {hovered && <strong>{stickerTitle(hovered, t)}</strong>}</div>}
  </section>
}
