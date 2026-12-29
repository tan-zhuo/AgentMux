import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { conversationItems } from '../../lib/conversation'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { intakeMessageText } from './intakeMessageText'
import type { useRoomFeed } from './useChannels'
import { useMessageLabels } from './messageLabels'

function highlightMatches(row: HTMLElement, query: string) {
  const highlight = new Highlight()
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node && highlight.size < 100;) {
    // Treat a code snippet as one string even when syntax tokens have their
    // own spans. Don't join unrelated captions, controls or adjacent snippets.
    const root = node.parentElement?.closest('code') ?? node
    const parts: {node: Node; start: number}[] = []
    let raw = ''
    do {
      parts.push({node, start: raw.length})
      raw += node.textContent ?? ''
      node = walker.nextNode()
    } while (node && root.contains(node))
    let text = raw.normalize('NFKC').toLowerCase()
    if (text.length !== raw.length) text = raw.toLowerCase()
    if (text.length !== raw.length) continue
    let part = 0
    for (let at = text.indexOf(query); at !== -1 && highlight.size < 100; at = text.indexOf(query, at + query.length)) {
      const end = at + query.length
      const range = new Range()
      while (parts[part + 1]?.start <= at) part++
      range.setStart(parts[part].node, at - parts[part].start)
      while (parts[part + 1]?.start < end) part++
      range.setEnd(parts[part].node, end - parts[part].start)
      highlight.add(range)
    }
  }
  return highlight
}

export function MessageFinder({feed, close}: {feed: ReturnType<typeof useRoomFeed>; close: () => void}) {
  const tx = useMessageLabels()
  const t = useT()
  const fmt = useFmt()
  const lang = useI18n(s => s.lang)
  const [value, type] = useState('')
  const [selected, choose] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const query = value.trim().normalize('NFKC').toLowerCase()
  const indexRows = useMemo(() => {
    return conversationItems(feed.messages, feed.runs).map(item => {
      const text = item.kind === 'post' ? [item.message.text, ...(item.message.attachments ?? []).map(f => f.name)].join(' ') : item.kind === 'answer' ? item.task.result :
        item.kind === 'delivery' ? [item.event.name, item.event.body, item.event.sha].join(' ') :
        item.kind === 'intake' ? Object.values(intakeMessageText(item, lang, fmt)).join(' ') : item.turn.text
      return { key:(item.kind === 'answer' ? 'rw-answer-' : 'rw-') + item.key,
        text:text?.normalize('NFKC').toLowerCase() ?? '' }
    }).reverse()
  }, [feed.messages, feed.runs, lang, fmt])
  const hits = useMemo(() => query ? indexRows.filter(row => row.text.includes(query)).map(row => row.key) : [], [query, indexRows])
  const index = Math.max(0, hits.indexOf(selected))
  const current = hits[index]
  function move(by: number) {
    if (hits.length) choose(hits[(index + by + hits.length) % hits.length])
  }
  useLayoutEffect(() => {
    if (!current) return
    const row = document.getElementById(current)
    if (!row) return
    row.setAttribute('data-match','true')
    row.scrollIntoView({ block:'center', behavior:'instant' })
    // Highlight the matching text without rewriting any message HTML. On
    // older webviews the row outline remains the navigation fallback.
    const registry = window.CSS?.highlights
    let observer: MutationObserver | undefined
    let frame = 0
    if (registry && typeof Highlight !== 'undefined') {
      const paint = () => {
        frame = 0
        registry.set('agentmux-query', highlightMatches(row, query))
      }
      paint()
      // Lazy tokenization replaces the original text nodes, invalidating
      // their ranges. Repaint only this hit without scrolling it again.
      observer = new MutationObserver(() => {
        if (!frame) frame = requestAnimationFrame(paint)
      })
      observer.observe(row, {subtree:true, childList:true, characterData:true})
    }
    return () => {
      observer?.disconnect()
      if (frame) cancelAnimationFrame(frame)
      row.removeAttribute('data-match')
      registry?.delete('agentmux-query')
    }
  }, [current, query, indexRows])
  useEffect(() => {
    input.current?.focus()
    function back(e: Event) {
      if (!e.defaultPrevented) { e.preventDefault(); close() }
    }
    window.addEventListener('phone:back', back)
    return () => window.removeEventListener('phone:back', back)
  }, [close])
  return <div role="search" className="mx-find" onKeyDown={e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    if (!e.nativeEvent.isComposing && e.key === 'Enter') { e.preventDefault(); move(e.shiftKey ? -1 : 1) }
  }}>
    <label className="mx-search">
      <Search size={16}/><input type="text" ref={input} value={value} aria-label={tx('loaded')} placeholder={tx('loaded')}
        onChange={e => {type(e.target.value); choose('')}}/>
      {query && <output>{current ? index + 1 : 0} / {hits.length}</output>}
    </label>
    <button className="rw-icon" aria-label={tx('previous')} title={tx('previous')} disabled={hits.length < 2} onClick={() => move(1)}><ChevronUp/></button>
    <button className="rw-icon" aria-label={tx('next')} title={tx('next')} disabled={hits.length < 2} onClick={() => move(-1)}><ChevronDown/></button>
    {feed.older && <button className="rw-link" disabled={feed.paging} onClick={() => void feed.more()}>{t('room.older')}</button>}
    <button className="rw-icon" aria-label={t('common.close')} onClick={close}><X/></button>
  </div>
}
