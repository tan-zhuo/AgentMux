import { TmuxHealth } from '../TmuxHealth'
import { cliName } from '../../lib/overview'
import { LoadingButton, ToolEmpty, ToolSearch } from './PanelParts'
import clsx from 'clsx'
import { Pencil, Plus, FolderOpen, Terminal, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, tmux as tmuxApi } from '../../lib/api'
import type { Agent, Probe, TmuxServerView } from '../../lib/types'
import { useAppStore } from '../../store/useAppStore'
import { confirmAction } from '../../store/useConfirm'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { Badge, Button, iconButtonClass, inputClass } from '../ui'

/** Lists the tmux sessions living on one server, with attach / kill controls.
 *  This is the view that makes "my agent is still running over there" concrete. */
export function TmuxPanel({ serverId, probe }: { serverId: string; probe?: Probe | null }) {
  const openTab = useAppStore((s) => s.openTab)
  const openDialog = useDialogs((s) => s.open)
  const snapshot = useAppStore((s) => s.snapshot)
  const toast = useAppStore((s) => s.toast)
  const toggleTarget = useAppStore((s) => s.toggleBroadcastTarget)
  const isTarget = useAppStore((s) => s.isBroadcastTarget)
  const t = useT()
  // Subscribed so the checkboxes re-render when the selection changes.
  useAppStore((s) => s.broadcastTargets)
  const [failure, setFailure] = useState('')
  const [view, setView] = useState<TmuxServerView | null>(null)
  const [loading, setLoading] = useState(false)
  const [newName, setNewName] = useState('')
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const [command, setCommand] = useState('')
  const [state, setState] = useState('')
  const loadRequest = useRef(0)

  const load = useCallback(async () => {
    const request = ++loadRequest.current
    setLoading(true)
    try {
      const next = await tmuxApi.view(serverId)
      if (request !== loadRequest.current) return
      setFailure('')
      setView(next)
      await useAppStore.getState().refreshSnapshot()
    } catch (e) {
      if (request !== loadRequest.current) return
      setFailure(errText(e))
      setView(null)
    } finally {
      if (request === loadRequest.current) setLoading(false)
    }
  }, [serverId])

  const knownSessions = snapshot.agents
    .filter((a) =>
      snapshot.workspaces.some((w) => w.id === a.workspaceId && w.serverId === serverId),
    )
    .map((a) => a.tmuxSession)
    .sort()
    .join('\n')
  useEffect(() => {
    void load()
  }, [load, knownSessions, probe])

  // Never apply controls for the current host to a previous host's rows.
  const currentView = view?.serverId === serverId ? view : null
  const sessions = currentView?.sessions ?? []
  const panes = currentView?.panes ?? []
  const workspaceById = new Map(
    snapshot.workspaces.filter((w) => w.serverId === serverId).map((w) => [w.id, w]),
  )
  const agentBySession = new Map(
    snapshot.agents.filter((a) => workspaceById.has(a.workspaceId)).map((a) => [a.tmuxSession, a]),
  )
  const commands = Array.from(
    new Set(Array.from(agentBySession.values(), (a) => cliName(a.command)).filter(Boolean)),
  ).sort()
  const groups = new Map<string, typeof sessions>()
  const matchesState = (agent?: Agent) => {
    if (!state) return true
    if (!agent) return state === 'unknown'
    if (state === 'attention') return !!agent.attention
    if (state === 'done') return agent.attention === 'done'
    if (state === 'input') return agent.activity === 'input' || agent.attention === 'input'
    if (state === 'working') return agent.activity === 'working'
    if (state === 'idle') return agent.status === 'idle' || agent.activity === 'quiet'
    return agent.status === state
  }
  for (const session of sessions) {
    const agent = agentBySession.get(session.name)
    const directory =
      (agent && workspaceById.get(agent.workspaceId)?.remotePath) ||
      panes.find((p) => p.sessionName === session.name)?.path ||
      t('tmux.unknownDirectory')
    if (command && cliName(agent?.command ?? '') !== command) continue
    if (!matchesState(agent)) continue
    if (
      query &&
      ![directory, session.name, agent?.name, agent?.command]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase())
    )
      continue
    groups.set(directory, [...(groups.get(directory) ?? []), session])
  }

  return (
    <div className="am-stack">
      <div className="am-toolbar">
        <h3 className="am-heading">
          {t('tmux.sessions')} <Badge>{sessions.length}</Badge>
        </h3>
        <div className="am-actions">
          <Button disabled={!currentView?.info.available || !!currentView.error} variant={creating ? 'subtle' : 'primary'} onClick={() => setCreating((v) => !v)}>
            <Plus size={16} /> {t('tmux.newSession')}
          </Button>
          <LoadingButton loading={loading} load={load} />
        </div>
      </div>

      {currentView && <TmuxHealth info={currentView.info} serverId={serverId} />}
      {failure && <p role="alert" className="am-copy text-danger">{failure}</p>}
      {creating && currentView?.info.available && !currentView.error && (
        <div className="am-surface flex gap-2">
          <input
            autoFocus
            disabled={saving}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t('tmux.namePlaceholder')}
            className={inputClass}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter') void create()
              if (e.key === 'Escape') setCreating(false)
            }}
          />
          <Button
            variant="primary"
            disabled={saving || !newName.trim()}
            onClick={() => void create()}
          >
            {t('tmux.create')}
          </Button>
        </div>
      )}

      {currentView?.info.available && currentView.error && (
        <p className="border-b hairline px-3 py-2 am-copy text-danger">{currentView.error}</p>
      )}

      <div className="am-toolbar">
        <ToolSearch value={query} change={setQuery} placeholder={t('tmux.search')} />
        <div className="flex min-w-0 flex-[1_1_270px] gap-2">
          <select
            aria-label={t('tmux.filterCLI')}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            className={clsx(inputClass, 'min-w-0 flex-1')}
          >
            <option value="">{t('tmux.allCLI')}</option>
            {commands.map((cmd) => (
              <option key={cmd} value={cmd}>
                {cmd}
              </option>
            ))}
          </select>
          <select
            aria-label={t('tmux.filterState')}
            value={state}
            onChange={(e) => setState(e.target.value)}
            className={clsx(inputClass, 'min-w-0 flex-1')}
          >
            <option value="">{t('tmux.allStates')}</option>
            <option value="attention">{t('tmux.needsAttention')}</option>
            <option value="working">{t('agent.status.running')}</option>
            <option value="input">{t('agent.attention.input')}</option>
            <option value="done">{t('agent.attention.done')}</option>
            <option value="idle">{t('agent.status.idle')}</option>
            <option value="error">{t('agent.status.error')}</option>
            <option value="unknown">{t('agent.status.unknown')}</option>
          </select>
        </div>
      </div>
      <div className="am-stack">
        {sessions.length === 0 && !loading && currentView?.info.available && !currentView.error && (
          <ToolEmpty icon={Terminal} title={t('tmux.none')} hint={t('tmux.none.hint')} />
        )}
        {!!sessions.length && !groups.size && (
          <ToolEmpty icon={Terminal} title={t('tmux.noMatches')} />
        )}
        {Array.from(groups)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([directory, group]) => (
            <section className="am-stack" key={directory}>
              <h3 className="am-heading">
                <FolderOpen size={18} />
                <span className="min-w-0 flex-1 font-mono am-copy" title={directory}>
                  {directory}
                </span>
                <Badge>{group.length}</Badge>
              </h3>
              <div className="am-library">
                {group.map((s) => {
                  const agent = agentBySession.get(s.name)
                  const target = { agentId: agent?.id ?? '', serverId, session: s.name }
                  const sessionPanes = panes.filter((p) => p.sessionName === s.name)
                  return (
                    <div key={s.name} className="am-surface">
                      <label
                        className="am-option font-semibold"
                        title={t('tree.includeInBroadcast')}
                      >
                        <input
                          type="checkbox"
                          checked={isTarget(target)}
                          onChange={() => toggleTarget(target)}
                          aria-label={`${t('tree.includeInBroadcast')} · ${agent?.name || s.name}`}
                        />
                        <span className="min-w-0 flex-1">{agent?.name || s.name}</span>
                      </label>
                      {agent && (
                        <p className="am-note am-faint font-mono">
                          {[cliName(agent.command), s.name].filter(Boolean).join(' · ')}
                        </p>
                      )}
                      <div className="am-actions my-2">
                        {agent?.attention && (
                          <Badge tone={agent.attention === 'input' ? 'warn' : 'ok'}>
                            {t(
                              agent.attention === 'input'
                                ? 'agent.attention.input'
                                : 'agent.attention.done',
                            )}
                          </Badge>
                        )}
                        {agent && !agent.attention && (
                          <Badge>
                            {t(
                              agent.activity === 'input'
                                ? 'agent.activity.input'
                                : agent.activity === 'quiet'
                                  ? 'agent.activity.quiet'
                                  : `agent.status.${agent.status}`,
                            )}
                          </Badge>
                        )}
                        {s.attached && <Badge tone="ok">{t('tmux.attached')}</Badge>}
                        <Badge>{t('tmux.windowCount', { n: s.windows })}</Badge>
                      </div>
                      {agent?.progressText && (
                        <p
                          className="mt-1 truncate am-note text-ink-400"
                          title={agent.progressText}
                        >
                          {agent.progressText}
                        </p>
                      )}
                      {sessionPanes.length > 0 && (
                        <ul className="mt-1 space-y-0.5 pl-1">
                          {sessionPanes.map((p) => (
                            <li
                              key={p.paneId}
                              className="flex items-center gap-2 font-mono am-note am-faint"
                            >
                              <span className="am-faint">
                                {p.windowIndex}.{p.paneIndex}
                              </span>
                              <span className={p.active ? 'text-ink-300' : ''}>{p.command}</span>
                              <span className="min-w-0 flex-1 truncate">{p.path}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="am-actions mt-3 border-t hairline pt-3">
                        {agent && (
                          <button
                            title={t('tmux.editAgent')}
                            onClick={() => openDialog({ kind: 'agent', agent })}
                            className={clsx(iconButtonClass, 'text-ink-400 hover:text-ink-100')}
                          >
                            <Pencil size={16} />
                          </button>
                        )}
                        <Button
                          title={t('tmux.attachNewTab')}
                          onClick={() =>
                            openTab({
                              title: agent?.name || s.name.split('/').pop() || s.name,
                              kind: agent ? 'agent' : 'tmux',
                              serverId,
                              workspaceId: agent?.workspaceId ?? '',
                              agentId: agent?.id ?? '',
                              tmuxSession: s.name,
                            })
                          }
                        >
                          <Terminal size={16} /> {t('agent.attach')}
                        </Button>
                        <button
                          title={t('tmux.kill.title')}
                          onClick={async () => {
                            const ok = await confirmAction({
                              title: t('confirm.killSession.title', { session: s.name }),
                              message: t('tmux.kill.message'),
                              points: [
                                s.windows === 1
                                  ? t('tmux.kill.window')
                                  : t('tmux.kill.windows', { n: s.windows }),
                                t('tmux.kill.processes'),
                              ],
                              confirmLabel: t('agent.killSession'),
                            })
                            if (!ok) return
                            try {
                              await tmuxApi.killSession(serverId, s.name)
                              await load()
                            } catch (e) {
                              toast('error', errText(e))
                            }
                          }}
                          className={clsx(
                            iconButtonClass,
                            'text-ink-400 hover:bg-ink-750 hover:text-danger',
                          )}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
      </div>
    </div>
  )

  async function create() {
    const name = newName.trim()
    if (!name || saving) return
    setSaving(true)
    try {
      await tmuxApi.createSession(serverId, name, '')
      setNewName('')
      setCreating(false)
      await load()
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setSaving(false)
    }
  }
}
