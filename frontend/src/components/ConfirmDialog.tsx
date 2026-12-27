import clsx from 'clsx'
import { AlertTriangle, Info, ShieldAlert } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { modalKey } from '../lib/modal'
import { tAround } from '../lib/i18n'
import { usePresence } from '../lib/motion'
import { useConfirm, type ConfirmTone } from '../store/useConfirm'
import { useT } from '../store/useI18n'
import { Button, inputClass } from './ui'

const toneStyle: Record<
  ConfirmTone,
  { icon: typeof Info; ring: string; text: string; bg: string }
> = {
  danger: {
    icon: ShieldAlert,
    ring: 'border-danger/40',
    text: 'text-danger',
    bg: 'bg-danger/10',
  },
  warning: {
    icon: AlertTriangle,
    ring: 'border-warn/40',
    text: 'text-warn',
    bg: 'bg-warn/10',
  },
  info: {
    icon: Info,
    ring: 'border-accent-dim',
    text: 'text-accent',
    bg: 'bg-accent/10',
  },
}

/**
 * The application's confirmation prompt.
 *
 * It replaces window.confirm, which renders as an unstyled OS box with an "OK"
 * button that says nothing about what is being agreed to. Here the button names
 * the action, the consequences are listed, and the few operations that destroy
 * remote state can require the name to be typed.
 */
export function ConfirmDialog() {
  const t = useT()
  const live = useConfirm((s) => s.request)
  const settle = useConfirm((s) => s.settle)
  // Held for a beat after it is answered, so the sheet can leave properly.
  const { value: request, exiting } = usePresence(live)

  const [typed, setTyped] = useState('')
  const dialog = useRef<HTMLDivElement>(null)

  const tone = request?.tone ?? 'danger'
  const style = toneStyle[tone]
  const Icon = style.icon
  const needsText = !!request?.requireText
  const ready = !needsText || typed.trim() === request?.requireText

  // Never infer consent from Enter on the window. Start on Cancel or the
  // required text field and let the focused button handle activation.
  useLayoutEffect(() => {
    if (!request || exiting) return
    setTyped('')
    const previous = document.activeElement
    dialog.current?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true })
    return () => {
      queueMicrotask(() => {
        if (previous instanceof HTMLElement && previous.closest('[aria-modal=true]') && previous.isConnected) {
          previous.focus({ preventScroll: true })
        }
      })
    }
  }, [request, exiting])

  if (!request) return null

  // Split rather than interpolated: the name is set in mono inside the sentence,
  // and where that sentence puts it differs by language.
  const typePrompt = tAround(t('confirm.typeToConfirm'), 'text')

  return (
    <div
      className={clsx(
        'am-confirm-backdrop fixed inset-0 z-80 flex items-center justify-center bg-black/50 backdrop-blur-[3px]',
        // Inert while it fades, or the click after an answer is swallowed.
        exiting ? 'animate-fade-out pointer-events-none' : 'animate-fade-in',
      )}
      onClick={() => !exiting && settle(false)}
      role="presentation"
    >
      <div
        ref={dialog}
        tabIndex={-1}
        inert={exiting}
        onKeyDown={e => modalKey(e, () => settle(false))}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        onClick={(e) => e.stopPropagation()}
        className={clsx(
          'am-confirm',
          exiting ? 'animate-sheet-out pointer-events-none' : 'animate-sheet-in',
        )}
      >
        <div key={request.id} className="am-confirm-body" tabIndex={0}>
          <span
            className={clsx(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-card border',
              'shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]',
              style.ring,
              style.bg,
              style.text,
            )}
          >
            <Icon size={17} />
          </span>
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <h2 id="confirm-title" className="text-[16px] font-semibold text-ink-100">
              {request.title}
            </h2>
            <p id="confirm-message" className="mt-1 text-sm leading-relaxed text-ink-300">{request.message}</p>

            {request.points && request.points.length > 0 && (
              <ul className="mt-2.5 space-y-1">
                {request.points.map((p) => (
                  <li key={p} className="flex gap-2 text-[13px] leading-relaxed text-ink-300">
                    <span className={clsx('mt-[6px] h-1 w-1 shrink-0 rounded-capsule bg-current', style.text)} />
                    <span className="min-w-0">{p}</span>
                  </li>
                ))}
              </ul>
            )}

            {request.reassurance && (
              <p className="mt-2.5 rounded-control border hairline bg-ink-800 px-2.5 py-1.5 text-[13px] leading-relaxed text-ink-300">
                {request.reassurance}
              </p>
            )}

            {needsText && (
              <label className="mt-3 block">
                <span className="mb-1 block text-[13px] text-ink-300">
                  {typePrompt[0]}
                  <span className="font-mono text-ink-200">{request.requireText}</span>
                  {typePrompt[1]}
                </span>
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && ready) {
                      e.preventDefault()
                      settle(true)
                    }
                  }}
                  className={clsx(inputClass, 'font-mono')}
                  placeholder={request.requireText}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t hairline bg-ink-900/50 px-4 py-3">
          <Button onClick={() => settle(false)}>
            {request.cancelLabel ?? t('common.cancel')}
          </Button>
          <Button
            variant={tone === 'info' ? 'primary' : 'danger'}
            disabled={!ready}
            onClick={() => settle(true)}
          >
            {request.confirmLabel ?? t('confirm.confirm')}
          </Button>
        </div>
      </div>
    </div>
  )
}
