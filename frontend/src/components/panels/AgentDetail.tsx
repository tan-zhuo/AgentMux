import { hostTool } from '../desktop/navigation'
import { cliName, taskState } from '../../lib/overview'
import { LoadingButton } from './PanelParts'
import clsx from 'clsx'
import {
  ChevronDown,
  ChevronRight,
  Pencil,
  Play,
  RotateCw,
  Send,
  Skull,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { agents as agentApi, errText } from '../../lib/api'
import type { Agent, Workspace } from '../../lib/types'
import { startMessage, statusLabel } from '../../lib/agentStatus'
import { acknowledgeAgent, refreshServerAgents, useAppStore } from '../../store/useAppStore'
import { confirmAction } from '../../store/useConfirm'
import { useDialogs } from '../../store/useDialogs'
import { useFmt, useT } from '../../store/useI18n'
import { Badge, Button, StatusDot, inputClass } from '../ui'

interface ChatEntry {
  id: string
  who: 'you' | 'system'
  text: string
  ok?: boolean
}

export function AgentDetail({ agent, workspace }: { agent: Agent; workspace: Workspace }) {
  const t = useT()
  const fmt = useFmt()
  const openTab = useAppStore((s) => s.openTab)
  const toast = useAppStore((s) => s.toast)
  const refreshSnapshot = useAppStore((s) => s.refreshSnapshot)
  const openDialog = useDialogs((s) => s.open)

  const server = useAppStore((s) =>
    s.snapshot.servers.find((host) => host.id === workspace.serverId),
  )
  const disconnected = useAppStore(s => !s.connections[workspace.serverId]?.connected)
  const state = disconnected ? 'other' : taskState(agent)
  const [launching, setLaunching] = useState(false)
  const [launchError, setLaunchError] = useState('')
  const [sending, setSending] = useState(false)
  const [logs, setLogs] = useState('')
  const [loadingLogs, setLoadingLogs] = useState(false)
  const [message, setMessage] = useState('')
  const [execute, setExecute] = useState(true)
  const [chat, setChat] = useState<ChatEntry[]>([])
  const [showLogs, setShowLogs] = useState(false)
  const chatRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight
  }, [chat])
  const logRef = useRef<HTMLPreElement | null>(null)

  const loadLogs = useCallback(async () => {
    setLoadingLogs(true)
    try {
      setLogs(await agentApi.logs(agent.id, 200))
    } catch (e) {
      setLogs(errText(e))
    } finally {
      setLoadingLogs(false)
    }
  }, [agent.id])

  useEffect(() => {
    setLaunchError('')
    setChat([])
    setLogs('')
  }, [agent.id])

  useEffect(() => {
    if (showLogs) void loadLogs()
  }, [showLogs, loadLogs])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [logs, showLogs])

  async function launch(restart = false) {
    if (launching) return
    setLaunching(true)
    setLaunchError('')
    try {
      const result = await (restart ? agentApi.restart : agentApi.start)(agent.id)
      toast('info', startMessage(t, result, server?.name ?? workspace.name))
      await refreshServerAgents(workspace.serverId)
    } catch (e) {
      setLaunchError(errText(e))
    } finally {
      setLaunching(false)
    }
  }

  async function act(fn: () => Promise<unknown>, okText: string) {
    try {
      await fn()
      toast('ok', okText)
      await refreshServerAgents(workspace.serverId)
    } catch (e) {
      toast('error', errText(e))
    }
  }

  async function send() {
    const text = message.trim()
    if (sending || !text) return
    setSending(true)
    try {
      const r = await agentApi.send(agent.id, text, execute)
      setChat((c) => [
        ...c,
        { id: `${Date.now()}-u`, who: 'you', text },
        {
          id: `${Date.now()}-s`,
          who: 'system',
          ok: r.ok,
          text: r.ok
            ? execute
              ? t('agentDetail.delivered', { target: r.target })
              : t('agentDetail.deliveredNotSubmitted', { target: r.target })
            : t('agentDetail.sendFailed', { error: r.error }),
        },
      ])
      if (!r.ok) toast('error', r.error)
      else setMessage('')
      if (showLogs) setTimeout(() => void loadLogs(), 700)
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="am-columns">
      <div className="am-surface am-summary">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="am-name">
              <StatusDot status={disconnected ? 'unknown' : agent.status} pulse={!disconnected} />
              {agent.name}
            </h3>
            <p className="am-note am-faint">
              {[cliName(agent.command), server?.name, agent.tmuxSession]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex gap-1">
            <Button
              onClick={() => openDialog({ kind: 'agent', agent })}
              title={t('tree.editAgent')}
            >
              <Pencil size={16} />
            </Button>
            <Button
              variant="danger"
              title={t('agentDetail.deleteTitle')}
              onClick={async () => {
                const ok = await confirmAction({
                  title: t('confirm.deleteAgent.title', { name: agent.name }),
                  message: t('confirm.deleteAgent.message'),
                  reassurance: t('confirm.deleteAgent.reassuranceAttach', {
                    session: agent.tmuxSession,
                  }),
                  confirmLabel: t('tree.deleteAgent'),
                })
                if (!ok) return
                await agentApi.remove(agent.id)
                await refreshSnapshot()
              }}
            >
              <Trash2 size={16} />
            </Button>
          </div>
        </div>

        <div className="mt-3 am-actions">
          <Badge tone={state === 'waiting' ? 'warn' : state === 'working' ? 'ok' : 'neutral'}>
            {statusLabel({ agent, state, disconnected }, t)}
          </Badge>
          {!disconnected && agent.pid ? <Badge>{t('agentDetail.pid', { pid: agent.pid })}</Badge> : null}
          {agent.lastSeen ? (
            <Badge>{t('agentDetail.seen', { time: fmt.time(agent.lastSeen) })}</Badge>
          ) : null}
        </div>

        {!disconnected && agent.attention && (
          <div
            className={clsx(
              'mt-2 rounded-control border px-2.5 py-2',
              agent.attention === 'input'
                ? 'border-warn/40 bg-warn/10'
                : 'border-accent/40 bg-accent/10',
            )}
          >
            <p
              className={clsx(
                'am-copy font-semibold',
                agent.attention === 'input' ? 'text-warn' : 'text-accent',
              )}
            >
              {t(agent.attention === 'input' ? 'agent.attention.input' : 'agent.attention.done')}
            </p>
            <p className="mt-0.5 am-copy leading-relaxed text-ink-300">
              {t(
                agent.attention === 'input'
                  ? 'agent.attention.inputHint'
                  : 'agent.attention.doneHint',
              )}
            </p>
            <div className="mt-2 am-actions">
              <Button
                variant="primary"
                onClick={() =>
                  // Opening the terminal acknowledges the mark by itself.
                  openTab({
                    title: agent.name,
                    kind: 'agent',
                    serverId: workspace.serverId,
                    workspaceId: workspace.id,
                    agentId: agent.id,
                    tmuxSession: agent.tmuxSession,
                  })
                }
              >
                <Terminal size={16} /> {t('agent.attention.open')}
              </Button>
              <Button onClick={() => acknowledgeAgent(agent.id)}>
                {t('agent.attention.dismiss')}
              </Button>
            </div>
          </div>
        )}

        <p className="mt-3 am-note am-faint font-mono">{workspace.remotePath}</p>
        {agent.command && (
          <details className="am-note am-faint">
            <summary>{t('agent.command')}</summary>
            <code>{agent.command}</code>
          </details>
        )}
        {!disconnected && agent.progressText && (
          <p className="mt-2 rounded-control bg-ink-850 px-2 py-1 font-mono am-copy text-ink-300">
            {agent.progressText}
          </p>
        )}

        {launchError && <div role="alert" className="mt-2 text-danger">
          <p className="am-note">{launchError}</p>
          <Button onClick={() => hostTool(workspace.serverId, 'tmux')}>{t('control.diagnose')}</Button>
        </div>}
        <div className="mt-4 am-actions">
          <Button variant="primary" disabled={launching} onClick={() => void launch()}>
            <Play size={16} /> {t('agent.start')}
          </Button>
          <Button
            onClick={() =>
              void act(
                () => agentApi.stop(agent.id),
                t('agentDetail.ctrlCSent', { name: agent.name }),
              )
            }
          >
            <Square size={16} /> {t('agent.stop')}
          </Button>
          <Button disabled={launching} onClick={() => void launch(true)}>
            <RotateCw size={16} /> {t('agent.restart')}
          </Button>
          <Button
            onClick={() =>
              openTab({
                title: agent.name,
                kind: 'agent',
                serverId: workspace.serverId,
                workspaceId: workspace.id,
                agentId: agent.id,
                tmuxSession: agent.tmuxSession,
              })
            }
          >
            <Terminal size={16} /> {t('agent.attach')}
          </Button>
          <Button
            variant="danger"
            title={t('agentDetail.killTitle')}
            onClick={async () => {
              const ok = await confirmAction({
                title: t('confirm.killSession.title', { session: agent.tmuxSession }),
                message: t('confirm.killSession.message'),
                points: [
                  t('confirm.killSession.processTerminated'),
                  t('confirm.killSession.scrollback'),
                  t('confirm.killSession.unsaved'),
                ],
                confirmLabel: t('agent.killSession'),
                requireText: agent.name,
              })
              if (!ok) return
              await act(() => agentApi.kill(agent.id), t('toast.sessionKilled'))
            }}
          >
            <Skull size={16} /> {t('agent.kill')}
          </Button>
        </div>
      </div>

      <div className="am-stack">
        <div className="am-surface">
          <div className="am-toolbar">
            <button
              type="button"
              onClick={() => setShowLogs((v) => !v)}
              className="am-disclose"
              aria-expanded={showLogs}
              title={showLogs ? t('agentDetail.hideOutput') : t('agentDetail.showOutput')}
            >
              {showLogs ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              {t('agentDetail.paneOutput')}
            </button>
            {showLogs && <LoadingButton loading={loadingLogs} load={loadLogs} />}
          </div>
          {showLogs && (
            <pre
              ref={logRef}
              className="max-h-[36dvh] mt-2 overflow-auto rounded-control bg-ink-950 px-3 py-2 font-mono am-note leading-relaxed whitespace-pre-wrap text-ink-300"
            >
              {logs || (loadingLogs ? t('common.loading') : t('agentDetail.noOutput'))}
            </pre>
          )}
        </div>

        {chat.length > 0 && (
          <div ref={chatRef} className="max-h-56 am-surface overflow-y-auto" aria-live="polite">
            {chat.map((c) => (
              <p
                key={c.id}
                className={clsx(
                  'mb-1 am-copy leading-relaxed',
                  c.who === 'you' ? 'text-ink-200' : c.ok ? 'text-ok' : 'text-danger',
                )}
              >
                <span className="mr-1.5 am-faint">{c.who === 'you' ? '›' : '·'}</span>
                {c.text}
              </p>
            ))}
          </div>
        )}

        <div className="am-surface">
          <div className="flex gap-1.5">
            <input
              value={message}
              disabled={sending}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
              placeholder={t('agentDetail.message', { name: agent.name })}
              className={inputClass}
            />
            <Button
              variant="primary"
              title={t('agentDetail.send')}
              disabled={sending || !message.trim()}
              onClick={() => void send()}
            >
              <Send size={16} />
            </Button>
          </div>
          <label className="mt-2 am-option am-faint">
            <input
              type="checkbox"
              checked={execute}
              onChange={(e) => setExecute(e.target.checked)}
              disabled={sending}
            />
            {t('agentDetail.pressEnter')}
          </label>
        </div>
      </div>
    </div>
  )
}
