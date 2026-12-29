import { BrandIcon } from '../BrandIcon'
import { TmuxHealth } from '../TmuxHealth'
import { ToolEmpty } from './PanelParts'
import './toolkit.css'
import clsx from 'clsx'
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  Download,
  Monitor,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Terminal,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, toolkit } from '../../lib/api'
import type { InstallMethod, ToolReport, ToolStatus } from '../../lib/types'
import { useAppStore } from '../../store/useAppStore'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import type { TFunc } from '../../lib/i18n'
import { Button, IconButton, textareaClass } from '../ui'
import { Tooltip } from '../Tooltip'

/**
 * One-click install for the common agent CLIs.
 *
 * Each install opens a terminal tab for interactive prompts. Without a
 * session manager the tab must stay open for the duration of the install.
 */
export function ToolkitPanel({ serverId }: { serverId: string }) {
  const host = useAppStore(s => s.snapshot.servers.find(h => h.id === serverId)?.name)
  const openTab = useAppStore((s) => s.openTab)
  const toast = useAppStore((s) => s.toast)
  const openDialog = useDialogs((s) => s.open)
  const t = useT()

  const [report, setReport] = useState<ToolReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const request = useRef(0)
  const [busyTool, setBusyTool] = useState<string | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [custom, setCustom] = useState('')

  const load = useCallback(async () => {
    // A manual refresh can overlap an automatic post-install check.
    const current = ++request.current
    setLoading(true)
    setError('')
    try {
      const r = await toolkit.detect(serverId)
      if (current !== request.current) return
      setError(r.error)
      setReport(r.agents?.length || r.runtimes?.length
        ? { ...r, agents: r.agents ?? [], runtimes: r.runtimes ?? [] }
        : null)
    } catch (e) {
      if (current !== request.current) return
      setError(errText(e))
      setReport(null)
    } finally {
      if (current === request.current) setLoading(false)
    }
  }, [serverId])

  useEffect(() => {
    void load()
  }, [load])

  // Installs finish in a tmux window the user may never look at, so the panel
  // re-probes the tool itself and reports the outcome instead of waiting for a
  // manual re-check.
  const watchTimers = useRef<Set<number>>(new Set())
  useEffect(() => {
    const timers = watchTimers.current
    return () => {
      for (const id of timers) clearTimeout(id)
      timers.clear()
    }
  }, [serverId])

  function watchInstall(status: ToolStatus) {
    let tries = 0
    const tick = async () => {
      tries++
      try {
        const p = await toolkit.verify(serverId, status.tool.id)
        if (p.installed && (!p.tmux || p.tmux.available)) {
          toast(
            'ok',
            p.version
              ? t('toolkit.installDone', { name: status.tool.name, version: p.version })
              : t('toolkit.installDoneNoVersion', { name: status.tool.name }),
          )
          await load()
          return
        }
      } catch {
        // The server may be busy with the install itself — keep polling.
      }
      // Give up quietly after ~10 minutes; slow networks legitimately take long.
      if (tries < 120) watchTimers.current.add(window.setTimeout(tick, 5000))
    }
    watchTimers.current.add(window.setTimeout(tick, 8000))
  }

  async function install(status: ToolStatus, method: InstallMethod) {
    setBusyTool(status.tool.id)
    try {
      const started = await toolkit.install(serverId, status.tool.id, method.id)
      if (started.usesTmux) {
        openTab({
          title: t('toolkit.installTab', { name: started.toolName }),
          kind: 'tmux',
          serverId,
          workspaceId: '',
          agentId: '',
          tmuxSession: started.session,
        })
        toast(
          'ok',
          started.needsRoot
            ? t('toolkit.installingSudo', { name: started.toolName })
            : t('toolkit.installingTmux', {
                name: started.toolName,
                session: started.session,
              }),
        )
      } else {
        // tmux is the thing being installed, so there is no session to use yet.
        openTab({
          title: t('toolkit.installTab', { name: started.toolName }),
          kind: 'command',
          serverId,
          workspaceId: '',
          agentId: '',
          tmuxSession: '',
          command: started.command,
        })
        toast('warn', t('toolkit.installingShell', { name: started.toolName }))
      }
      watchInstall(status)
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setBusyTool(null)
    }
  }

  async function verify(status: ToolStatus) {
    try {
      const p = await toolkit.verify(serverId, status.tool.id)
      if (p.tmux && !p.tmux.available) toast('warn', p.tmux.error || t('control.runtimeFailed'))
      else if (p.installed)
        toast(
          'ok',
          p.version
            ? t('toolkit.verified', {
                name: status.tool.name,
                version: p.version,
                path: p.path,
              })
            : t('toolkit.verifiedNoVersion', { name: status.tool.name, path: p.path }),
        )
      else toast('warn', t('toolkit.notOnPath', { name: status.tool.name }))
      await load()
    } catch (e) {
      toast('error', errText(e))
    }
  }

  async function runCustom() {
    const script = custom.trim()
    if (!script || busyTool) return
    setBusyTool('custom')
    try {
      const started = await toolkit.installCustom(serverId, 'custom install', script)
      openTab({
        title: t('toolkit.customInstall'),
        kind: started.usesTmux ? 'tmux' : 'command',
        serverId,
        workspaceId: '',
        agentId: '',
        tmuxSession: started.session,
        command: started.command,
      })
      setCustom('')
      setCustomOpen(false)
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setBusyTool(null)
    }
  }

  // A command discovered on this machine must not silently default to a
  // workspace on the first machine in the database.
  function createAgentOnHost(command: string) {
    const { selection, snapshot } = useAppStore.getState()
    const preferred = selection.kind === 'workspace' ? selection.id : selection.kind === 'agent'
      ? snapshot.agents.find(a => a.id === selection.id)?.workspaceId : undefined
    const spaces = snapshot.workspaces.filter(w => w.serverId === serverId)
    const workspace = spaces.find(w => w.id === preferred) ?? spaces[0]
    const add = (workspaceId: string) => openDialog({ kind: 'agent', workspaceId, presetCommand: command })
    if (workspace) return add(workspace.id)
    const create = (projectId?: string) => openDialog({ kind: 'workspace', serverId, projectId, onSaved: w => add(w.id) })
    if (snapshot.projects.length) create()
    else openDialog({ kind: 'project', onSaved: p => create(p.id) })
  }

  const tmuxMissing = report?.runtimes.some((r) => r.tool.id === 'tmux' && !r.installed)
  const environment = [report?.os, report?.shell].filter(Boolean).join(' · ')

  return (
    <div className="cli-setup am-stack">
      {host && <strong className="cli-host">{host}</strong>}
      <div className="cli-toolbar">
        {environment && <div className="cli-env"><Monitor size={16} /><code>{environment}</code></div>}
        <div className="am-actions">
          <button type="button" className="am-button" aria-expanded={customOpen}
            onClick={() => setCustomOpen(!customOpen)}>
            <Terminal size={16} /> {t('toolkit.customScript')}
          </button>
          <Button onClick={load} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />
            {t('toolkit.redetect')}
          </Button>
        </div>
      </div>

      {customOpen && (
        <div className="am-surface">
          <textarea
            rows={3}
            aria-label={t('toolkit.customScript')}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder={t('toolkit.customPlaceholder')}
            className={clsx(textareaClass, 'font-mono')}
          />
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="subtle" onClick={() => setCustomOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="primary" disabled={!custom.trim() || !!busyTool} onClick={runCustom}>
              {busyTool === 'custom' ? t('toolkit.starting') : t('toolkit.run')}
            </Button>
          </div>
        </div>
      )}

      {error && <div className="cli-error" role="alert">
        <AlertTriangle size={17} />
        <div><strong>{t('toolkit.detectFailed')}</strong><p>{error}</p></div>
        <Button size="sm" onClick={load} disabled={loading}>{t('common.retry')}</Button>
      </div>}
      {report?.tmux && <TmuxHealth info={report.tmux} serverId={serverId} toolkit />}
      {tmuxMissing && !report?.tmux && (
        <p className="am-surface am-warning flex items-start gap-2 am-copy leading-relaxed text-warn">
          <ShieldAlert size={16} className="mt-0.5 shrink-0" />
          {t('toolkit.tmuxMissing')}
        </p>
      )}

      {!report && loading && <p role="status" className="cli-loading">{t('toolkit.detecting')}</p>}
      {!report && !loading && !error && (
        <ToolEmpty icon={Sparkles} title={t('toolkit.notDetected')} hint={t('toolkit.notDetected.hint')} />
      )}
      {report && (['agents', 'runtimes'] as const).map(group => {
        const rows = report[group]
        if (!rows.length) return null
        const agents = group === 'agents'
        const title = t(`toolkit.${group}`)
        return (
          <section key={group} className="cli-group" aria-label={title} aria-busy={loading}>
            <div className="cli-grid cli-head">
              <h3>{title}<span>{rows.length}</span></h3>
              <span>{t('toolkit.status')}</span>
              <span>{t('toolkit.method')}</span>
              <span>{t('palette.section.actions')}</span>
            </div>
            <div className="cli-list">
              {rows.map(s => (
                <ToolRow key={s.tool.id}
                  status={s}
                  unusable={s.tool.id === 'tmux' && !!report.tmux && !report.tmux.available}
                  busy={busyTool === s.tool.id}
                  onInstall={install}
                  onVerify={verify}
                  onUseAsAgent={agents ? () => createAgentOnHost(s.tool.runCommand) : undefined}
                  t={t}
                />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function methodName(method: InstallMethod, t: TFunc) {
  const { id } = method
  if (id === 'native' || id === 'npm' || id === 'script' || id === 'nvm') return t(`toolkit.${id}`)
  return method.label
}

function toolSubtitle(status: ToolStatus, t: TFunc) {
  const { id, vendor, binary } = status.tool
  if (vendor) return vendor
  if (id === 'tmux' || id === 'node' || id === 'docker' || id === 'ollama' || id === 'pipx') {
    return t(`toolkit.${id}`)
  }
  return binary
}

// Keep the version visible in narrow inspectors even when --version prints
// the product name and a build hash. The disclosure retains the entire output.
function versionSummary(version: string) {
  return version?.match(/\bv?\d+\.\d+[\w.+-]*/)?.[0] ?? version
}

function ToolRow({
  unusable, status, busy, onInstall, onVerify, onUseAsAgent, t,
}: {
  unusable: boolean
  status: ToolStatus
  busy: boolean
  onInstall: (s: ToolStatus, m: InstallMethod) => Promise<void>
  onVerify: (s: ToolStatus) => Promise<void>
  onUseAsAgent?: () => void
  t: TFunc
}) {
  const [expanded, setExpanded] = useState(false)
  const [checking, setChecking] = useState(false)
  const { tool, installed, version, path, blocked } = status
  const methods = status.available ?? []
  const primary = methods[0]
  const canInstall = !installed && !!primary
  const canUse = installed && !!onUseAsAgent
  // Keep unknown diagnostics intact when the server has a newer catalogue.
  const missing = blocked?.match(/^needs one of: (.+)$/)?.[1]
  const state = installed ? (unusable ? 'unusable' : 'detected')
    : primary ? 'available' : missing ? 'needs' : 'manual'
  const detail = installed ? versionSummary(version) || path || '—'
    : primary ? methodName(primary, t)
    : missing ? missing.split(', ').join(` ${t('toolkit.either')} `)
    : !blocked || blocked.startsWith('no install method') ? t('toolkit.manualHint') : blocked
  const verify = async () => {
    setChecking(true)
    try { await onVerify(status) } finally { setChecking(false) }
  }

  return (
    <article className="cli-row" aria-label={tool.name}>
      <div className="cli-grid">
        <div className="cli-name">
          <span><BrandIcon brand={tool.id} size={23} fallback={Terminal} /></span>
          <div>
            <h4>{tool.name}</h4>
            <p>{toolSubtitle(status, t)}</p>
          </div>
        </div>
        <span className="cli-status" data-state={state}>{t(`toolkit.${state}`)}</span>
        <div className="cli-method">
          <span title={installed && version ? version : detail}>{detail}</span>
          {canInstall && primary.needsRoot && <strong>sudo</strong>}
        </div>
        <div className="cli-actions">
          {canInstall ? (
            <Button size="sm" className="cli-main cli-install" disabled={busy}
              onClick={() => onInstall(status, primary)}>
              <Download size={15} />{busy ? t('toolkit.starting') : t('panel.install')}
            </Button>
          ) : canUse ? (
            <Button size="sm" className="cli-main cli-install" onClick={onUseAsAgent}>{t('toolkit.useAsAgent')}</Button>
          ) : (
            <Button size="sm" className="cli-main" disabled={checking} onClick={verify}>
              <RefreshCw size={14} className={checking ? 'animate-spin' : undefined} />{t('toolkit.recheck')}
            </Button>
          )}
          {tool.docs && <Tooltip label={`${tool.name} · ${t('toolkit.docs')}`}>
            <a className="cli-doc am-icon-btn" href={tool.docs} draggable={false} target="_blank" rel="noreferrer">
              <BookOpen size={16} /><span>{t('toolkit.docs')}</span>
            </a>
          </Tooltip>}
          <IconButton tip={t('toolkit.details', { name: tool.name })} aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            <ChevronDown size={17} />
          </IconButton>
        </div>
      </div>
      {expanded && <div className="cli-details">
        <div className="cli-summary">
          <div>
            <p>{tool.description}</p>
            {installed && version && <code>{version}</code>}
            {installed && path && <code>{path}</code>}
            {!installed && !primary && <p className="text-warn">{detail}</p>}
          </div>
          {(canUse || canInstall) && <Button size="sm" disabled={checking} onClick={verify}>
            <RefreshCw size={14} className={checking ? 'animate-spin' : undefined} />{t('toolkit.recheck')}
          </Button>}
        </div>
        {methods.map((m, index) => (
          <div key={m.id} className="cli-command">
            <div>
              <span>{methodName(m, t)}{m.needsRoot && <strong>sudo</strong>}</span>
              {index > 0 && <Button size="sm" disabled={busy} onClick={() => onInstall(status, m)}>
                <Download size={15} />{t('toolkit.install', { method: methodName(m, t) })}
              </Button>}
            </div>
            <code>{m.script}</code>
          </div>
        ))}
      </div>}
    </article>
  )
}
