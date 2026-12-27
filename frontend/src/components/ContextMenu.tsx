import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { errText } from '../lib/api'
import { usePresence } from '../lib/motion'
import { useAppStore } from '../store/useAppStore'
import { useContextMenu, type MenuItem } from '../store/useContextMenu'
import { useT } from '../store/useI18n'
import './feedback.css'

function tidy(items: MenuItem[]) {
  const out: MenuItem[] = []
  for (const item of items) {
    if (!item || (!item.label && !out.at(-1)?.label)) continue
    out.push(item)
  }
  if (!out.at(-1)?.label) out.pop()
  return out
}

export function ContextMenu() {
  const t = useT()
  const { open, x, y, items: raw, hide } = useContextMenu()
  const items = useMemo(() => tidy(raw), [raw])
  const { value: held } = usePresence(open ? items : null, 120)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const [cursor, setCursor] = useState(-1)

  // The safe area is also the absolute positioning parent. Recompute when
  // the menu wraps or a software keyboard changes the visible viewport.
  useLayoutEffect(() => {
    const el = menu.current
    const frame = el?.parentElement
    if (!open || !el || !frame) return
    const viewport = window.visualViewport
    const place = () => {
      const bounds = frame.getBoundingClientRect()
      const left = Math.max(bounds.left, viewport?.offsetLeft ?? 0)
      const top = Math.max(bounds.top, viewport?.offsetTop ?? 0)
      const right = viewport ? Math.min(bounds.right, viewport.offsetLeft + viewport.width - 8) : bounds.right
      const bottom = viewport ? Math.min(bounds.bottom, viewport.offsetTop + viewport.height - 8) : bounds.bottom
      el.style.setProperty('--menu-w', Math.max(0, right - left) + 'px')
      el.style.maxHeight = Math.max(0, bottom - top) + 'px'
      const px = Math.max(left, Math.min(x, right - el.offsetWidth))
      const py = Math.max(top, Math.min(y, bottom - el.offsetHeight))
      el.style.left = px - bounds.left + 'px'
      el.style.top = py - bounds.top + 'px'
      el.style.transformOrigin = (x - px) + 'px ' + (y - py) + 'px'
    }
    place()
    el.scrollTop = 0
    setCursor(-1)
    const observer = new ResizeObserver(place)
    observer.observe(frame)
    observer.observe(el)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => {
      observer.disconnect()
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
    }
  }, [open, items, x, y])

  // Take keyboard ownership from xterm and restore its focus only if the
  // selected command hasn't already opened a dialog or another editor.
  useLayoutEffect(() => {
    const el = menu.current
    if (!open || !el) return
    const trigger = document.activeElement
    el.focus({ preventScroll: true })
    return () => {
      queueMicrotask(() => {
        const current = document.activeElement
        if (current !== document.body && !el.contains(current)) return
        if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
      })
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) hide()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('wheel', outside, true)
    window.addEventListener('blur', hide)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('wheel', outside, true)
      window.removeEventListener('blur', hide)
    }
  }, [open, hide])

  async function activate(item?: MenuItem) {
    if (!open || !item?.label || item.disabled) return
    hide()
    try {
      await item.onSelect?.()
    } catch (error) {
      useAppStore.getState().toast('error', errText(error))
    }
  }

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return
    const key = event.key
    if (key === 'Escape' || key === 'Tab') hide()
    else if (key === 'Enter' || key === ' ') void activate(items[cursor])
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
      const enabled = items.flatMap((item, i) => item.label && !item.disabled ? [i] : [])
      if (enabled.length) {
        const at = enabled.indexOf(cursor)
        const last = enabled.length - 1
        const next = key === 'Home' ? 0 : key === 'End' ? last :
          key === 'ArrowDown' ? (at + 1) % enabled.length : at > 0 ? at - 1 : last
        setCursor(enabled[next])
        menu.current?.children[enabled[next]]?.scrollIntoView({ block: 'nearest' })
      }
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  const shown = open ? items : held
  if (!shown?.length) return null
  const hasIcons = shown.some(item => !!item.icon)
  return (
    <div className="am-menu-anchor">
      <div ref={menu} inert={!open} role="menu" aria-label={t('common.more')} tabIndex={-1}
        aria-activedescendant={cursor >= 0 ? id + cursor : undefined}
        className={'am-menu ' + (open ? 'animate-pop-in' : 'animate-pop-out')}
        onKeyDown={onKey} onContextMenu={e => e.preventDefault()}>
        {shown.map((item, i) => item.label ? (
          <button key={i} id={id + i} role="menuitem" type="button" tabIndex={-1}
            disabled={item.disabled} data-danger={item.danger} data-active={i === cursor}
            data-help={!!item.hint && item.hint.length > 18}
            onMouseMove={() => setCursor(item.disabled ? -1 : i)}
            onMouseDown={e => e.preventDefault()} onClick={() => void activate(item)}>
            {item.icon ? <item.icon size={16} /> : hasIcons && <i />}
            <span>{item.label}</span>
            {item.hint && <small>{item.hint}</small>}
          </button>
        ) : <div key={i} role="separator" />)}
      </div>
    </div>
  )
}
