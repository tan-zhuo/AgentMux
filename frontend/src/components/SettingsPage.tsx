import clsx from 'clsx'
import { Bot, Check, ClipboardCopy, Database, Download, Info, Palette, Plug, Upload } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  connect as connectApi, errText, getBackURL, getRemoteAddr, getShellOrigin, isDesktop,
  llm as llmApi, serve as serveApi, type ServeStatus,
} from '../lib/api'
import { copyText } from '../lib/clipboard'
import { LANGUAGES, offsetLabel, systemTimeZone, timeZones, type Lang } from '../lib/i18n'
import { confirmLeavingEditors } from '../lib/unsaved'
import { themes } from '../lib/themes'
import type { LLMConfig, LLMStatus } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useDialogs } from '../store/useDialogs'
import { useFmt, useI18n, useT } from '../store/useI18n'
import { useTheme } from '../store/useTheme'
import { BrandIcon } from './BrandIcon'
import { BackupSettings } from './BackupSettings'
import { backupText } from './backupText'
import { SectionPage } from './SectionPage'
import { UpdateCheckButton, UpdateMirrorField } from './UpdateBanner'
import { Button, Field, Segmented, inputClass } from './ui'

export function SettingsPage({ phone, back, initial = 'general' }: { phone?: boolean; back: () => void; initial?: string }) {
  const t = useT()
  useEffect(() => () => { window.dispatchEvent(new Event('agentmux:settings-closed')) }, [])
  const [section, setSection] = useState(initial)
  const tx = backupText(useI18n(s => s.lang))
  const canSwitch = isDesktop || !!getShellOrigin() || !!getBackURL()
  const sections = [
    { id: 'general', label: t('settings.general'), icon: Palette, content: <Appearance /> },
    { id: 'network', label: t('settings.network'), icon: Plug, content: <><ConnectSettings /><ServeSettings /></> },
    { id: 'model', label: t('llm.title'), icon: Bot, content: <LocalModelSettings /> },
    { id: 'data', label: tx('title'), icon: Database, content: <>
      {/* Drop any one-time recovery key when navigating away. Native pickers remain desktop-only. */}
      {section === 'data' && <BackupSettings connect={canSwitch ? () => choose('network') : undefined}/>}
      {isDesktop && <TransferSettings />}
    </> },
    { id: 'system', label: t('settings.system'), icon: Info, content: <SystemInfo /> },
  ].filter(({ id }) => id !== 'network' || canSwitch)
  // Mount on first visit. Switching categories preserves edits and scroll position.
  const [visited, setVisited] = useState([initial])
  function choose(id: string) {
    setSection(id)
    setVisited(prev => prev.includes(id) ? prev : [...prev, id])
  }
  return <SectionPage phone={phone} title={t('settings.title')} back={back}
    groups={[{ entries: sections }]} selected={section} choose={choose}>
    {sections.map(({ id, content }) => visited.includes(id) &&
      <div key={id} hidden={section !== id} className="am-settings">
        <div>{content}</div>
      </div>)}
  </SectionPage>
}

function Appearance() {
  const t = useT()
  const themeId = useTheme(s => s.themeId)
  const setTheme = useTheme(s => s.setTheme)
  return <>
    <h2>{t('settings.location')}</h2>
    <LanguageSettings />
    <h2>{t('settings.theme')}</h2>
    <div className="am-themes">
      {themes.map(({ id, name, mode, colors, terminal, blurb }) =>
        <button key={id} aria-pressed={id === themeId} onClick={() => setTheme(id)} title={t(blurb)}>
          <span className="am-sample" style={{ background: colors['ink-900'] }} aria-hidden>
            <i style={{ background: colors['ink-800'] }}><b style={{ background: colors.accent }} /></i>
            <i style={{ background: terminal.background, color: colors['ink-300'] }}>
              <b style={{ background: colors.ok }} /><b style={{ background: colors.accent }} /><b />
            </i>
          </span>
          <strong>{name}{id === themeId && <Check aria-label={t('settings.preview')} size={17} />}</strong>
          <small>{t(mode === 'dark' ? 'theme.dark' : 'theme.light')}</small>
        </button>)}
    </div>
  </>
}

function SystemInfo() {
  const t = useT()
  const diagnostics = useAppStore(s => s.diagnostics)
  return <>
      <h2>{t('settings.diagnostics')}</h2>
      <dl className="am-settings-card am-info">
        <dt className="text-ink-500">{t('settings.version')}</dt>
        <dd className="flex items-center gap-2 font-mono text-ink-200">
          {diagnostics?.version ?? t('common.none')}
          <UpdateCheckButton current={diagnostics?.version ?? ''} />
        </dd>
        <dt className="self-center text-ink-500">{t('update.mirror')}</dt>
        <dd>
          <UpdateMirrorField />
        </dd>
        <dt className="text-ink-500">{t('settings.dataDir')}</dt>
        <dd className="font-mono break-all text-ink-200">
          {diagnostics?.dataDir ?? t('common.none')}
        </dd>
        <dt className="text-ink-500">{t('settings.secretStorage')}</dt>
        <dd className={diagnostics?.keyLocationOk ? 'text-ok' : 'text-warn'}>
          {diagnostics?.keyLocationOk
            ? t('settings.secret.keychain')
            : t('settings.secret.file')}
        </dd>
      </dl>
      <p className="mt-4 text-[13px] leading-relaxed text-ink-400">{t('settings.security.blurb')}</p>
  </>
}

/** Mirrors the launch page's normalize: scheme defaulted, trailing slash off. */
function normalizeAddr(v: string): string {
  v = v.trim().replace(/\/+$/, '')
  if (!v) return ''
  if (!/^https?:\/\//.test(v)) v = 'http://' + v
  return v
}

/**
 * Which core this window is looking at: the one running inside this app, or a
 * remote `agentmux --serve`.
 *
 * It only appears where a shell exists to do the switching — the Android app,
 * which routes the choice through its launch page, and the desktop app, whose
 * Go side re-points the window: reached over the Wails bridge from the local
 * page, and over the loopback control URL it handed us from a remote one. A
 * plain browser switches with its address bar and sees nothing here.
 */
function ConnectSettings() {
  const t = useT()
  const tx = backupText(useI18n(s => s.lang))
  const shell = getShellOrigin()
  const back = getBackURL()
  // What this page is right now. A desktop remote page carries the back-URL;
  // the phone shell boots its own core on 127.0.0.1 and serves from anywhere
  // else; the Wails-served page is by definition the local core.
  const remoteNow =
    back !== '' ||
    (shell !== '' &&
      !isDesktop &&
      window.location.hostname !== '127.0.0.1' &&
      window.location.hostname !== 'localhost')

  // What the current remote actually is: a page behind the desktop's pinned
  // proxy has a loopback origin, and the real address travels in the hash.
  const currentAddr = (back && getRemoteAddr()) || window.location.origin

  const [mode, setMode] = useState<'local' | 'remote'>(remoteNow ? 'remote' : 'local')
  const [addr, setAddr] = useState(remoteNow ? currentAddr : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // A self-signed serve's certificate fingerprint, waiting for the user to
  // compare it with the one the server printed and say "trust it".
  const [pinFp, setPinFp] = useState('')

  // The desktop's local page prefills the last remote address it was pointed
  // at, so switching back and forth does not mean retyping it.
  useEffect(() => {
    if (!isDesktop) return
    connectApi
      .remoteAddr()
      .then((a) => {
        if (a) setAddr((cur) => cur || a)
      })
      .catch(() => {})
  }, [])

  if (!shell && !back && !isDesktop) return null

  const target = normalizeAddr(addr)
  const changed =
    mode === 'remote' ? target !== '' && (!remoteNow || target !== currentAddr) : remoteNow

  // accepted is the fingerprint the user just agreed to trust, '' otherwise.
  const apply = async (accepted: string) => {
    if (!(await confirmLeavingEditors())) return
    setErr('')
    setBusy(true)
    try {
      if (shell) {
        // The launch page owns the choice on the phone: hand it over and let
        // it persist the mode, then boot or connect accordingly — including
        // the certificate-trust conversation for a self-signed serve.
        const q = mode === 'remote' ? `?mode=remote&addr=${encodeURIComponent(target)}` : '?mode=local'
        window.location.href = `${shell}/${q}`
        return
      }
      if (back) {
        // A remote page cannot reach the local Go over the Wails bridge — its
        // runtime posts to this page's origin — so the desktop app listens on
        // its loopback for exactly this request.
        const q =
          mode === 'remote'
            ? `&mode=remote&addr=${encodeURIComponent(target)}` +
              (accepted ? `&pin=${encodeURIComponent(accepted)}` : '')
            : '&mode=local'
        const res = await fetch(back + q)
        if (res.status === 428) {
          // The address answered TLS with a certificate nobody vouches for;
          // the answer is its fingerprint, and the decision is the user's.
          const probe = (await res.json()) as { needsPin?: boolean; fingerprint?: string; error?: string }
          if (probe.needsPin && probe.fingerprint) {
            setPinFp(probe.fingerprint)
            setBusy(false)
            return
          }
          throw new Error(probe.error || t('connect.control.error'))
        }
        if (!res.ok) throw new Error((await res.text().catch(() => '')) || t('connect.control.error'))
        return
      }
      if (!accepted) {
        const probe = await connectApi.probe(target)
        if (probe.needsPin) {
          setPinFp(probe.fingerprint)
          setBusy(false)
          return
        }
        if (!probe.ok) throw new Error(probe.error)
      }
      await connectApi.remote(target, accepted)
    } catch (e) {
      setErr(errText(e))
      setBusy(false)
    }
  }

  return (
    <>
      <h2>{t('settings.connect')}</h2>
      <div className="am-settings-card space-y-4">
        <Segmented
          size="sm"
          value={mode}
          onChange={(m) => {
            setMode(m)
            setPinFp('')
          }}
          options={[
            { value: 'local', label: t('connect.local') },
            { value: 'remote', label: t('connect.remote') },
          ]}
        />
        {mode === 'remote' && (
          <Field label={t('connect.addr')} hint={t('connect.addr.hint')}>
            <input
              className={`${inputClass} font-mono`}
              value={addr}
              onChange={(e) => {
                setAddr(e.target.value)
                setPinFp('')
              }}
              placeholder="http://192.168.1.10:8642"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </Field>
        )}
        <p className="text-[13px] leading-relaxed text-ink-400">
          {mode === 'remote' ? t('connect.remote.blurb') : t('connect.local.blurb')}
        </p>
        <p className="text-[13px] leading-relaxed text-ink-300">{tx('separate')}</p>
        {pinFp ? (
          <div className="space-y-2 rounded-card border hairline bg-ink-800 p-2.5">
            <p className="text-[13px] font-semibold text-ink-200">{t('connect.fingerprint')}</p>
            <p className="font-mono text-[12px] leading-relaxed break-all text-ink-100">{pinFp}</p>
            <p className="text-[13px] leading-relaxed text-ink-400">{t('connect.fingerprint.blurb')}</p>
            <Button variant="primary" disabled={busy} onClick={() => void apply(pinFp)}>
              {busy ? t('connect.applying') : t('connect.trust')}
            </Button>
          </div>
        ) : (
          changed && (
            <Button variant="primary" disabled={busy} onClick={() => void apply('')}>
              {busy ? t('connect.applying') : t('connect.apply')}
            </Button>
          )
        )}
        {err && <p className="text-[13px] text-danger">{err}</p>}
      </div>
    </>
  )
}

/**
 * A value meant to be carried to another device: shown in full, and copied
 * whole with one click — a 48-character token is for clipboards, not for eyes.
 */
function CopyableValue({ value }: { value: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)

  return (
    <span className="inline-flex max-w-full items-start gap-1.5">
      <span className="font-mono break-all text-ink-100">{value}</span>
      <button
        type="button"
        title={t('common.copy')}
        onClick={() => {
          void copyText(value).then(() => {
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1500)
          })
        }}
        className="shrink-0 rounded-control p-0.5 text-ink-500 transition-colors hover:bg-ink-800 hover:text-ink-200"
      >
        {copied ? <Check size={16} className="text-ok" /> : <ClipboardCopy size={16} />}
      </button>
    </span>
  )
}

/**
 * Serve mode: this desktop wearing the headless build's HTTP face, so a phone
 * or another machine connects to this very core — same hosts, same keys, same
 * running terminals. Desktop only: a served page or the phone's shell has no
 * server of its own to switch on.
 */
function ServeSettings() {
  const t = useT()
  const [failure, setFailure] = useState('')
  const [status, setStatus] = useState<ServeStatus | null>(null)
  const [addr, setAddr] = useState(':8642')
  const [useTLS, setUseTLS] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!isDesktop) return
    void serveApi
      .status()
      .then((st) => {
        setStatus(st)
        setAddr(st.addr || ':8642')
        setUseTLS(st.tls)
      })
      .catch(e => setFailure(errText(e)))
  }, [])

  if (!isDesktop) return null
  if (!status) return <p role="status">{failure || t('settings.checking')}</p>

  const toggle = async () => {
    setBusy(true)
    try {
      const st = status.running
        ? await serveApi.stop()
        : await serveApi.start({ enabled: true, addr, tls: useTLS })
      setStatus(st)
    } catch (e) {
      setStatus({ ...status, error: errText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2>{t('settings.serve')}</h2>
      <div className="am-settings-card space-y-4">
        <p className="text-[13px] leading-relaxed text-ink-400">{t('serve.blurb')}</p>

        {!status.running && (
          <div className="flex items-end gap-2">
            <Field label={t('serve.addr')} hint={t('serve.addr.hint')}>
              <input
                className={`${inputClass} font-mono`}
                value={addr}
                onChange={(e) => setAddr(e.target.value)}
                placeholder=":8642"
                spellCheck={false}
              />
            </Field>
            <label className="flex min-h-[34px] shrink-0 items-center gap-1.5 text-[13px] text-ink-300">
              <input
                type="checkbox"
                checked={useTLS}
                onChange={(e) => setUseTLS(e.target.checked)}
                className="h-3 w-3 shrink-0 accent-accent"
              />
              {t('serve.tls')}
            </label>
          </div>
        )}

        {status.running && (
          <dl className="am-settings-card am-info">
            <dt className="text-ink-500">{t('serve.urls')}</dt>
            <dd className="space-y-0.5">
              {(status.urls ?? []).map((u) => (
                <CopyableValue key={u} value={u} />
              ))}
            </dd>
            <dt className="text-ink-500">{t('serve.token')}</dt>
            <dd>
              <CopyableValue value={status.token} />
            </dd>
            {status.fingerprint && (
              <>
                <dt className="text-ink-500">{t('serve.fingerprint')}</dt>
                <dd>
                  <CopyableValue value={status.fingerprint} />
                </dd>
              </>
            )}
          </dl>
        )}

        <div className="flex items-center gap-2">
          <Button
            variant={status.running ? 'danger' : 'primary'}
            disabled={busy}
            onClick={() => void toggle()}
          >
            {status.running ? t('serve.stop') : t('serve.start')}
          </Button>
          {status.running && <span className="text-[13px] text-ok">{t('serve.running')}</span>}
        </div>
        {status.running && (
          <p className="text-[13px] leading-relaxed text-ink-400">{t('serve.hint')}</p>
        )}
        {status.error && <p className="text-[13px] text-danger">{status.error}</p>}
      </div>
    </>
  )
}

/**
 * Moving this installation somewhere else.
 *
 * It sits in Settings rather than in the tree's own menus because it is about
 * the installation rather than about any one host: what leaves here is every
 * host at once, and where it lands is a machine that has none.
 */
function TransferSettings() {
  const t = useT()
  const tx = backupText(useI18n(s => s.lang))
  const open = useDialogs((s) => s.open)

  return (
    <div className="mb-5">
      <h2>{t('settings.transfer')}</h2>
      <p className="mb-2 text-[13px] leading-relaxed text-ink-400">{t('settings.transfer.blurb')} {tx('configOnly')}</p>
      <div className="flex flex-wrap gap-3 mt-5">
        <Button size="sm" onClick={() => open({ kind: 'transfer', mode: 'export' })}>
          <Download size={16} /> {t('settings.transfer.export')}
        </Button>
        <Button size="sm" onClick={() => open({ kind: 'transfer', mode: 'import' })}>
          <Upload size={16} /> {t('settings.transfer.import')}
        </Button>
      </div>
    </div>
  )
}

/**
 * Language and time zone.
 *
 * They sit together because they answer the same question — how this app should
 * read to the person in front of it — and because the zone is the half people
 * forget: an agent's "seen 09:14" is a lie if the host is in Tokyo and you are
 * not. The zone is chosen, not inferred from the language, since working in
 * English from Shanghai is at least as common as the reverse.
 */
function LanguageSettings() {
  const t = useT()
  const fmt = useFmt()
  const lang = useI18n((s) => s.lang)
  const setLang = useI18n((s) => s.setLang)
  const tz = useI18n((s) => s.tz)
  const setTz = useI18n((s) => s.setTz)
  // Built once: on a runtime that knows every zone this is a 400-entry list.
  const zones = useMemo(() => timeZones(), [])
  const here = systemTimeZone()

  return (
    <div className="am-language">
      <Field label={t('settings.language')} hint={t('settings.language.hint')}>
        <select
          className={inputClass}
          value={lang}
          onChange={(e) => setLang(e.target.value as Lang)}
        >
          {LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.native}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label={t('settings.timezone')}
        hint={t('settings.timezone.now', { time: fmt.dateTime(Math.floor(Date.now() / 1000)) })}
      >
        <select className={inputClass} value={tz} onChange={(e) => setTz(e.target.value)}>
          <option value="">
            {t('settings.timezone.system')} — {here} {offsetLabel(here)}
          </option>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z} {offsetLabel(z)}
            </option>
          ))}
        </select>
      </Field>
    </div>
  )
}

/**
 * The local model runtime.
 *
 * AgentMux does not manage Ollama — it does not start it or pull models. What
 * it owes the user is an honest account of what is there, because "connected,
 * but the model you named is not installed" is the usual way this is broken and
 * it is invisible from anywhere else in the app.
 */
function LocalModelSettings() {
  const t = useT()
  const toast = useAppStore((s) => s.toast)
  const [failure, setFailure] = useState('')
  const [cfg, setCfg] = useState<LLMConfig | null>(null)
  const [status, setStatus] = useState<LLMStatus | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const c = await llmApi.config()
        if (!alive) return
        setCfg(c)
        const s = await llmApi.status()
        if (alive) setStatus(s)
      } catch (e) {
        if (alive) setFailure(errText(e))
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  if (!cfg) return <p role="status" className="am-settings-card">{failure || t('settings.checking')}</p>

  const set = <K extends keyof LLMConfig>(k: K, v: LLMConfig[K]) =>
    setCfg((c) => (c ? { ...c, [k]: v } : c))

  // Only embedding models are offered for the embedding slot, by name: picking
  // a chat model there produces vectors that are technically valid and useless.
  const embedCandidates = (status?.models ?? []).filter((m) =>
    /embed|bge|nomic|gte|minilm/i.test(m.name),
  )
  const chatCandidates = (status?.models ?? []).filter((m) => !embedCandidates.includes(m))

  return (
    <>
      <h2 className="flex items-center gap-2"><BrandIcon brand="ollama" size={22}/>{t('llm.title')} · Ollama</h2>
      {failure && <p role="alert" className="text-danger mb-3">{failure}</p>}
      <div className="am-settings-card space-y-4">
        <Field label={t('llm.address')} hint={t('llm.address.hint')}>
          <input
            value={cfg.baseUrl}
            onChange={(e) => set('baseUrl', e.target.value)}
            placeholder="http://127.0.0.1:11434"
            className={inputClass}
          />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('llm.chatModel')}>
            <input
              list="agentmux-chat-models"
              value={cfg.chatModel}
              onChange={(e) => set('chatModel', e.target.value)}
              className={inputClass}
            />
            <datalist id="agentmux-chat-models">
              {chatCandidates.map((m) => (
                <option key={m.name} value={m.name} />
              ))}
            </datalist>
          </Field>
          <Field label={t('llm.embedModel')} hint={t('llm.embedModel.hint')}>
            <input
              list="agentmux-embed-models"
              value={cfg.embedModel}
              onChange={(e) => set('embedModel', e.target.value)}
              className={inputClass}
            />
            <datalist id="agentmux-embed-models">
              {embedCandidates.map((m) => (
                <option key={m.name} value={m.name} />
              ))}
            </datalist>
          </Field>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                setStatus(await llmApi.saveConfig(cfg))
                setFailure('')
                toast('ok', t('llm.saved'))
              } catch (e) {
                toast('error', errText(e))
              } finally {
                setBusy(false)
              }
            }}
          >
            {t('llm.saveAndTest')}
          </Button>
          {status && (
            <span
              className={clsx(
                'text-[13px]',
                status.reachable ? 'text-ok' : 'text-danger',
              )}
            >
              {status.reachable ? `Ollama ${status.version}` : t('llm.notReachable')}
            </span>
          )}
          {status?.reachable && (
            <span className="flex flex-wrap gap-3 mt-5">
              <span
                className={clsx(
                  'text-[13px]',
                  status.chatModelReady ? 'text-ink-500' : 'text-warn',
                )}
              >
                {status.chatModelReady ? t('llm.planningOk') : t('llm.planningMissing')}
              </span>
              <span
                className={clsx(
                  'text-[13px]',
                  status.embedModelReady ? 'text-ink-500' : 'text-warn',
                )}
              >
                {status.embedModelReady ? t('llm.embeddingOk') : t('llm.embeddingMissing')}
              </span>
            </span>
          )}
        </div>

        {status?.hint && (
          <p className="rounded-control border hairline bg-ink-800 px-2.5 py-2 font-mono text-[13px] text-ink-300">
            {status.hint}
          </p>
        )}
      </div>
      <p className="mb-5 text-[13px] leading-relaxed text-ink-400">{t('llm.privacy')}</p>
    </>
  )
}
