import { BrandIcon } from '../BrandIcon'
import { TmuxHealth } from '../TmuxHealth'
import { LoadingButton, ToolEmpty } from './PanelParts'
import clsx from 'clsx'
import {
  CheckCircle2,
  ChevronDown,
  Circle,
  Download,
  ExternalLink,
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
import { Badge, Button, textareaClass } from '../ui'

/**
 * One-click install for the common agent CLIs.
 *
 * Installs are never fired into a bare exec channel: they land in a tmux
 * session, so losing the connection cannot abandon a half-written package tree,
 * and prompts — a sudo password, a licence — are answerable by attaching.
 */
export function ToolkitPanel({ serverId }: { serverId: string }) {
  const openTab = useAppStore((s) => s.openTab)
  const toast = useAppStore((s) => s.toast)
  const openDialog = useDialogs((s) => s.open)
  const t = useT()

  const [report, setReport] = useState<ToolReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyTool, setBusyTool] = useState<string | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [custom, setCustom] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const r = await toolkit.detect(serverId)
      // An unreachable host can return an error with null tool lists.
      setReport(
        r.error && !r.agents && !r.runtimes
          ? null
          : {
              ...r,
              agents: r.agents ?? [],
              runtimes: r.runtimes ?? [],
            },
      )
      if (r.error) toast('error', r.error)
    } catch (e) {
      toast('error', errText(e))
      setReport(null)
    } finally {
      setLoading(false)
    }
  }, [serverId, toast])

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
    if (!script) return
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

  const tmuxMissing = report?.runtimes.find((r) => r.tool.id === 'tmux' && !r.installed)

  return (
    <div className="am-stack">
      <div className="am-toolbar">
        {report?.os && (
          <p className="am-note am-faint font-mono">
            {report.os} · {report.shell}
          </p>
        )}
        <div className="am-actions">
          <Button onClick={() => setCustomOpen((v) => !v)}>
            <Terminal size={16} /> {t('toolkit.customScript')}
          </Button>
          <LoadingButton loading={loading} load={load} title={t('toolkit.redetect')} />
        </div>
      </div>

      {report?.tmux && <TmuxHealth info={report.tmux} serverId={serverId} toolkit />}
      {tmuxMissing && !report?.tmux && (
        <p className="am-surface am-warning flex items-start gap-2 am-copy leading-relaxed text-warn">
          <ShieldAlert size={16} className="mt-0.5 shrink-0" />
          {t('toolkit.tmuxMissing')}
        </p>
      )}

      {customOpen && (
        <div className="am-surface">
          <textarea
            rows={3}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder={t('toolkit.customPlaceholder')}
            className={clsx(textareaClass, 'font-mono')}
          />
          <div className="mt-1.5 flex justify-end">
            <Button variant="primary" disabled={!custom.trim()} onClick={() => void runCustom()}>
              {t('toolkit.run')}
            </Button>
          </div>
        </div>
      )}

      <div className="am-stack">
        {!report && !loading && (
          <ToolEmpty
            icon={Sparkles}
            title={t('toolkit.notDetected')}
            hint={t('toolkit.notDetected.hint')}
          />
        )}
        {report && (
          <>
            <Section title={t('toolkit.agents')} />
            <div className="am-library">
              {report.agents.map((s) => (
                <ToolRow
                  key={s.tool.id}
                  status={s}
                  busy={busyTool === s.tool.id}
                  onInstall={install}
                  onVerify={verify}
                  onUseAsAgent={() => createAgentOnHost(s.tool.runCommand)}
                  t={t}
                />
              ))}
            </div>
            <Section title={t('toolkit.runtimes')} />
            <div className="am-library">
              {report.runtimes.map((s) => (
                <ToolRow
                  key={s.tool.id}
                  status={s}
                  unusable={s.tool.id === 'tmux' && !!report.tmux && !report.tmux.available}
                  busy={busyTool === s.tool.id}
                  onInstall={install}
                  onVerify={verify}
                  t={t}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function Section({ title }: { title: string }) {
  return <p className="am-heading">{title}</p>
}

function ToolRow({
  unusable,
  status,
  busy,
  onInstall,
  onVerify,
  onUseAsAgent,
  t,
}: {
  unusable?: boolean
  status: ToolStatus
  busy: boolean
  onInstall: (s: ToolStatus, m: InstallMethod) => void | Promise<void>
  onVerify: (s: ToolStatus) => void | Promise<void>
  onUseAsAgent?: () => void
  // Passed down rather than subscribed to again: the rows re-render with the
  // panel anyway, and one subscription per tool would be a hook for nothing.
  t: TFunc
}) {
  const [showMethods, setShowMethods] = useState(false)
  const methods = status.available ?? []
  const primary = methods[0]

  return (
    <div className="am-surface">
      <div className="flex items-start gap-2">
        <BrandIcon brand={status.tool.id} size={22} fallback={Terminal} />
        <div className="min-w-0 flex-1">
          <div className="am-actions">
            <span className="am-heading">{status.tool.name}</span>
            {status.tool.vendor && <span className="am-note am-faint">{status.tool.vendor}</span>}
            {!unusable && status.installed && status.version && <Badge tone="ok">{status.version}</Badge>}
          </div>
          <p className="mt-0.5 am-copy leading-relaxed am-faint">{status.tool.description}</p>
          {status.installed && status.path && (
            <p className="mt-2 font-mono am-note am-faint">{status.path}</p>
          )}
          {!status.installed && status.blocked && (
            <p className="mt-0.5 am-note text-warn">{status.blocked}</p>
          )}
        </div>
        {unusable && status.installed ? <ShieldAlert size={16} className="mt-0.5 shrink-0 text-warn" /> : status.installed ? (
          <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" />
        ) : (
          <Circle size={16} className="mt-0.5 shrink-0 am-faint" />
        )}
      </div>

      <div className="am-actions mt-3">
        {!status.installed && primary && (
          <Button variant="primary" disabled={busy} onClick={() => void onInstall(status, primary)}>
            <Download size={16} />{' '}
            {busy ? t('toolkit.starting') : t('toolkit.install', { method: primary.label })}
            {primary.needsRoot && <span className="text-warn">sudo</span>}
          </Button>
        )}
        {methods.length > 1 && (
          <Button variant="subtle" onClick={() => setShowMethods((v) => !v)}>
            <ChevronDown size={16} className={showMethods ? 'rotate-180' : undefined} />
            {t('toolkit.moreMethods', { n: methods.length - 1 })}
          </Button>
        )}
        {status.installed && (
          <>
            <Button variant="subtle" onClick={() => void onVerify(status)}>
              {t('toolkit.recheck')}
            </Button>
            {onUseAsAgent && <Button onClick={onUseAsAgent}>{t('toolkit.useAsAgent')}</Button>}
          </>
        )}
        {!status.installed && !primary && (
          <Button variant="subtle" onClick={() => void onVerify(status)}>
            {t('toolkit.recheck')}
          </Button>
        )}
        {status.tool.docs && (
          <a
            href={status.tool.docs}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 am-copy am-faint hover:text-accent"
          >
            <ExternalLink size={16} /> {t('toolkit.docs')}
          </a>
        )}
      </div>

      {showMethods && (
        <div className="am-stack mt-3">
          {methods.slice(1).map((m) => (
            <div key={m.id} className="am-record space-y-2">
              <Button disabled={busy} onClick={() => void onInstall(status, m)}>
                <Download size={16} /> {m.label}
                {m.needsRoot && <span className="text-warn">sudo</span>}
              </Button>
              <code className="block whitespace-pre-wrap font-mono am-note am-faint">
                {m.script}
              </code>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
