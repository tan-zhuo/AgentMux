import { Lock, WifiOff } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import {
  AUTH_EVENT,
  getBackURL,
  getToken,
  getShellOrigin,
  reconnectStream,
  setToken,
  verifyToken,
} from '../lib/webTransport'
import { PhoneBrand } from './phone/PhoneBrand'
import { usePhoneLayout } from '../lib/useCompact'
import { useT } from '../store/useI18n'

function changeConnection() {
  location.replace('http://localhost/?mode=remote&edit=1')
}

/** Only show the workspace after verifying the token. A network failure
 * should let the user retry the saved token without typing it again. */
export function TokenGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'checking' | 'offline' | 'locked' | 'open'>('checking')
  const [value, setValue] = useState('')
  const [error, setError] = useState<'web.gate.wrong' | 'web.gate.offline' | 'connect.control.error' | null>(null)
  const [busy, setBusy] = useState(false)
  const t = useT()
  const phone = usePhoneLayout()
  const inShell = getShellOrigin() === 'http://localhost'
  const backURL = getBackURL()

  useEffect(() => {
    if (!phone || !inShell || state === 'open') return
    const back = (event: Event) => {
      event.preventDefault()
      changeConnection()
    }
    window.addEventListener('agentmux:back', back)
    return () => window.removeEventListener('agentmux:back', back)
  }, [phone, inShell, state])

  useEffect(() => {
    if (state !== 'checking') return
    const stored = getToken()
    if (!stored) {
      setState('locked')
      return
    }
    let active = true
    void verifyToken(stored).then(
      ok => { if (active) setState(ok ? 'open' : 'locked') },
      () => { if (active) setState('offline') },
    )
    return () => { active = false }
  }, [state])

  useEffect(() => {
    const relock = () => setState('locked')
    window.addEventListener(AUTH_EVENT, relock)
    return () => window.removeEventListener(AUTH_EVENT, relock)
  }, [])

  async function submit() {
    if (busy) return
    setError(null)
    if (state === 'offline') {
      setState('checking')
      return
    }
    const token = value.trim()
    if (!token) return
    setBusy(true)
    try {
      if (await verifyToken(token)) {
        setToken(token)
        reconnectStream()
        setValue('')
        setState('open')
      } else {
        setError('web.gate.wrong')
      }
    } catch {
      setError('web.gate.offline')
    } finally {
      setBusy(false)
    }
  }

  async function goBack() {
    if (inShell) return changeConnection()
    setBusy(true)
    setError(null)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8000)
    try {
      const res = await fetch(backURL + '&mode=local', { signal: controller.signal })
      if (!res.ok) setError('connect.control.error')
    } catch {
      setError('connect.control.error')
    } finally {
      clearTimeout(timeout)
      setBusy(false)
    }
  }

  if (state === 'open') return <>{children}</>
  const offline = state === 'offline'
  return (
    <main className={phone ? "phone-root ph-lock" : "desk ph-lock"} data-theme="macos-dark">
      <PhoneBrand />
      {state === 'checking' ? <p role="status">{t('web.gate.checking')}</p> :
        <form onSubmit={e => { e.preventDefault(); void submit() }}>
          <span className="ph-glyph">{offline ? <WifiOff size={23} /> : <Lock size={23} />}</span>
          <h1>{t(offline ? 'connect.remote' : 'web.gate.placeholder')}</h1>
          <p>{t(offline ? 'web.gate.offline' : 'web.gate.hint')}</p>
          {!offline && <input type="password" autoFocus={!phone} value={value} autoComplete="off"
            disabled={busy} aria-label={t('web.gate.placeholder')} placeholder={t('web.gate.placeholder')}
            onChange={e => { setValue(e.target.value); setError(null) }} />}
          {error && <p role="alert">{t(error)}</p>}
          <button className={offline ? 'ph-primary mt-5' : 'ph-primary'} disabled={busy || (!offline && !value.trim())}>
            {t(offline ? 'common.retry' : busy ? 'web.gate.checking' : 'web.gate.connect')}
          </button>
          {(inShell || backURL) && <button className="mt-2 min-h-12 w-full text-accent" type="button"
            disabled={busy} onClick={() => void goBack()}>{t(inShell ? 'team.back' : 'web.gate.local')}</button>}
        </form>}
    </main>
  )
}
