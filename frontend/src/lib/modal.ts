import type { KeyboardEvent } from 'react'
import { useContextMenu } from '../store/useContextMenu'

// Keep Escape local to the topmost sheet. A native button already translates
// Enter/Space into its own action, including the Cancel button.
export function modalKey(e: KeyboardEvent<HTMLElement>, close: () => void) {
  if (e.defaultPrevented || e.nativeEvent.isComposing || useContextMenu.getState().open) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    close()
    return
  }
  if (e.key !== 'Tab') return
  const dialog = e.currentTarget
  const controls = [...dialog.querySelectorAll<HTMLElement>(
    'button, a[href], input, select, textarea, [tabindex], [contenteditable=true]',
  )].filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length)
  const first = controls[0]
  const last = controls.at(-1)
  if (!first || e.target === dialog || e.target === (e.shiftKey ? first : last)) {
    e.preventDefault()
    const next = e.shiftKey ? last : first
    next?.focus()
  }
}
