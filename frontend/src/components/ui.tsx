import clsx from 'clsx'
import { ArrowLeft, X } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { useContext, useEffect, useRef } from 'react'
import { modalKey } from '../lib/modal'
import { useT } from '../store/useI18n'
import { ExitingContext } from '../lib/motion'
import type { AgentStatus } from '../lib/types'
import { Tooltip } from './Tooltip'

import './interface.css'

export const touchHalo = 'touch:relative touch:before:absolute touch:before:-inset-[7px]'

export function Button({
  children,
  onClick,
  variant = 'ghost',
  size = 'md',
  disabled,
  title,
  tip,
  className,
  type = 'button',
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'ghost' | 'danger' | 'subtle'
  size?: 'sm' | 'md'
  disabled?: boolean
  /** The native tooltip. It is on its way out; new code should say `tip`. */
  title?: string
  /** The label shown while the pointer rests on the button — see Tooltip. */
  tip?: string
  className?: string
  type?: 'button' | 'submit'
}) {
  const button = (
    <button
      type={type}
      title={tip ? undefined : title}
      disabled={disabled}
      onClick={onClick}
      data-size={size}
      data-variant={variant}
      className={clsx('am-button', className)}
    >
      {children}
    </button>
  )
  return tip ? <Tooltip label={tip}>{button}</Tooltip> : button
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="am-field block">
      <span>{label}</span>
      {children}
      {hint && <span className="am-hint">{hint}</span>}
    </label>
  )
}

export const inputClass = 'am-input'
export const textareaClass = 'am-input am-textarea'
export const iconButtonClass = 'am-icon-btn'

/**
 * An icon-only button with its name in a tooltip: `iconButtonClass`, the
 * label, and nothing else to remember. The label also becomes the button's
 * accessible name, which a glyph on its own does not have. Colour still
 * belongs to the caller, for the reason given above.
 */
export function IconButton({
  tip,
  className,
  children,
  ...rest
}: Omit<ComponentProps<'button'>, 'title'> & { tip: string }) {
  return (
    <Tooltip label={tip}>
      <button type="button" {...rest} className={clsx(iconButtonClass, className)}>
        {children}
      </button>
    </Tooltip>
  )
}

/**
 * A key cap, for the shortcut hints a palette or a menu shows beside a
 * command. Drawn as a small raised tile the way macOS draws them in menus
 * since 26, rather than as bare glyphs in grey.
 */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={clsx(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] px-1',
        'border border-ink-700/60 bg-ink-800 font-sans text-[10.5px] font-medium text-ink-300',
        'shadow-[inset_0_1px_0_rgb(255_255_255/0.05),0_1px_0_rgb(0_0_0/0.25)]',
        className,
      )}
    >
      {children}
    </kbd>
  )
}

export function Switch({
  checked,
  onChange,
  disabled,
  title,
  label,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  title?: string
  label?: string
}) {
  return (
    <label className={clsx('inline-flex items-center gap-2', disabled && 'opacity-40')}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        title={title}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        aria-label={label ?? title}
        className="am-switch"
      >
        <span />
      </button>
      {label && <span className="text-xs text-ink-200">{label}</span>}
    </label>
  )
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = 'md',
  className,
}: {
  value: T
  onChange: (next: T) => void
  options: Array<{ value: T; label: ReactNode; title?: string }>
  size?: 'sm' | 'md'
  className?: string
}) {
  return (
    <div role="tablist" data-size={size} className={clsx('am-segmented', className)}>
      {options.map(o => <button key={o.value} type="button" role="tab"
        aria-selected={o.value === value} title={o.title} data-pill-key={o.value}
        onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  )
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}) {
  const exiting = useContext(ExitingContext)

  const t = useT()
  const dialog = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = dialog.current
    if (el && !exiting && !el.contains(document.activeElement)) el.focus({ preventScroll: true })
  }, [exiting])

  return (
    // No click-to-dismiss on the backdrop: these hold forms, and losing a
    // half-typed server password to a stray click outside the panel is a worse
    // outcome than having to aim for Cancel. Escape still closes.
    <div
      onMouseDown={(e) => { if (e.target === e.currentTarget) e.preventDefault() }}
      className={clsx(
        'app-modal fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[3px]',
        // The scrim is held for the fade along with the sheet, and a held
        // scrim still covers the window. Without this the first click after
        // a dismissal lands on it and goes nowhere.
        exiting ? 'animate-fade-out pointer-events-none' : 'animate-fade-in',
      )}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        inert={exiting}
        onKeyDown={e => modalKey(e, onClose)}
        aria-label={title}
        role="dialog"
        aria-modal="true"
        className={clsx(
          'am-dialog', wide && 'am-wide',
          exiting ? 'animate-sheet-out pointer-events-none' : 'animate-sheet-in',
        )}
      >
        <header>
          <h2 title={title}>{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('common.close')}>
            <X size={18} /><ArrowLeft size={22} />
          </button>
        </header>
        <div className="am-dialog-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}

const statusColor: Record<AgentStatus, string> = {
  running: 'bg-ok',
  idle: 'bg-idle',
  error: 'bg-danger',
  detached: 'bg-ink-600',
  unknown: 'bg-ink-600',
}

export function StatusDot({ status, pulse }: { status: AgentStatus; pulse?: boolean }) {
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0">
      {pulse && status === 'running' && (
        <span className="absolute inline-flex h-full w-full animate-breathe rounded-capsule bg-ok" />
      )}
      <span
        className={clsx(
          'relative inline-flex h-2 w-2 rounded-capsule transition-colors duration-[var(--duration-base)]',
          statusColor[status],
        )}
      />
    </span>
  )
}

/**
 * The sticky "come look" mark next to an agent: amber and pulsing when it is
 * blocked on a human decision, calm accent-blue when it finished and left
 * results to review. The two read differently on purpose — one is urgent,
 * the other can wait until you are ready.
 */
export function AttentionDot({ kind, title }: { kind: 'input' | 'done'; title?: string }) {
  return (
    <span title={title} className="relative inline-flex h-2 w-2 shrink-0 animate-pop-in">
      {kind === 'input' && (
        <span className="absolute inline-flex h-full w-full animate-breathe rounded-capsule bg-warn" />
      )}
      <span
        className={clsx(
          'relative inline-flex h-2 w-2 rounded-capsule',
          kind === 'input' ? 'bg-warn' : 'bg-accent',
        )}
      />
    </span>
  )
}

export function ConnDot({ connected }: { connected: boolean }) {
  return (
    <span
      className={clsx(
        'inline-block h-2 w-2 shrink-0 rounded-capsule transition-colors duration-[var(--duration-base)]',
        connected ? 'bg-ok shadow-[0_0_6px_color-mix(in_srgb,var(--color-ok)_60%,transparent)]' : 'bg-ink-600',
      )}
    />
  )
}

/** A capsule, the way iOS labels things. */
export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'accent'
}) {
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-capsule px-[7px] py-[2px] text-[12px] font-medium',
        'transition-colors duration-[var(--duration-quick)]',
        tone === 'neutral' && 'bg-ink-750 text-ink-300',
        tone === 'ok' && 'bg-ok/15 text-ok',
        tone === 'warn' && 'bg-warn/15 text-warn',
        tone === 'danger' && 'bg-danger/15 text-danger',
        tone === 'accent' && 'bg-accent/15 text-accent',
      )}
    >
      {children}
    </span>
  )
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="am-empty">
      <p className="font-medium text-ink-200">{title}</p>
      {hint && <p className="max-w-xs text-[13px] leading-relaxed text-ink-300">{hint}</p>}
    </div>
  )
}
