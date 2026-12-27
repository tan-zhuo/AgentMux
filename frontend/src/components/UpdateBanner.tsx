import { ArrowUpCircle, CircleAlert, ExternalLink, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { errText, isDesktop, on, tree as treeApi, update as updateApi } from '../lib/api'
import { confirmLeavingEditors } from '../lib/unsaved'
import type { UpdateInfo, UpdateProgress } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import { Button, inputClass } from './ui'
import './feedback.css'

function bytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1)
  const v = n / Math.pow(1024, i)
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

/**
 * The acceleration-mirror setting, for networks where GitHub is unreachable:
 * a proxy prefix that both the version check and the download travel through.
 * Saved on blur; the next check simply uses it.
 */
export function UpdateMirrorField() {
  const t = useT()
  const [value, setValue] = useState<string | null>(null)
  const original = useRef<string | null>(null)
  const toast = useAppStore(s => s.toast)

  useEffect(() => {
    treeApi
      .getSetting('update.mirror', '')
      .then((v) => {
        setValue(v)
        original.current = v
      })
      .catch(e => toast('error', errText(e)))
  }, [toast])

  const save = () => {
    // Never write before the stored value has been read, or a quick open and
    // close of the dialog would blank a configured mirror.
    if (value == null) return
    const next = value.trim()
    if (original.current == null || original.current === next) return
    void treeApi.setSetting('update.mirror', next)
      .then(() => { original.current = next })
      .catch(e => toast('error', errText(e)))
  }

  return (
    <input
      className={inputClass}
      aria-label={t('update.mirror')}
      inputMode="url"
      autoComplete="off"
      autoCapitalize="none"
      disabled={value == null}
      value={value ?? ''}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      placeholder={t('update.mirror.placeholder')}
      title={t('update.mirror.hint')}
      spellCheck={false}
    />
  )
}

// A manual check can return a cached result without emitting a new event.
export function UpdateCheckButton({ current }: { current: string }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [pageUrl, setPageUrl] = useState('')
  const [failed, setFailed] = useState(false)

  const check = async () => {
    setBusy(true)
    setNote('')
    setFailed(false)
    setPageUrl('')
    try {
      const info = await updateApi.check()
      if (info.error) throw new Error(info.error)
      if (info.hasUpdate) {
        // The desktop announces the banner with its upgrade button; a browser
        // or phone cannot replace its own binary, so the release page link is
        // the actionable answer there.
        setNote(
          isDesktop
            ? t('update.found', { version: info.latestVersion })
            : t('update.foundWeb', { version: info.latestVersion }),
        )
        if (isDesktop) manualCheck.dispatchEvent(new CustomEvent('available', { detail: info }))
        else if (/^https?:\/\//i.test(info.pageUrl)) setPageUrl(info.pageUrl)
      } else if (current === 'dev') setNote(t('update.devBuild'))
      else setNote(t('update.upToDate'))
    } catch (e) {
      setFailed(true)
      setNote(t('update.checkFailed', { error: errText(e) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="am-check-update" aria-busy={busy}>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void check()}>
        <RefreshCw size={15} className={busy ? 'animate-spin' : undefined} />
        {busy ? t('update.checking') : t('update.check')}
      </Button>
      {note && <span role="status" data-error={failed}>{note}</span>}
      {pageUrl && <a href={pageUrl} target="_blank" rel="noreferrer">
        {t('update.releasePage')}<ExternalLink size={15} />
      </a>}
    </span>
  )
}

// A deliberate check should bring back a previously deferred desktop
// update. Periodic background checks must leave the dismissal in place.
const manualCheck = new EventTarget()

/**
 * After a server-side upgrade the process execs over itself: the page is
 * still fine, but it is running the old bundle against a new server. Wait for
 * the flip and reload. The gap can be shorter than one probe, so "it kept
 * answering" after a few seconds is also taken as the restart having happened.
 */
async function reloadWhenServerReturns() {
  const probe = async () => {
    try {
      const res = await fetch('/manifest.webmanifest', { cache: 'no-store' })
      return res.ok
    } catch {
      return false
    }
  }
  const start = Date.now()
  let sawGap = false
  while (Date.now() - start < 120_000) {
    await new Promise((r) => setTimeout(r, 800))
    if (!(await probe())) {
      sawGap = true
      continue
    }
    if (sawGap || Date.now() - start > 8_000) break
  }
  window.location.reload()
}

export function UpdateBanner() {
  const t = useT()
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [progress, setProgress] = useState<UpdateProgress | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dismissed, setDismissed] = useState('')

  useEffect(() => {
    const reveal = (e: Event) => {
      setInfo((e as CustomEvent<UpdateInfo>).detail)
      setError('')
      setDismissed('')
    }
    manualCheck.addEventListener('available', reveal)
    const offAvail = on<UpdateInfo>('update:available', (u) => {
      if (u) setInfo(u)
    })
    const offProg = on<UpdateProgress>('update:progress', (p) => {
      if (p) setProgress(p)
    })
    // The desktop hears about updates because its own process announces them.
    // A served page may have connected between the server's checks and missed
    // the announcement, so it asks once on load; the answer is cached
    // server-side, so a reload habit costs nothing.
    if (!isDesktop) {
      updateApi
        .bannerCheck()
        .then((i) => {
          if (i?.hasUpdate) setInfo(i)
        })
        .catch(() => {})
    }
    return () => {
      manualCheck.removeEventListener('available', reveal)
      offAvail()
      offProg()
    }
  }, [])

  // A browser can only offer the upgrade when the other side can perform it.
  if (!info || !info.hasUpdate || dismissed === info.latestVersion) return null
  if (!isDesktop && !info.canApply) return null

  const upgrade = async () => {
    if (!(await confirmLeavingEditors())) return
    setBusy(true)
    setError('')
    setProgress(null)
    try {
      const res = await updateApi.apply()
      if (!res.ok) {
        setError(res.error || t('update.failed.generic'))
        setBusy(false)
        setProgress(null)
        return
      }
      // On ok the desktop restarts itself and the window goes away; a server
      // execs over in place, and this page — old bundle, new server — reloads
      // itself once the new build answers.
      if (!isDesktop) void reloadWhenServerReturns()
    } catch (e) {
      setError(errText(e))
      setBusy(false)
      setProgress(null)
    }
  }

  // A remote server can't open the release page in the user's browser.
  const canOpenNotes = isDesktop || /^https?:\/\//i.test(info.pageUrl)
  const openNotes = () => {
    if (isDesktop) void updateApi.openReleasePage().catch(e => useAppStore.getState().toast('error', errText(e)))
    else if (canOpenNotes) window.open(info.pageUrl, '_blank', 'noopener,noreferrer')
  }

  const phase = progress?.phase
  const downloading = !phase || phase === 'download'
  const pct = Math.max(0, Math.min(100, progress?.percent ?? 0))
  const description = phase === 'install' ? t('update.installing') : phase === 'restart' ? t('update.restarting')
    : t('update.downloading', {
      done: bytes(progress?.doneBytes ?? 0),
      total: bytes(progress?.totalBytes || info.assetSize),
    })
  const available = t('update.available', { latest: info.latestVersion, current: info.currentVersion })
  const Icon = error ? CircleAlert : ArrowUpCircle

  return (
    <div className="am-update animate-rise-in" data-error={!!error}>
      <div className="am-update-message" role={error ? 'alert' : 'status'}>
        <Icon size={18} />
        <span>{busy ? description : error ? t('update.failed', { error }) : available}</span>
      </div>
      {busy ? <div className="am-update-progress">
        <progress max={100} value={downloading ? pct : 100} aria-label={description} />
        {downloading && <span>{pct.toFixed(0)}%</span>}
      </div> : <div className="am-update-actions">
        {canOpenNotes &&
          <Button size="sm" variant="subtle" onClick={openNotes}>{t('update.notes')}</Button>}
        <Button size="sm" variant="subtle" onClick={() => {
          setError('')
          setDismissed(info.latestVersion)
        }}>{t('update.later')}</Button>
        <Button size="sm" variant="primary" onClick={() => void upgrade()}>
          {t(error ? 'update.retry' : 'update.upgrade')}
        </Button>
      </div>}
    </div>
  )
}
