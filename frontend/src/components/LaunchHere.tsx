import { Minus, Plus, Rocket, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { agents as agentApi, errText, toolkit } from '../lib/api'
import type { AgentChoice, QuickLaunch } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import { CliMark } from './desktop/CliMark'
import './fileViews.css'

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
export function AgentPicker({ serverId, dir, onClose, onLaunched }: {
  serverId: string
  dir: string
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
  const boxRef = useRef<HTMLDialogElement | null>(null)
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
    const el = boxRef.current!
    el.showModal()
    el.focus()
    return () => el.close()
  }, [])

  useEffect(() => {
    let cancelled = false
    toolkit.installedAgents(serverId)
      .then((c) => !cancelled && setChoices(c))
      .catch(() => !cancelled && setChoices([]))
    return () => { cancelled = true }
  }, [serverId])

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
    <dialog className="fv-launch" ref={boxRef} aria-label={t('launch.title', { folder })}
      onCancel={e => { e.preventDefault(); if (!busy) onClose() }}
      onClose={e => {
        if (e.currentTarget.open) return
        // Android Back calls close() directly, bypassing the cancel event.
        if (busyRef.current) e.currentTarget.showModal()
        else onClose()
      }}
      onClick={e => { if (!busy && e.target === e.currentTarget) onClose() }}
      onKeyDown={e => {
        if (e.target !== e.currentTarget || !list.length || busy) return
        if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(c + 1, list.length - 1)) }
        if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)) }
        if (e.key === 'Enter' && list[cursor]) { e.preventDefault(); launch(list[cursor].command) }
      }}>
      <div className="fv-launch-card">
        <header className="fv-titlebar">
          <span className="fv-glyph" data-kind="folder"><Rocket size={19} /></span>
          <div className="fv-name">
            <strong className="truncate">{t('launch.title', { folder })}</strong>
            <small className="truncate" title={dir}>{dir}</small>
          </div>
          <button className="fv-icon" disabled={busy} onClick={onClose} aria-label={t('common.close')}><X size={18} /></button>
        </header>
        <div className="fv-launch-scroll">
          <div className="fv-quantity">
            <strong>{t('launch.quantity')}</strong>
            <button className="fv-icon" disabled={busy || count <= 1} aria-label={t('launch.quantity') + ' −'}
              onClick={() => setCount(count - 1)}><Minus size={17} /></button>
            <input aria-label={t('launch.quantity')} type="number" min={1} max={MAX_BATCH} value={count} disabled={busy}
              onChange={e => setCount(Math.min(MAX_BATCH, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))} />
            <button className="fv-icon" disabled={busy || count >= MAX_BATCH} aria-label={t('launch.quantity') + ' +'}
              onClick={() => setCount(count + 1)}><Plus size={17} /></button>
          </div>
          <p className="fv-note">{t('launch.backgroundHint')}</p>
          <div className="fv-choices">
            {choices === null && <p className="fv-note">{t('launch.detecting')}</p>}
            {choices?.length === 0 && <p className="fv-note">{t('launch.none')}</p>}
            {list.map((c, i) => (
              <button key={c.id} disabled={busy} data-selected={i === cursor}
                onMouseEnter={() => setCursor(i)} onFocus={() => setCursor(i)} onClick={() => launch(c.command)}>
                <CliMark cli={c.command} />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <code className="truncate">{c.command}</code>
                <Rocket size={16} />
              </button>
            ))}
          </div>
          <strong>{t('launch.other')}</strong>
          <div className="fv-custom">
            <input value={custom} aria-label={t('launch.other')} disabled={busy} onChange={e => setCustom(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) launch(custom) }} placeholder="claude" />
            <button className="fv-btn fv-primary" disabled={busy || !custom.trim()} onClick={() => launch(custom)}>{t('launch.run')}</button>
          </div>
          {lastCommand && <button className="fv-btn" disabled={busy} onClick={() => launch(lastCommand)}>{t('launch.repeat')}</button>}
          {!!attempts.length && <div className="fv-results" aria-live="polite">
            <div>
              <strong className="flex-1">{busy ? t('launch.creating') : t('launch.results')}</strong>
              {!!retryable.length && <button className="fv-btn" disabled={busy} onClick={() => void run(retryable)}>{t('launch.retry')}</button>}
            </div>
            {attempts.slice().reverse().map(a => <section key={a.id}>
              <div>
                <span className="min-w-0 flex-1 truncate" title={a.result?.name ?? a.command}>{a.result?.name || a.command}</span>
                <span data-status={a.result?.state ?? 'pending'}>{t(a.result?.state === 'started' ? 'launch.state.started' : a.result?.state === 'uncertain' ? 'launch.state.uncertain' : 'launch.state.pending')}</span>
                {a.result && (a.result.createdSession || a.result.state !== 'pending') &&
                  <button className="fv-btn" disabled={busy} onClick={() => { onClose(); onLaunched(a.result!) }}>{t('launch.open')}</button>}
              </div>
              {a.error && <p className="fv-error">{a.error}</p>}
              {a.result?.state === 'uncertain' && <p className="fv-note">{t('launch.uncertainHint')}</p>}
            </section>)}
          </div>}
        </div>
      </div>
    </dialog>
  )
}
