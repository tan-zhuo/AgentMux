import clsx from 'clsx'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { errText, isDesktop } from '../lib/api'
import { copyText } from '../lib/clipboard'
import { usePresence } from '../lib/motion'
import { HISTORY_LINES, MAX_HISTORY_LINES, type TextScope } from '../lib/termText'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import { useTermKeys, type TextSource } from '../store/useTermKeys'
import { Segmented } from './ui'

/**
 * The terminal's text, as text.
 *
 * xterm paints its rows on a canvas and marks them `user-select: none`, so on
 * a phone there is none of the apparatus a person reaches for when copying
 * out of anything else: no long press that picks a word, no handles to drag,
 * no magnifier, no system Copy or Share. Select mode gets round that by
 * turning a finger into a mouse, and a mouse is a poor thing to hand a
 * finger — the selection is fixed the moment it lifts, and the next touch
 * starts over. This sheet puts the same rows into a read-only text field,
 * with native selection handles, and stays open for further copies.
 *
 * Where the text comes from is the pane's business — see `KeySink.textOf`.
 * The sheet knows two scopes: the screen, which is instant, and the history,
 * which for a tmux pane is a round trip to the server.
 */
export function TerminalTextSheet() {
  const t = useT()
  const live = useTermKeys((s) => s.textView)
  const close = useTermKeys((s) => s.closeTextView)
  const toast = useAppStore((s) => s.toast)
  // Held through the exit so the sheet can slide back down the way it came.
  const { value: source, exiting } = usePresence(live)
  const textRef = useRef<HTMLTextAreaElement | null>(null)

  // The scope is remembered against the source it was picked for, so every
  // opening starts on the screen — it is what the person was just looking at,
  // and it costs nothing to show — while a sheet on its way out keeps the
  // scope it had rather than flicking back for its last frames.
  const [picked, setPicked] = useState<{ of: TextSource; scope: TextScope; lines: number } | null>(null)
  const scope: TextScope = picked && picked.of === source ? picked.scope : 'screen'
  const lines = picked?.of === source ? picked.lines : HISTORY_LINES
  const pickScope = (next: TextScope) => source && setPicked({ of: source, scope: next, lines })
  const [attempt, setAttempt] = useState(0)

  // What has been read, tagged with where and what for: a stale answer for
  // another scope, or another terminal, shows as loading rather than as the
  // wrong text for a frame.
  const [loaded, setLoaded] = useState<{
    of: TextSource; scope: TextScope; lines: number; attempt: number; text: string; error?: string
  } | null>(null)
  const ready = loaded && loaded.of === source && loaded.scope === scope && loaded.lines === lines && loaded.attempt === attempt ? loaded : null
  const text = ready?.text ?? ''
  const [selection, setSelection] = useState<{ of: typeof ready; text: string } | null>(null)
  const selectedText = selection?.of === ready ? selection.text : ''

  useEffect(() => {
    if (!live) return
    let stale = false
    live
      .read(scope, lines)
      .then((got) => {
        if (!stale) setLoaded({ of: live, scope, lines, attempt, text: got })
      })
      .catch((error) => {
        if (!stale) setLoaded({ of: live, scope, lines, attempt, text: '', error: errText(error) })
      })
    return () => {
      stale = true
    }
  }, [live, scope, lines, attempt])

  // The newest output is at the end, and it is what was on screen: start there.
  useLayoutEffect(() => {
    const field = textRef.current
    if (field) field.scrollTop = field.scrollHeight
  }, [ready])

  // Focus moves into the sheet so the keyboard's arrows scroll it, and so the
  // terminal behind it stops being where keystrokes go.
  useEffect(() => {
    if (source && !exiting) textRef.current?.focus({ preventScroll: true })
  }, [source, exiting])

  useEffect(() => {
    if (!source || exiting) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [source, exiting, close])

  // Called directly from the click: on a plain-http
  // address the clipboard is execCommand, which only works inside the gesture
  // that asked for it. Keep the sheet open to copy additional excerpts.
  const copy = (value: string) => {
    if (!value) return
    void copyText(value).then((ok) => {
      if (!ok) {
        toast('error', t('term.copyFailed'))
        return
      }
      toast('ok', t('term.copied', { n: value.length }))
    })
  }

  // The system share sheet, which is where a phone sends text to anything
  // else. The desktop app's webview has no such sheet to show, so it is not
  // offered one.
  const canShare = !isDesktop && typeof navigator.share === 'function'
  const share = () => {
    void navigator.share({ text }).catch(() => {
      /* dismissed, or nothing on this device would take it */
    })
  }

  const exportText = () => {
    if (!text) return
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `agentmux-${scope}-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  if (!source) return null

  return (
    <div
      role="presentation"
      className={clsx(
        'fixed inset-0 z-60 flex flex-col items-center justify-end bg-black/35 backdrop-blur-[3px]',
        // Inert while it fades, so the first tap after a dismissal lands on
        // the terminal and not on a scrim that is still leaving.
        exiting ? 'animate-fade-out pointer-events-none' : 'animate-fade-in',
      )}
      // Dismissed by a press that lands on the scrim itself — not by a click,
      // which would also fire when a selection dragged out of the text was
      // let go over the scrim. That is a selection, not a dismissal.
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !exiting) close()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('term.textView')}
        className={clsx(
          // Most of the screen, but not all of it: the strip of terminal left
          // showing above is what says this is a sheet over the terminal and
          // not a page that replaced it. On a wide window it floats instead,
          // capped at a readable width and clear of the bottom edge.
          'material flex h-[80dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-sheet shadow-sheet',
          'sm:mb-6 sm:rounded-sheet',
          exiting ? 'animate-drawer-out-bottom pointer-events-none' : 'animate-drawer-in-bottom',
        )}
      >
        <header className="flex h-12 shrink-0 items-center justify-center border-b hairline px-4">
          <Segmented
            value={scope}
            onChange={pickScope}
            options={[
              { value: 'screen', label: t('term.text.screen') },
              { value: 'history', label: t('term.text.recent') },
            ]}
          />
        </header>
        {scope === 'history' && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 pt-2">
            <p className="text-xs text-ink-500">{t('term.text.range', { n: lines })}</p>
            <SheetButton
              label={t('term.text.loadMore')}
              disabled={!ready || lines >= MAX_HISTORY_LINES}
              onPress={() => setPicked({ of: source, scope, lines: Math.min(MAX_HISTORY_LINES, lines * 2) })}
            />
          </div>
        )}
        {ready?.error && (
          <div role="alert" className="flex shrink-0 items-center justify-between gap-2 px-4 pt-2 text-xs text-danger">
            <span>{t('term.text.loadFailed')}: {ready.error}</span>
            <SheetButton label={t('common.retry')} onPress={() => setAttempt((n) => n + 1)} />
          </div>
        )}
        <p className="shrink-0 px-4 pt-2 text-xs text-ink-500">{t('term.text.selectHint')}</p>
        <textarea
          ref={textRef}
          readOnly
          value={text}
          placeholder={ready?.error ? '' : ready ? t('term.text.empty') : t('common.loading')}
          aria-label={t('term.textView')}
          spellCheck={false}
          onSelect={(e) => {
            const field = e.currentTarget
            setSelection({ of: ready, text: field.value.slice(field.selectionStart, field.selectionEnd) })
          }}
          // Leave the native selection/copy menu available on desktop and touch.
          onContextMenu={(e) => e.stopPropagation()}
          className={clsx(
            'min-h-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-4 py-3 outline-none select-text',
            'font-mono text-[12.5px] leading-[1.45] whitespace-pre-wrap [overflow-wrap:anywhere] text-ink-200',
          )}
          style={{ WebkitUserSelect: 'text' }}
        />
        <footer
          className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t hairline px-4 pt-3"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          <SheetButton label={t('common.close')} onPress={close} />
          <SheetButton label={t('term.text.exportLoaded')} onPress={exportText} disabled={!text} />
          {canShare && <SheetButton label={t('term.text.share')} onPress={share} disabled={!text} />}
          <SheetButton label={t('term.text.copyAll')} onPress={() => copy(text)} disabled={!text} />
          <SheetButton
            label={t('term.text.copySelection')}
            onPress={() => copy(selectedText)}
            primary
            disabled={!selectedText}
          />
        </footer>
      </div>
    </div>
  )
}

/**
 * A footer button. Like the key bar's, it cancels the press and acts on the
 * click so mouse, touch and keyboard activation all work. Preventing focus
 * on pointer down keeps the selected excerpt intact.
 */
function SheetButton({
  label,
  onPress,
  primary,
  disabled,
}: {
  label: string
  onPress: () => void
  primary?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={clsx(
        'pressable h-9 shrink-0 rounded-control px-3.5 text-[12.5px] leading-none font-medium select-none touch-manipulation',
        'disabled:pointer-events-none disabled:opacity-40',
        primary
          ? 'bg-accent text-white active:brightness-95 ' +
              'shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_1px_2px_rgb(0_0_0/0.2)]'
          : 'bg-ink-800 text-ink-200 active:bg-ink-700',
      )}
      onPointerDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.preventDefault()
        onPress()
      }}
    >
      {label}
    </button>
  )
}
