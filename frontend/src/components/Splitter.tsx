import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useT } from '../store/useI18n'
import './splitter.css'

type Drag = { id: number; x: number; value: number; latest: number; done?: (active: boolean) => void }

export function Splitter({
  value, min, max, invert, resetTo, label, onChange, onCommit, onDragging, onCancel, onReset, overlay,
}: {
  value: number
  min: number
  max: number
  invert?: boolean
  resetTo: number
  label: string
  onChange: (v: number) => void
  onCommit: (v: number) => void
  onDragging?: (dragging: boolean) => void
  onCancel?: () => void
  onReset?: () => void
  /** Sit on the parent pane's existing border without taking layout space. */
  overlay?: boolean
}) {
  const t = useT()
  const [dragging, setDragging] = useState(false)
  const start = useRef<Drag | null>(null)
  const clamp = (v: number) => Math.round(Math.max(min, Math.min(max, v)))
  const reset = () => onReset ? onReset() : onCommit(resetTo)
  const cancel = useRef<() => void>(undefined)

  // The divider can disappear mid-drag if the window gets too small to dock.
  useEffect(() => () => cancel.current?.(), [])

  function finish(e: PointerEvent, commit: boolean) {
    const drag = start.current
    if (!drag || e.pointerId !== drag.id) return
    start.current = null
    setDragging(false)
    if (commit && drag.latest !== drag.value) {
      onCommit(clamp(drag.latest))
      drag.done?.(false)
    } else {
      cancel.current?.()
    }
    cancel.current = undefined
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title={label + ' · ' + t('layout.adjust')}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        const step = (e.shiftKey ? 40 : 10) * (invert ? -1 : 1)
        if (e.key === 'ArrowLeft') onCommit(clamp(value - step))
        else if (e.key === 'ArrowRight') onCommit(clamp(value + step))
        else if (e.key === 'Home') reset()
        else return
        e.preventDefault()
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary || start.current) return
        // A document link can move under the initial pointer as a pane
        // shrinks. Suppress native drag-and-drop taking over the gesture.
        e.preventDefault()
        e.currentTarget.focus({ preventScroll: true })
        e.currentTarget.setPointerCapture(e.pointerId)
        start.current = { id: e.pointerId, x: e.clientX, value, latest: value, done: onDragging }
        cancel.current = () => {
          if (onCancel) onCancel()
          else onChange(value)
          onDragging?.(false)
        }
        setDragging(true)
        onDragging?.(true)
      }}
      onPointerMove={(e) => {
        const drag = start.current
        if (!drag || e.pointerId !== drag.id) return
        const next = clamp(drag.value + (e.clientX - drag.x) * (invert ? -1 : 1))
        if (next === drag.latest) return
        drag.latest = next
        onChange(next)
      }}
      onPointerUp={e => finish(e, true)}
      onPointerCancel={e => finish(e, false)}
      onLostPointerCapture={e => finish(e, false)}
      className="am-splitter no-drag-region"
      data-edge={overlay ? invert ? 'left' : 'right' : undefined}
      data-dragging={dragging || undefined}
    />
  )
}
