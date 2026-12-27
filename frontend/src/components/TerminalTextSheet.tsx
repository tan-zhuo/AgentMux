import clsx from 'clsx'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { errText, isDesktop } from '../lib/api'
import { copyText } from '../lib/clipboard'
import { ExitingContext, usePresence } from '../lib/motion'
import { HISTORY_LINES, MAX_HISTORY_LINES, type TextScope } from '../lib/termText'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import { useTermKeys, type TextSource } from '../store/useTermKeys'
import { Modal, Segmented } from './ui'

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
    <ExitingContext.Provider value={exiting}>
      <Modal title={t('term.textView')} wide onClose={close} footer={<>
          <SheetButton label={t('term.text.exportLoaded')} onPress={exportText} disabled={!text} />
          {canShare && <SheetButton label={t('term.text.share')} onPress={share} disabled={!text} />}
          <SheetButton label={t('term.text.copyAll')} onPress={() => copy(text)} disabled={!text} />
          <SheetButton
            label={t('term.text.copySelection')}
            onPress={() => copy(selectedText)}
            primary
            disabled={!selectedText}
          />
      </>}>
        <div className="am-text-scope">
          <Segmented
            value={scope}
            onChange={pickScope}
            options={[
              { value: 'screen', label: t('term.text.screen') },
              { value: 'history', label: t('term.text.recent') },
            ]}
          />
        </div>
        {scope === 'history' && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 pt-2">
            <p className="text-xs text-ink-500">{t('term.text.range', { n: lines })}</p>
            <SheetButton
              label={t('term.text.loadMore')}
              disabled={!ready || lines >= MAX_HISTORY_LINES}
              onPress={() => setPicked({ of: source, scope, lines: Math.min(MAX_HISTORY_LINES, lines * 2) })}
            />
          </div>
        )}
        {ready?.error && (
          <div role="alert" className="flex shrink-0 items-center justify-between gap-2 pt-2 text-xs text-danger">
            <span>{t('term.text.loadFailed')}: {ready.error}</span>
            <SheetButton label={t('common.retry')} onPress={() => setAttempt((n) => n + 1)} />
          </div>
        )}
        <p className="shrink-0 pt-2 text-[13px] text-ink-300">{t('term.text.selectHint')}</p>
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
            'am-input mt-3 min-h-0 flex-1 resize-none overflow-y-auto select-text',
            'font-mono text-sm leading-[1.45] whitespace-pre-wrap [overflow-wrap:anywhere] text-ink-200',
          )}
          style={{ WebkitUserSelect: 'text' }}
        />
      </Modal>
    </ExitingContext.Provider>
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
      data-variant={primary ? 'primary' : 'ghost'}
      className="am-button select-none touch-manipulation"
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
