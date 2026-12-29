import {
  AlertTriangle, ArrowRight, Check, ChevronDown, Clock3, Copy as CopyIcon, DatabaseBackup, Download,
  FileLock2, HardDrive, KeyRound, LoaderCircle, Monitor, RefreshCw, Server, ShieldCheck,
  Smartphone, Unplug,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { call, errText, getRemoteAddr, getShellOrigin, isDesktop, isShellDesktop, on } from '../lib/api'
import {
  intervals, maxInMemory, readArchive, recoveryCommands, validArchive, validPlan,
  type Archive, type BackupPlan, type BackupStatus, type RecoveryKey,
} from '../lib/backup'
import { copyText } from '../lib/clipboard'
import { useFmt, useI18n, useT } from '../store/useI18n'
import { backupError, backupText } from './backupText'
import { Button, Field, Switch } from './ui'
import './backup.css'

function useLabels() {
  return backupText(useI18n(s => s.lang))
}

const backup = {
  status: () => call<BackupStatus>('BackupService', 'Status'),
  key: () => call<RecoveryKey>('BackupService', 'NewKey'),
  configure: (plan: BackupPlan) => call<BackupStatus>('BackupService', 'Configure', plan),
  run: () => call<BackupStatus>('BackupService', 'Run'),
  read: (name: string, offset: number) => call<string>('BackupService', 'Read', name, offset),
}

function downloadBlob(name: string, blob: Blob) {
  const target = document.createElement('a')
  target.href = URL.createObjectURL(blob)
  target.download = name
  document.body.append(target)
  target.click()
  target.remove()
  window.setTimeout(() => URL.revokeObjectURL(target.href), 30000)
}

function Copy({ value }: { value: string }) {
  const t = useT()
  const tx = useLabels()
  const [result, copied] = useState<boolean>()
  return <>
    <Button size="sm" onClick={() => void copyText(value).then(ok => {
      copied(ok)
      window.setTimeout(() => copied(undefined), 2500)
    })}>{result ? <Check size={15}/> : <CopyIcon size={15}/>}{result ? tx('copied') : t('common.copy')}</Button>
    {result === false && <small role="status">{tx('copyFailure')}</small>}
  </>
}

function coreAddress() {
  try {
    return new URL(getRemoteAddr() || window.location.origin).origin
  } catch {
    return ''
  }
}

function CoreSummary({ status, connect }: { status: BackupStatus; connect?: () => void }) {
  const tx = useLabels()
  const fmt = useFmt()
  const Icon = { server: Server, android: Smartphone, desktop: Monitor }[status.mode]
  const state = status.running ? 'running' : status.error ? 'failed' :
    !status.configured ? 'pending' : status.enabled ? 'ready' : 'paused'
  return <section className="am-settings-card bk-summary">
    <div className="bk-row">
      <span className="bk-logo"><Icon size={21}/></span>
      <div className="bk-fill">
        <h3>{tx(status.mode)}</h3>
        {!isDesktop && status.mode !== 'android' && <small>{coreAddress()}</small>}
      </div>
      {connect && <Button variant="subtle" size="sm" onClick={connect}>{tx('switch')}<ArrowRight size={14}/></Button>}
    </div>
    <p>{tx(({ server: 'serverInfo', android: 'androidInfo', desktop: 'desktopInfo' } as const)[status.mode])}</p>
    <dl className="bk-stats">
      <div><dt>{tx('status')}</dt><dd role="status" className="bk-state" data-state={state}><i/>{tx(state)}</dd></div>
      <div><dt>{tx('last')}</dt><dd>{status.lastSuccess > 0 ? fmt.dateTime(status.lastSuccess) : '—'}</dd></div>
      <div><dt>{tx('next')}</dt><dd>{status.enabled && status.nextRun > 0 ? fmt.dateTime(status.nextRun) : '—'}</dd></div>
    </dl>
  </section>
}

interface PlanProps {
  status: BackupStatus
  busy: boolean
  save: (plan: BackupPlan) => void
  run: () => void
}

function Policy({ status, busy, save, run }: PlanProps) {
  const t = useT()
  const tx = useLabels()
  const lang = useI18n(s => s.lang)
  // The recovery key exists only while the initial setup is visible.
  const [pair, show] = useState<RecoveryKey>()
  const [error, warn] = useState('')
  const [generating, wait] = useState(false)
  const [confirmed, confirm] = useState(false)
  const [enabled, enable] = useState(status.configured ? status.enabled : true)
  const [hours, interval] = useState(status.intervalHours || 24)
  const [keep, retain] = useState(String(status.keep || 14))
  const valid = validPlan(hours, keep)
  const changed = enabled !== status.enabled || hours !== status.intervalHours || +keep !== status.keep
  const disabled = busy || generating || status.running
  const apply = () => save({ enabled, intervalHours: hours, keep: +keep, recipient: pair?.recipient ?? status.recipient })
  const generate = async () => {
    wait(true)
    warn('')
    try {
      const value = await backup.key()
      if (!value.recipient || !value.identity) throw new Error()
      show(value)
    } catch (e) {
      warn(backupError(errText(e), lang))
    } finally { wait(false) }
  }
  return <section className="am-settings-card bk-policy">
    <div className="bk-row">
      <Clock3 size={18}/><h3 className="bk-fill">{tx('auto')}</h3>
      {status.configured && <Switch checked={enabled} onChange={enable} disabled={disabled} label={tx('auto')}/>}
    </div>
    <div className="bk-controls">
      <Field label={tx('interval')}>
        <select className="am-input bk-hours" disabled={disabled || !enabled} value={hours} onChange={e => interval(+e.target.value)}>
          {intervals.map(n => <option key={n} value={n}>{n === 1 ? tx('hourly') : n === 24 ? tx('daily') :
            n === 168 ? tx('weekly') : tx('hours', { n })}</option>)}
        </select>
      </Field>
      <Field label={tx('keep')}>
        <input type="number" inputMode="numeric" min={1} max={100} step={1} className="am-input bk-keep"
          disabled={disabled} value={keep} aria-invalid={!valid} onChange={e => retain(e.target.value)}/>
      </Field>
    </div>
    {!valid && <p role="alert">{tx('invalid')}</p>}
    <p>{tx('retention')}</p>
    {status.configured && <details>
      <summary><KeyRound size={15}/>{tx('publicKey')}<ChevronDown size={15}/></summary>
      <code>{status.recipient}</code>
    </details>}
    {status.configured ? <div className="bk-row bk-actions">
      {changed && <Button className="bk-save" variant="primary" disabled={disabled || !valid} onClick={apply}>{t('common.save')}</Button>}
      <Button className="bk-now" disabled={disabled || changed} variant={changed ? 'ghost' : 'primary'} onClick={run}>
        {status.running ? <LoaderCircle className="animate-spin" size={16}/> : <DatabaseBackup size={16}/>}
        {tx(status.running ? 'running' : 'now')}
      </Button>
    </div> : pair ? <div className="bk-pair">
      <p><KeyRound size={16}/>{tx('caution')}</p>
      <code className="bk-secret">{pair.identity}</code>
      <div className="bk-row">
        {!getShellOrigin() && !isShellDesktop && <Button size="sm" className="bk-key-save"
          onClick={() => downloadBlob('agentmux-recovery.key', new Blob([pair.identity + '\n'], { type: 'text/plain' }))}>
          <Download size={15}/>{tx('saveKey')}
        </Button>}
        <Copy value={pair.identity}/>
      </div>
      <label><input type="checkbox" checked={confirmed} disabled={disabled} onChange={e => confirm(e.target.checked)}/>{tx('confirmKey')}</label>
      <div className="bk-row">
        <Button className="bk-activate" variant="primary" disabled={disabled || !valid || !confirmed} onClick={apply}>{tx('enable')}</Button>
        <Button disabled={disabled} onClick={() => { show(undefined); confirm(false) }}>{t('common.cancel')}</Button>
      </div>
    </div> : <>
      <p>{tx('coverage')}</p>
      <Button className="bk-generate" disabled={disabled || !valid} variant="primary" onClick={() => void generate()}>
        <KeyRound size={16}/>{tx('setUp')}
      </Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>
}

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB'
  return (bytes / (1024 ** 2)).toFixed(1) + ' MiB'
}

type SavePicker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>

function Files({ files, mode }: { files: Archive[]; mode: BackupStatus['mode'] }) {
  const tx = useLabels()
  const fmt = useFmt()
  const lang = useI18n(s => s.lang)
  const [more, expand] = useState(false)
  const [name, active] = useState('')
  const [percent, progress] = useState(0)
  const [error, warn] = useState('')
  const inFlight = useRef<AbortController | null>(null)
  const android = !!getShellOrigin()
  useEffect(() => () => inFlight.current?.abort(), [])
  async function download(file: Archive) {
    if (inFlight.current || !validArchive(file.name)) return
    const controller = new AbortController()
    inFlight.current = controller
    warn('')
    active(file.name)
    progress(0)
    let sink: FileSystemWritableFileStream | undefined
    try {
      const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker
      if (file.bytes > maxInMemory) {
        if (!picker) throw new Error('backup: tooLarge')
        const handle = await picker.call(window, { suggestedName: file.name })
        sink = await handle.createWritable()
      }
      const parts: BlobPart[] = []
      await readArchive(file, backup.read, async data => {
        if (sink) await sink.write(data)
        else parts.push(data)
      }, progress, controller.signal)
      if (sink) await sink.close()
      else downloadBlob(file.name, new Blob(parts, { type: 'application/octet-stream' }))
    } catch (e) {
      if (sink) await sink.abort().catch(() => {})
      if (!controller.signal.aborted && !(e instanceof DOMException && e.name === 'AbortError')) {
        warn(backupError(errText(e), lang, true))
      }
    } finally {
      inFlight.current = null
      active('')
    }
  }
  return <>
    <div className="bk-files">
      {(more ? files : files.slice(0, 4)).map(file =>
        <article key={file.name} className="bk-row">
          <FileLock2 size={20}/>
          <div className="bk-fill">
            <strong>{fmt.dateTime(file.createdAt)}</strong> <small>{size(file.bytes)}</small>
            <small className="bk-name">{file.name}</small>
          </div>
          {android ? mode === 'android' && validArchive(file.name) &&
            <a className="am-button bk-download" href={'agentmux-backup://save/' + file.name}>
              <Download size={15}/>{tx('saveFile')}
            </a> :
            <Button size="sm" className="bk-download" disabled={!!name} onClick={() => void download(file)}>
              <Download size={15}/>{name === file.name ? percent + '%' : tx('saveFile')}
            </Button>}
        </article>)}
      {!files.length && <small>{tx('empty')}</small>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!!files.length && android && mode !== 'android' && <p>{tx('remoteSave')}</p>}
    {!!files.length && isShellDesktop && <p>{tx(isDesktop ? 'desktopSave' : 'remoteSave')}</p>}
    {files.length > 4 && <Button size="sm" variant="subtle" onClick={() => expand(!more)}>
      {more ? tx('less') : tx('showMore', { n: files.length })}
    </Button>}
  </>
}

function Restore({ files }: { files: Archive[] }) {
  const tx = useLabels()
  const fmt = useFmt()
  const [name, select] = useState('')
  const selected = files.find(file => file.name === name) ?? files[0]
  return <details className="am-settings-card bk-restore">
    <summary><ShieldCheck size={18}/>{tx('restore')}<ChevronDown size={16}/></summary>
    <p>{tx('prepare')}</p>
    {!!files.length && <Field label={tx('select')}>
      <select className="am-input" value={selected.name} onChange={e => select(e.target.value)}>
        {files.map((file, index) => <option key={file.name} value={file.name}>#{index + 1} · {fmt.dateTime(file.createdAt)} · {size(file.bytes)}</option>)}
      </select>
    </Field>}
    <p>{tx('params')}</p>
    {recoveryCommands(selected?.name).map((cmd, i) =>
      <div key={cmd}>
        <div className="bk-row"><strong className="bk-fill">{i + 1}. {tx(i ? 'recover' : 'verify')}</strong><Copy value={cmd}/></div>
        <code>{cmd}</code>
      </div>)}
    <p>{tx('restart')}</p>
  </details>
}

export function BackupSettings({ connect }: { connect?: () => void }) {
  const t = useT()
  const tx = useLabels()
  const fmt = useFmt()
  const lang = useI18n(s => s.lang)
  const [status, show] = useState<BackupStatus>()
  const [failure, fail] = useState('')
  const [busy, wait] = useState(false)
  const sequence = useRef(0)
  const mutating = useRef(false)
  const refresh = useCallback(async () => {
    if (mutating.current) return
    const current = ++sequence.current
    try {
      const next = await backup.status()
      if (current === sequence.current) { show(next); fail('') }
    } catch (e) {
      if (current === sequence.current) fail(errText(e))
    }
  }, [])
  useEffect(() => {
    void refresh()
    const off = on('backup:changed', refresh)
    window.addEventListener('agentmux:stream-resumed', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      off()
      window.removeEventListener('agentmux:stream-resumed', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])
  useEffect(() => {
    const timer = window.setInterval(refresh, status?.running ? 1600 : 30000)
    return () => clearInterval(timer)
  }, [status?.running, refresh])
  const [changeError, warn] = useState('')
  async function change(plan?: BackupPlan) {
    if (mutating.current) return
    sequence.current++
    mutating.current = true
    wait(true)
    warn('')
    try {
      const next = await (plan ? backup.configure(plan) : backup.run())
      show(next)
      fail('')
    } catch (e) {
      warn(errText(e))
    } finally {
      mutating.current = false
      wait(false)
      void refresh()
    }
  }
  const files = status?.files ?? []
  return <div className="bk-panel" data-mode={status?.mode}>
    <div className="bk-row bk-heading">
      <h2 className="bk-fill">{tx('title')}</h2>
      <Button variant="subtle" size="sm" disabled={busy} className="bk-refresh"
        onClick={() => { warn(''); void refresh() }}><RefreshCw size={15}/>{t('common.refresh')}</Button>
    </div>
    {failure && <p role="alert"><Unplug size={16}/>{backupError(failure, lang)}</p>}
    {!failure && !status && <p role="status">{t('common.loading')}</p>}
    {status && <>
      <CoreSummary status={status} connect={connect}/>
      {status.error && <p role="alert">
        <AlertTriangle size={16}/>{status.lastAttempt > 0 && fmt.dateTime(status.lastAttempt)} {backupError(status.error, lang)}
      </p>}
      <Policy key={JSON.stringify([status.recipient, status.enabled, status.intervalHours, status.keep])}
        status={status} busy={busy || !!failure}
        save={plan => void change(plan)} run={() => void change()}/>
      {changeError && <p role="alert">{backupError(changeError, lang)}</p>}
      <section className="am-settings-card bk-archives">
        <div className="bk-row"><HardDrive size={18}/><h3 className="bk-fill">{tx('archives')} · {files.length}</h3></div>
        <p>{tx('location')}{status.external && ' · ' + tx('external')}<span className="bk-path">{status.directory}</span></p>
        <Files files={files} mode={status.mode}/>
        {status.mode !== 'android' && <p>{tx('storage')}</p>}
      </section>
    </>}
    <Restore files={files}/>
  </div>
}
