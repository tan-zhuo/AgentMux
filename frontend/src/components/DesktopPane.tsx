import { LoaderCircle, Monitor, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { desktop as desktopApi, errText } from '../lib/api'
import { getToken } from '../lib/webTransport'
import type { MsgKey } from '../lib/i18n'
import type { DesktopInApp, DesktopProtocol } from '../lib/types'
import { useTouchDevice } from '../lib/useCompact'
import { useAppStore, type Tab } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import './fileViews.css'

/** The endpoint a desktop tab carries, stored as "rdp:3389". */
function endpointOf(tab: Tab): { protocol: DesktopProtocol; port: number } | null {
  const [protocol, port] = (tab.command ?? '').split(':')
  if ((protocol !== 'rdp' && protocol !== 'vnc') || !Number(port)) return null
  return { protocol, port: Number(port) }
}

/**
 * Resolves what the backend handed back into a URL a socket can be opened on.
 *
 * The desktop app gets an absolute address, because its page is served from a
 * scheme nothing can be relative to. Everywhere else the answer is relative
 * and this end completes it, which is what makes one reply work for a phone on
 * the LAN, a tablet through a tunnel and a browser on the same machine.
 */
function socketURL(session: DesktopInApp): string {
  if (session.url.startsWith('ws://') || session.url.startsWith('wss://')) return session.url
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws'
  const token = encodeURIComponent(getToken())
  return `${scheme}://${window.location.host}${session.url}${token ? `&token=${token}` : ''}`
}

/**
 * A host's screen, in a pane of this app.
 *
 * The viewers are real protocol clients running in the page — noVNC for RFB,
 * IronRDP's WebAssembly build for RDP — and what this component owns is
 * everything around them: the ticket, the socket, the credentials RDP cannot
 * start without, and saying plainly what happened when a session ends.
 *
 * Both viewers are loaded on demand. The RDP one is a WebAssembly module of
 * several megabytes, and a person who never opens a desktop should never pay
 * for it.
 */
export function DesktopPane({ tab }: { tab: Tab }) {
  const t = useT()
  const touch = useTouchDevice()
  const toast = useAppStore((s) => s.toast)
  const setTabState = useAppStore((s) => s.setTabState)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const teardownRef = useRef<(() => void) | null>(null)

  const endpoint = endpointOf(tab)
  const needsCredentials = endpoint?.protocol === 'rdp'

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [domain, setDomain] = useState('')
  // RDP cannot open a session without an account to open it as, so it waits;
  // VNC is asked for a password only if the server wants one.
  const [connecting, setConnecting] = useState(!needsCredentials)
  const [error, setError] = useState('')
  const [live, setLive] = useState(false)
  const [challenge, setChallenge] = useState<{ submit: (answer: string | null) => void } | null>(null)
  const hostName = useAppStore(s => s.snapshot.servers.find(server => server.id === tab.serverId)?.name)

  // Tear the session down when the tab goes away. A viewer left running would
  // hold the host's SSH connection open for a window nobody can see.
  useEffect(() => {
    return () => {
      teardownRef.current?.()
      teardownRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!connecting || !endpoint || !hostRef.current) return
    let cancelled = false
    const host = hostRef.current

    async function start() {
      // Whatever was here goes first. Reconnecting on top of a live session
      // would leave the old viewer holding the host's SSH connection with
      // nothing on screen to close it with.
      teardownRef.current?.()
      teardownRef.current = null
      setError('')
      setTabState(tab.id, { status: 'opening', error: undefined })
      try {
        const session = await desktopApi.inApp(tab.serverId, endpoint!)
        if (cancelled) return
        const url = socketURL(session)
        const stop =
          session.protocol === 'vnc'
            ? await startVNC(host, url, connected, onEnded, submit => {
                if (!cancelled) setChallenge({ submit })
              })
            : await startRDP(host, url, session, { username, password, domain }, (e) => onEnded(e), t)
        if (cancelled) {
          stop()
          return
        }
        teardownRef.current = stop
        if (session.protocol === 'rdp') connected()
      } catch (e) {
        if (cancelled) return
        onEnded(errText(e))
      }
    }

    function connected() {
      if (cancelled) return
      setChallenge(null)
      setPassword('')
      setLive(true)
      setTabState(tab.id, { status: 'open', error: undefined })
    }

    function onEnded(reason: string) {
      if (cancelled) return
      cancelled = true
      teardownRef.current?.()
      teardownRef.current = null
      host.replaceChildren()
      setChallenge(null)
      setPassword('')
      setLive(false)
      setConnecting(false)
      setError(reason)
      setTabState(tab.id, { status: reason ? 'error' : 'closed', error: reason || undefined })
      if (reason) toast('error', reason)
    }

    void start()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connecting, tab.id, tab.serverId])

  if (!endpoint) {
    return <div className="fv-view fv-connect-scroll">
      <p role="alert" className="fv-error">{t('desktop.pane.badEndpoint')}</p>
    </div>
  }

  const pending = connecting && !challenge
  return (
    <div className="fv-view fv-remote">
      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden bg-black" />
      {!live && (
        <div className="fv-connect-scroll">
          <section className="fv-connect">
            <header className="fv-titlebar">
              <span className="fv-glyph" data-kind="folder"><Monitor size={21} /></span>
              <div className="fv-name">
                <strong className="truncate">{hostName || tab.title}</strong>
                <small>{t('desktop.pane.title', { ep: endpoint.protocol.toUpperCase() + ':' + endpoint.port })}</small>
              </div>
            </header>
            {error && <p role="alert" className="fv-error">{error}</p>}
            <form onSubmit={e => {
              e.preventDefault()
              if (challenge) {
                challenge.submit(password)
                setChallenge(null)
                setPassword('')
              } else if (!connecting) setConnecting(true)
            }}>
              {needsCredentials && (
                <label>
                  {t('desktop.pane.username')}
                  <input placeholder={t('desktop.pane.usernameHint')} value={username} autoFocus={!touch}
                    autoCapitalize="none" autoComplete="username" spellCheck={false} disabled={pending}
                    onChange={e => setUsername(e.target.value)} />
                </label>
              )}
              {(needsCredentials || challenge) && (
                <label>
                  {t('desktop.pane.password')}
                  <input type="password" autoComplete="off" autoFocus={!!challenge && !touch}
                    value={password} disabled={pending} onChange={e => setPassword(e.target.value)} />
                </label>
              )}
              {needsCredentials && (
                <label>
                  {t('desktop.pane.domain')}
                  <input value={domain} autoCapitalize="none" spellCheck={false} disabled={pending}
                    onChange={e => setDomain(e.target.value)} />
                </label>
              )}
              {(needsCredentials || challenge) && <p className="fv-note">{t('desktop.pane.credentialsHint')}</p>}
              {touch && needsCredentials && <p className="fv-note fv-warning">{t('desktop.pane.touchLimited')}</p>}
              {!needsCredentials && !connecting && <p className="fv-note">{t('desktop.pane.ended')}</p>}
              <div className="fv-custom">
                {challenge && (
                  <button className="fv-btn" type="button" onClick={() => {
                    challenge.submit(null)
                    setChallenge(null)
                    setPassword('')
                  }}>{t('common.cancel')}</button>
                )}
                <button className="fv-btn fv-primary flex-1" type="submit" disabled={pending}>
                  {pending ? <><LoaderCircle size={17} className="animate-spin" />{t('desktop.pane.connecting')}</>
                    : (needsCredentials || challenge) ? t('desktop.pane.connect')
                      : <><RotateCw size={17} />{t('desktop.pane.reconnect')}</>}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}

/**
 * noVNC, pointed at the bridge.
 *
 * Its own WebSocket, its own canvas, its own touch handling — which is why the
 * phone gets a usable desktop out of this and not just a picture of one.
 */
async function startVNC(
  host: HTMLElement,
  url: string,
  onConnected: () => void,
  onEnded: (reason: string) => void,
  requestPassword: (submit: (answer: string | null) => void) => void,
): Promise<() => void> {
  const { default: RFB } = await import('@novnc/novnc')

  // The socket is opened here rather than by noVNC, for one reason: when the
  // bridge refuses a session it says why in the close frame, and a viewer
  // handed a URL keeps that to itself. "Connection refused" is the difference
  // between a wrong port and a broken app.
  const socket = new WebSocket(url)
  let closed = ''
  socket.addEventListener('close', (e) => {
    if (e.reason) closed = e.reason
  })

  const rfb = new RFB(host, socket, {})
  rfb.scaleViewport = true
  rfb.clipViewport = true
  rfb.background = '#000'

  // noVNC rescales on a window resize, and a pane can change size without the
  // window doing anything — a split, a drawer, a rotated phone. Telling it
  // what it already listens for is cheaper than reaching inside it.
  const watchPane = new ResizeObserver(() => window.dispatchEvent(new Event('resize')))
  watchPane.observe(host)

  const disconnected = (e: Event) => {
    const detail = (e as CustomEvent<{ clean: boolean }>).detail
    if (detail?.clean && !closed) {
      onEnded('')
      return
    }
    onEnded(closed || 'the VNC session ended unexpectedly')
  }
  const needsPassword = () => requestPassword(answer => {
    if (answer === null) onEnded('')
    else rfb.sendCredentials({ password: answer })
  })
  const failed = (e: Event) => {
    const detail = (e as CustomEvent<{ reason: string }>).detail
    onEnded(detail?.reason || 'the VNC server refused the connection')
  }
  rfb.addEventListener('connect', onConnected)
  rfb.addEventListener('disconnect', disconnected)
  rfb.addEventListener('credentialsrequired', needsPassword)
  rfb.addEventListener('securityfailure', failed)

  return () => {
    watchPane.disconnect()
    rfb.removeEventListener('connect', onConnected)
    rfb.removeEventListener('disconnect', disconnected)
    rfb.removeEventListener('credentialsrequired', needsPassword)
    rfb.removeEventListener('securityfailure', failed)
    try {
      rfb.disconnect()
    } catch {
      /* already gone */
    }
  }
}

/**
 * IronRDP's web component, pointed at the same bridge.
 *
 * The element is a real RDP client compiled to WebAssembly: it does the
 * protocol itself, including the network level authentication that needs the
 * server's certificate — which is exactly why the bridge hands the certificate
 * chain over before stepping out of the way.
 */
async function startRDP(
  host: HTMLElement,
  url: string,
  session: DesktopInApp,
  creds: { username: string; password: string; domain: string },
  onEnded: (reason: string) => void,
  t: (k: MsgKey, v?: Record<string, string | number>) => string,
): Promise<() => void> {
  const [, rdp] = await Promise.all([
    // Importing the component registers <iron-remote-desktop>; the backend is
    // a WebAssembly module and has to be started before anything it exports
    // can be constructed.
    import('@devolutions/iron-remote-desktop'),
    import('@devolutions/iron-remote-desktop-rdp'),
  ])
  await rdp.init('WARN')

  const el = document.createElement('iron-remote-desktop') as HTMLElement & {
    module?: unknown
  }
  el.module = rdp.Backend
  el.setAttribute('scale', 'fit')
  // A custom element is inline until told otherwise, and an inline box ignores
  // a height: without this the component lays itself out inside nothing, and
  // the session paints into a canvas the size of a rounding error.
  el.style.display = 'block'
  el.style.width = '100%'
  el.style.height = '100%'
  host.appendChild(el)

  const ready = new Promise<IronUserInteraction>((resolve) => {
    el.addEventListener(
      'ready',
      (e) => resolve((e as CustomEvent<{ irgUserInteraction: IronUserInteraction }>).detail.irgUserInteraction),
      { once: true },
    )
  })
  const ui = await ready

  // The ticket travels twice: in the URL, which is what the bridge checks, and
  // here, because the client will not build a configuration without a token.
  const ticket = new URL(url, window.location.href).searchParams.get('ticket') ?? ''
  const config = ui
    .configBuilder()
    // The display control channel, which is what lets a session follow the
    // pane's size instead of staying whatever it was when it opened.
    .withExtension(rdp.displayControl(true))
    .withDestination(session.destination)
    .withProxyAddress(url)
    .withAuthToken(ticket)
    .withUsername(creds.username)
    .withPassword(creds.password)
    .withServerDomain(creds.domain)
    .build()

  // connect resolves once the session is up, and run resolves when it ends —
  // so a failure to connect is raised to the caller, which is what puts the
  // reason in front of the person waiting, while the end of a session that did
  // start is reported later through the same callback the VNC side uses.
  const info = await ui.connect(config).catch((e: unknown) => {
    throw new Error(ironErrorText(e, t))
  })
  // The component starts hidden and stays that way until a session is worth
  // showing, which is this moment.
  ui.setVisibility(true)
  ui.setScale(screenScaleFit)

  // Resizing a desktop makes the server redraw all of it, so this waits for
  // the dragging to stop rather than asking on every frame of it.
  let settle = 0
  const watchPane = new ResizeObserver(() => {
    window.clearTimeout(settle)
    settle = window.setTimeout(() => {
      const { clientWidth, clientHeight } = host
      if (clientWidth > 0 && clientHeight > 0) ui.resize(clientWidth, clientHeight)
    }, 400)
  })
  watchPane.observe(host)
  void info
    .run()
    .then(() => onEnded(''))
    .catch((e: unknown) => onEnded(ironErrorText(e, t)))

  return () => {
    window.clearTimeout(settle)
    watchPane.disconnect()
    try {
      ui.shutdown()
    } catch {
      /* already gone */
    }
    el.remove()
  }
}

/**
 * What an IronRDP failure actually says.
 *
 * The client rejects with its own error type, which is a WebAssembly object
 * rather than an Error: it has no message, and the only property it owns is
 * the pointer into the Rust heap. Handed to a general-purpose formatter it
 * comes out as "__wbg_ptr: 1845464" — a number that describes nothing and
 * hides everything, which is what a Windows host's real refusal looked like
 * from here.
 *
 * The kind is the useful part, and for the two that mean "it did not accept
 * that account" the sentence carries the thing people actually get wrong: a
 * Windows login usually needs the domain in front of the name, or `.\` for a
 * local account.
 */
/**
 * The Windows logon statuses that come back through CredSSP, in words.
 *
 * A refusal from a Windows host arrives as an NT status inside the error's
 * detail — "STATUS_ACCOUNT_LOCKED_OUT [0xc0000234]" — which is precise and
 * says nothing to the person reading it. These are the ones a remote desktop
 * actually produces, and each of them has a different thing to go and do.
 */
const NT_STATUS: Array<[string, MsgKey]> = [
  ['STATUS_ACCOUNT_LOCKED_OUT', 'desktop.nt.lockedOut'],
  ['STATUS_LOGON_FAILURE', 'desktop.nt.logonFailure'],
  ['STATUS_ACCOUNT_DISABLED', 'desktop.nt.disabled'],
  ['STATUS_PASSWORD_EXPIRED', 'desktop.nt.passwordExpired'],
  ['STATUS_PASSWORD_MUST_CHANGE', 'desktop.nt.passwordExpired'],
  ['STATUS_LOGON_TYPE_NOT_GRANTED', 'desktop.nt.notGranted'],
  ['STATUS_ACCOUNT_RESTRICTION', 'desktop.nt.restricted'],
  ['STATUS_INVALID_LOGON_HOURS', 'desktop.nt.logonHours'],
  ['STATUS_INVALID_WORKSTATION', 'desktop.nt.workstation'],
]

function ironErrorText(e: unknown, t: (k: MsgKey, v?: Record<string, string | number>) => string): string {
  const err = e as Partial<IronError> | null
  if (!err || typeof err.kind !== 'function') return errText(e)

  let detail = ''
  try {
    detail = (err.backtrace?.() ?? '').split('\n')[0].trim()
  } catch {
    /* the object may already be freed; the kind below is still worth having */
  }

  let kind = -1
  try {
    kind = Number(err.kind())
  } catch {
    return detail || errText(e)
  }

  // A named status in the detail beats the kind: the kind says "general
  // failure" for every one of them, while the status says which door was
  // shut.
  for (const [status, message] of NT_STATUS) {
    if (detail.includes(status)) return t(message)
  }

  const key: MsgKey =
    kind === 1 || kind === 2
      ? 'desktop.err.logon'
      : kind === 3
        ? 'desktop.err.access'
        : kind === 4
          ? 'desktop.err.cleanpath'
          : kind === 5
            ? 'desktop.err.proxy'
            : kind === 6
              ? 'desktop.err.negotiation'
              : 'desktop.err.general'
  const sentence = t(key)
  return detail ? `${sentence} (${detail})` : sentence
}

/** The slice of IronRDP's failure type this pane reads. */
interface IronError {
  kind: () => number
  backtrace: () => string
}

/** The slice of IronRDP's interaction API this pane uses. */
/** ScreenScale.Fit, from the component's own enum. */
const screenScaleFit = 1

interface IronUserInteraction {
  configBuilder: () => IronConfigBuilder
  connect: (config: unknown) => Promise<{ run: () => Promise<unknown> }>
  setVisibility: (visible: boolean) => void
  setScale: (scale: number) => void
  resize: (width: number, height: number, scale?: number) => void
  shutdown: () => void
}

interface IronConfigBuilder {
  withExtension: (ext: unknown) => IronConfigBuilder
  withDestination: (v: string) => IronConfigBuilder
  withProxyAddress: (v: string) => IronConfigBuilder
  withAuthToken: (v: string) => IronConfigBuilder
  withUsername: (v: string) => IronConfigBuilder
  withPassword: (v: string) => IronConfigBuilder
  withServerDomain: (v: string) => IronConfigBuilder
  build: () => unknown
}
