import clsx from 'clsx'
import { Bot, Rocket, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { agents as agentApi, errText, toolkit } from '../lib/api'
import type { AgentChoice, QuickLaunch } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import { Button, iconButtonClass, inputClass } from './ui'

const PANEL_W = 360
const MAX_BATCH = 50
interface Attempt { id: string; command: string; result?: QuickLaunch; error?: string }

// randomUUID is unavailable on plain HTTP; getRandomValues still works there.
function requestID(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function loadAttempts(key: string): Attempt[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    return Array.isArray(saved) ? saved.filter((a): a is Attempt =>
      !!a && typeof a.id === 'string' && typeof a.command === 'string') : []
  } catch { return [] }
}

/** Batch creation stays beside the folder; opening a terminal is a separate action. */
export function AgentPicker({ serverId, dir, x, y, onClose, onLaunched }: {
  serverId: string
  dir: string
  x: number
  y: number
  onClose: () => void
  onLaunched: (result: QuickLaunch) => void
}) {
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  const [choices, setChoices] = useState<AgentChoice[] | null>(null)
  const [custom, setCustom] = useState('')
  const [count, setCount] = useState(1)
  const [lastCommand, setLastCommand] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [cursor, setCursor] = useState(0)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const key = `agentmux.launches:${JSON.stringify([serverId, dir])}`
  const [attempts, setAttempts] = useState<Attempt[]>(() => loadAttempts(key))
  const attemptsRef = useRef(attempts)
  const mounted = useRef(true)
  const folder = dir.replaceAll('\\', '/').split('/').filter(Boolean).pop() || dir

  function save(next: Attempt[]) {
    attemptsRef.current = next
    // Save before sending: a lost response or page reload must reuse its ID.
    try { sessionStorage.setItem(key, JSON.stringify(next)) } catch { /* current view retains IDs */ }
    if (mounted.current) setAttempts(next)
  }

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useLayoutEffect(() => {
    const el = boxRef.current
    const pad = 8
    setPos({
      left: Math.max(pad, Math.min(x, window.innerWidth - (el?.offsetWidth ?? PANEL_W) - pad)),
      top: Math.max(pad, Math.min(y, window.innerHeight - (el?.offsetHeight ?? 260) - pad)),
    })
  }, [x, y, choices, attempts])

  useEffect(() => {
    let cancelled = false
    toolkit.installedAgents(serverId)
      .then((c) => !cancelled && setChoices(c))
      .catch(() => !cancelled && setChoices([]))
    return () => { cancelled = true }
  }, [serverId])

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    boxRef.current?.focus()
    return () => { if (before && document.contains(before)) before.focus() }
  }, [])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!busyRef.current && boxRef.current && !boxRef.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) onClose()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  async function run(items: Attempt[]) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    let started = 0
    try {
      for (const item of items) {
        // Do not start the remainder if the owning file tab was closed.
        if (!mounted.current) break
        let patch: Partial<Attempt>
        try {
          const result = await agentApi.launchInDirRequest(serverId, dir, item.command, item.id)
          patch = { result, error: result.error || undefined }
          if (result.state === 'started') started++
        } catch (e) {
          patch = { error: errText(e) }
        }
        save(attemptsRef.current.map((a) => a.id === item.id ? { ...a, ...patch } : a))
      }
      await useAppStore.getState().refreshSnapshot()
      if (mounted.current) toast(started === items.length ? 'ok' : 'info', t('launch.batchResult', { n: started, total: items.length }))
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }

  function launch(command: string) {
    const cmd = command.trim()
    if (!cmd || busyRef.current) return
    const size = Math.max(1, Math.min(MAX_BATCH, Math.trunc(count) || 1))
    const items = Array.from({ length: size }, () => ({ id: requestID(), command: cmd }))
    // Keep every unresolved operation and a bounded list of completed launches.
    const retained = attemptsRef.current.filter((a) => a.result?.state !== 'started')
      .concat(attemptsRef.current.filter((a) => a.result?.state === 'started').slice(-50))
    save([...retained, ...items])
    setLastCommand(cmd)
    void run(items)
  }

  const list = choices ?? []
  const retryable = attempts.filter((a) => !a.result || a.result.state === 'pending')
  return (
    <div ref={boxRef} role="dialog" aria-label={t('launch.title', { folder })}
      style={{ left: pos.left, top: pos.top, width: PANEL_W, maxWidth: 'calc(100vw - 16px)', maxHeight: 'calc(100dvh - 16px)' }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, list.length - 1)) }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)) }
        else if (e.key === 'Enter') { e.preventDefault(); if (list[cursor]) launch(list[cursor].command) }
      }} tabIndex={-1}
      className="fixed z-50 flex flex-col overflow-hidden rounded-card border hairline bg-ink-850 shadow-2xl outline-none">
      <div className="flex shrink-0 items-start justify-between gap-2 border-b hairline px-3 py-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-ink-100">{t('launch.title', { folder })}</p>
          <p className="mt-0.5 truncate font-mono text-[10.5px] text-ink-500" title={dir}>{dir}</p>
          <p className="mt-1 text-[10.5px] text-ink-500">{t('launch.backgroundHint')}</p>
        </div>
        <button disabled={busy} onClick={onClose} aria-label={t('common.close')}
          className={clsx(iconButtonClass, 'text-ink-500 hover:bg-ink-800 disabled:opacity-40')}><X size={12} /></button>
      </div>
      <div className="min-h-0 overflow-y-auto">
        <label className="flex items-center gap-2 border-b hairline px-3 py-2 text-xs text-ink-300">
          {t('launch.quantity')}
          <input aria-label={t('launch.quantity')} type="number" min={1} max={MAX_BATCH} value={count} disabled={busy}
            onChange={(e) => setCount(Math.max(1, Math.min(MAX_BATCH, Number(e.target.value) || 1)))}
            className={clsx(inputClass, 'w-20')} />
        </label>
        <div className="py-1">
          {choices === null && <p className="px-3 py-2 text-[11px] text-ink-500">{t('launch.detecting')}</p>}
          {choices?.length === 0 && <p className="px-3 py-2 text-[11px] text-ink-500">{t('launch.none')}</p>}
          {list.map((c, i) => (
            <button key={c.id} disabled={busy} onMouseEnter={() => setCursor(i)} onClick={() => launch(c.command)}
              className={clsx('flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs disabled:opacity-50', i === cursor ? 'bg-accent text-white' : 'text-ink-200 hover:bg-ink-800')}>
              <Bot size={13} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className="font-mono text-[10.5px] opacity-70">{c.command}</span>
            </button>
          ))}
        </div>
        <div className="border-t hairline px-3 py-2">
          <label className="mb-1 block text-[10.5px] text-ink-500">{t('launch.other')}</label>
          <div className="flex gap-1.5">
            <input value={custom} disabled={busy} onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') launch(custom) }} placeholder="claude" className={clsx(inputClass, 'font-mono')} />
            <Button size="sm" variant="primary" disabled={busy || !custom.trim()} onClick={() => launch(custom)}>{t('launch.run')}</Button>
          </div>
          {lastCommand && <Button size="sm" disabled={busy} onClick={() => launch(lastCommand)} className="mt-2">{t('launch.repeat')}</Button>}
        </div>
        {!!attempts.length && <div className="border-t hairline px-3 py-2" aria-live="polite">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-ink-300">
            <span>{busy ? t('launch.creating') : t('launch.results')}</span>
            {!!retryable.length && <Button size="sm" disabled={busy} onClick={() => void run(retryable)}>{t('launch.retry')}</Button>}
          </div>
          {attempts.slice().reverse().map((a) => <div key={a.id} className="border-t hairline py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-ink-200" title={a.result?.name ?? a.command}>{a.result?.name || a.command}</span>
              <span className="text-[10px] text-ink-500">{t(a.result?.state === 'started' ? 'launch.state.started' : a.result?.state === 'uncertain' ? 'launch.state.uncertain' : 'launch.state.pending')}</span>
              {a.result && (a.result.createdSession || a.result.state !== 'pending') && <Button size="sm" disabled={busy} onClick={() => { onClose(); onLaunched(a.result!) }}>{t('launch.open')}</Button>}
            </div>
            {a.error && <p className="mt-1 break-words text-danger">{a.error}</p>}
            {a.result?.state === 'uncertain' && <p className="mt-1 text-ink-400">{t('launch.uncertainHint')}</p>}
          </div>)}
        </div>}
      </div>
    </div>
  )
}

export function LaunchHere({ serverId, dir, onLaunched }: {
  serverId: string; dir: string; onLaunched: (result: QuickLaunch) => void
}) {
  const t = useT()
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const folder = dir.replaceAll('\\', '/').split('/').filter(Boolean).pop() || dir
  return <>
    <span ref={anchorRef} onMouseDown={(e) => e.stopPropagation()}>
      <Button size="sm" variant="primary" onClick={() => {
        if (at) { setAt(null); return }
        const r = anchorRef.current?.getBoundingClientRect()
        setAt({ x: (r?.right ?? PANEL_W) - PANEL_W, y: (r?.bottom ?? 0) + 4 })
      }} title={t('launch.here.title', { folder })}><Rocket size={11} /> {t('launch.here')}</Button>
    </span>
    {at && <AgentPicker key={`${serverId}:${dir}`} serverId={serverId} dir={dir} x={at.x} y={at.y} onClose={() => setAt(null)} onLaunched={onLaunched} />}
  </>
}
