import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Ellipsis, SmilePlus } from 'lucide-react'
import { errText, rooms } from '../../lib/api'
import { reactionChoices } from '../../lib/expressions'
import type { RoomMessage } from '../../lib/rooms'
import { useT } from '../../store/useI18n'

const interactive = 'button, a, input, textarea, summary, details, pre, code, .rw-attachments, .rw-photo-viewer'

type Props = {
  message: RoomMessage
  agent?: string
  attempt?: number
  stage?: number
  enabled?: boolean
  merge: (messages: RoomMessage[]) => Promise<void>
  children: ReactNode
  actions?: ReactNode
  receipt?: ReactNode
  copy?: ReactNode
}

export function Bubble({ message, agent = '', attempt = 0, stage = 0, enabled = true, merge, children, actions, receipt, copy }: Props) {
  const t = useT()
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [open, show] = useState(false)
  const [context, setContext] = useState(false)
  const press = useRef<{ x: number; y: number; timer: number } | null>(null)
  const clearPress = () => {
    clearTimeout(press.current?.timer)
    press.current = null
  }
  useLayoutEffect(() => clearPress, [])
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const mine = (enabled ? message.reactions ?? [] : []).filter(r => (r.agentId || '') === agent && (r.attempt || 0) === attempt && (r.stage || 0) === stage)
    .map(r => r.emoji)
  async function react(emoji: string) {
    if (busy) return
    wait(true)
    show(false)
    warn('')
    try { await merge([await rooms.react(message, agent, attempt, emoji, !mine.includes(emoji), stage)]) }
    catch (e) { warn(errText(e)) }
    finally { wait(false) }
  }
  // The same reaction picker can be opened by touch and keyboard. Let the
  // browser handle scrolling, interactive elements and existing selections.
  function hold(e: ReactPointerEvent<HTMLDivElement>) {
    clearPress()
    if (!enabled || busy || open || !e.isPrimary || e.pointerType !== 'touch') return
    if (!(e.target instanceof Element) || e.target.closest(interactive)) return
    if (!e.target.closest('.rw-balloon, .rw-sticker') || window.getSelection()?.toString()) return
    press.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => {
      press.current = null
      setContext(false)
      if (button.current && !button.current.disabled && !window.getSelection()?.toString()) show(true)
    }, 420) }
  }
  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const point = press.current
    if (point && Math.hypot(e.clientX - point.x, e.clientY - point.y) > 9) clearPress()
  }
  useLayoutEffect(() => {
    const el = menu.current
    const trigger = button.current
    if (!open || !el || !trigger) return
    const position = () => {
      const r = trigger.getBoundingClientRect()
      const edge = trigger.closest('.rw-scroll')?.getBoundingClientRect()
      if (edge && (r.bottom < edge.top || r.top > edge.bottom || !r.width)) { show(false); return }
      const { offsetWidth, offsetHeight } = el
      // Leave the message readable. Only anchor to the icon itself if a very
      // tall message leaves too little room on both sides of the bubble.
      const row = trigger.closest('.rw-balloon-row')?.getBoundingClientRect() ?? r
      const gap = 8
      const fits = offsetHeight + gap * 2
      const target = row.top >= fits || innerHeight - row.bottom >= fits ? row : r
      const top = target.top >= fits ? target.top - offsetHeight - gap : target.bottom + gap
      el.style.top = Math.max(gap, Math.min(innerHeight - offsetHeight - gap, top)) + 'px'
      el.style.left = Math.max(8, Math.min(innerWidth - offsetWidth - 8, r.left + r.width / 2 - offsetWidth / 2)) + 'px'
    }
    position()
    const dismiss = (e: Event) => {
      if (!e.defaultPrevented) {
        e.preventDefault()
        show(false)
        trigger.focus({ preventScroll: true })
      }
    }
    const outside = (e: Event) => {
      // Releasing a long press focuses the tabIndex=-1 article after the
      // picker is already open. Keep it until the next actual outside press.
      if (e.type === 'focusin' && e.target === trigger.closest('.rw-message')) return
      if (e.target instanceof Node && !trigger.contains(e.target) && !el.contains(e.target)) show(false)
    }
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss(e)
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const buttons = [...el.querySelectorAll('button')].filter(b => b.getClientRects().length)
        if (!buttons.length) return
        const i = buttons.findIndex(b => b === document.activeElement)
        buttons[(i + buttons.length + (e.key === 'ArrowLeft' ? -1 : 1)) % buttons.length].focus()
      }
    }
    if (trigger.matches(':focus-visible')) el.querySelector('button')?.focus({ preventScroll: true })
    window.addEventListener('pointerdown', outside)
    window.addEventListener('focusin', outside)
    window.addEventListener('phone:back', dismiss)
    window.addEventListener('keydown', keys)
    let frame = 0
    function schedule() {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; position() })
    }
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    window.visualViewport?.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('focusin', outside)
      window.removeEventListener('phone:back', dismiss)
      window.removeEventListener('keydown', keys)
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      window.visualViewport?.removeEventListener('resize', schedule)
    }
  }, [open])
  return <>
    <div className="rw-balloon-row" onPointerDown={hold} onPointerMove={move} onPointerUp={clearPress}
      onPointerCancel={clearPress} onPointerLeave={clearPress} onContextMenu={e => {
        if (!enabled || busy || window.getSelection()?.toString() ||
            !(e.target instanceof Element) || e.target.closest(interactive)) return
        if (!e.target.closest('.rw-balloon,.rw-sticker')) return
        e.preventDefault()
        clearPress()
        setContext(true)
        show(true)
      }}>
      {children}{receipt}
      <div className="rw-message-tools">
        {enabled && <button className="rw-react-toggle" ref={button} title={t('room.react')} aria-label={t('room.react')}
          aria-expanded={open} disabled={busy} onClick={() => { setContext(false); show(!open) }}><SmilePlus size={17}/><Ellipsis className="mx-touch-actions" size={17}/></button>}
        {actions}{copy}
      </div>
    </div>
    {mine.length > 0 && <div className="rw-reactions">
      {mine.map(emoji => <button className="rw-reaction-chip" data-reaction={emoji} key={emoji} disabled={busy}
        aria-label={t('room.undoReact', { emoji })} title={t('room.undoReact', { emoji })} onClick={() => void react(emoji)}>
        <span>{emoji}</span>{t('room.me')}</button>)}
    </div>}
    {error && <small role="alert">{error}</small>}
    {open && createPortal(<div ref={menu} className="rw-react-menu" data-context={context} role="group" aria-label={t('room.react')}>
      {reactionChoices.map(emoji => <button key={emoji} data-reaction={emoji} aria-pressed={mine.includes(emoji)}
        onClick={() => void react(emoji)}>{emoji}</button>)}
      {(copy || actions) && <div className="rw-touch-commands" onClick={e => {
        if (e.target instanceof Element && e.target.closest('.rw-reply-action')) show(false)
      }}>{actions}{copy}</div>}
    </div>, document.body)}
  </>
}
