import clsx from 'clsx'
import { Pencil, Plus, RefreshCw, Terminal, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, tmux as tmuxApi } from '../../lib/api'
import type { Agent, TmuxServerView } from '../../lib/types'
import { useAppStore } from '../../store/useAppStore'
import { confirmAction } from '../../store/useConfirm'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { Badge, Button, Empty, iconButtonClass, inputClass } from '../ui'

/** Lists the tmux sessions living on one server, with attach / kill controls.
 *  This is the view that makes "my agent is still running over there" concrete. */
export function TmuxPanel({ serverId }: { serverId: string }) {
  const openTab = useAppStore((s) => s.openTab)
  const openDialog = useDialogs((s) => s.open)
  const snapshot = useAppStore((s) => s.snapshot)
  const toast = useAppStore((s) => s.toast)
  const toggleTarget = useAppStore((s) => s.toggleBroadcastTarget)
  const isTarget = useAppStore((s) => s.isBroadcastTarget)
  const t = useT()
  // Subscribed so the checkboxes re-render when the selection changes.
  useAppStore((s) => s.broadcastTargets)
  const [view, setView] = useState<TmuxServerView | null>(null)
  const [loading, setLoading] = useState(false)
  const [newName, setNewName] = useState('')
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
      setView(next)
      await useAppStore.getState().refreshSnapshot()
    } catch (e) {
      if (request !== loadRequest.current) return
      toast('error', errText(e))
      setView(null)
    } finally {
      if (request === loadRequest.current) setLoading(false)
    }
  }, [serverId, toast])

  const knownSessions = snapshot.agents
    .filter((a) => snapshot.workspaces.some((w) => w.id === a.workspaceId && w.serverId === serverId))
    .map((a) => a.tmuxSession).sort().join('\n')
  useEffect(() => {
    void load()
  }, [load, knownSessions])

  // Never apply controls for the current host to a previous host's rows.
  const currentView = view?.serverId === serverId ? view : null
  const sessions = currentView?.sessions ?? []
  const panes = currentView?.panes ?? []
  const workspaceById = new Map(snapshot.workspaces.filter((w) => w.serverId === serverId).map((w) => [w.id, w]))
  const agentBySession = new Map(snapshot.agents.filter((a) => workspaceById.has(a.workspaceId)).map((a) => [a.tmuxSession, a]))
  const commands = Array.from(new Set(Array.from(agentBySession.values(), (a) => a.command))).sort()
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
    const directory = (agent && workspaceById.get(agent.workspaceId)?.remotePath)
      || panes.find((p) => p.sessionName === session.name)?.path || t('tmux.unknownDirectory')
    if (command && agent?.command !== command) continue
    if (!matchesState(agent)) continue
    if (query && ![directory, session.name, agent?.name, agent?.command].join(' ').toLowerCase().includes(query.toLowerCase())) continue
    groups.set(directory, [...(groups.get(directory) ?? []), session])
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b hairline px-3 py-2">
        <span className="text-[11px] font-semibold text-ink-300">
          {t('tmux.sessions')} {sessions.length > 0 && `(${sessions.length})`}
        </span>
        <div className="flex gap-1">
          <Button size="sm" variant="subtle" onClick={() => setCreating((v) => !v)} title={t('tmux.newSession')}>
            <Plus size={11} />
          </Button>
          <Button size="sm" variant="subtle" onClick={load} disabled={loading} title={t('common.refresh')}>
            <RefreshCw size={11} className={loading ? 'animate-spin' : undefined} />
          </Button>
        </div>
      </div>

      {creating && (
        <div className="flex gap-1.5 border-b hairline px-3 py-2">
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t('tmux.namePlaceholder')}
            className={inputClass}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void create()
              if (e.key === 'Escape') setCreating(false)
            }}
          />
          <Button size="sm" variant="primary" onClick={() => void create()}>
            {t('tmux.create')}
          </Button>
        </div>
      )}

      {currentView?.error && (
        <p className="border-b hairline px-3 py-2 text-[11px] text-danger">{currentView.error}</p>
      )}

      <div className="space-y-2 border-b hairline px-3 py-2">
        <input aria-label={t('tmux.search')} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('tmux.search')} className={inputClass} />
        <div className="flex gap-2">
          <select aria-label={t('tmux.filterCLI')} value={command} onChange={(e) => setCommand(e.target.value)} className={clsx(inputClass, 'min-w-0 flex-1')}>
            <option value="">{t('tmux.allCLI')}</option>
            {commands.map((cmd) => <option key={cmd} value={cmd}>{cmd}</option>)}
          </select>
          <select aria-label={t('tmux.filterState')} value={state} onChange={(e) => setState(e.target.value)} className={clsx(inputClass, 'min-w-0 flex-1')}>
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
      <div className="min-h-0 flex-1 overflow-y-auto">
        {sessions.length === 0 && !loading && !currentView?.error && (
          <Empty
            title={t('tmux.none')}
            hint={t('tmux.none.hint')}
          />
        )}
        {!!sessions.length && !groups.size && <p className="px-3 py-4 text-xs text-ink-500">{t('tmux.noMatches')}</p>}
        {Array.from(groups).sort(([a], [b]) => a.localeCompare(b)).map(([directory, group]) => <section key={directory}>
          <h3 className="sticky top-0 z-10 flex gap-2 border-b hairline bg-ink-900 px-3 py-2 text-xs font-medium text-ink-300">
            <span className="min-w-0 flex-1 truncate" title={directory}>{directory}</span><span>{group.length}</span>
          </h3>
          {group.map((s) => {
          const agent = agentBySession.get(s.name)
          const target = { agentId: agent?.id ?? '', serverId, session: s.name }
          const sessionPanes = panes.filter((p) => p.sessionName === s.name)
          return (
            <div key={s.name} className="border-b hairline px-3 py-2">
              <div className="flex items-center gap-1.5">
                {/* Sessions are broadcast targets in their own right. Most work
                    starts as a session with no agent record behind it. */}
                <input
                  type="checkbox"
                  checked={isTarget(target)}
                  onChange={() => toggleTarget(target)}
                  title={t('tree.includeInBroadcast')}
                  className="h-3 w-3 shrink-0 accent-accent"
                />
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-100">
                  {agent?.name || s.name}
                </span>
                {agent?.attention && <Badge tone={agent.attention === 'input' ? 'warn' : 'ok'}>{t(agent.attention === 'input' ? 'agent.attention.input' : 'agent.attention.done')}</Badge>}
                {agent && !agent.attention && <Badge>{t(agent.activity === 'input' ? 'agent.activity.input' : agent.activity === 'quiet' ? 'agent.activity.quiet' : `agent.status.${agent.status}`)}</Badge>}
                {agent && <button title={t('tmux.editAgent')} onClick={() => openDialog({ kind: 'agent', agent })} className={clsx(iconButtonClass, 'text-ink-400 hover:text-ink-100')}><Pencil size={12} /></button>}
                {s.attached && <Badge tone="ok">{t('tmux.attached')}</Badge>}
                <Badge>{t('tmux.windowCount', { n: s.windows })}</Badge>
                <button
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
                  className={clsx(iconButtonClass, 'text-ink-400 hover:bg-ink-750 hover:text-ink-100')}
                >
                  <Terminal size={12} />
                </button>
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
                  className={clsx(iconButtonClass, 'text-ink-400 hover:bg-ink-750 hover:text-danger')}
                >
                  <Trash2 size={12} />
                </button>
              </div>
              {agent && <p className="mt-1 truncate font-mono text-[10.5px] text-ink-500" title={agent.command}>{agent.command}</p>}
              {agent?.progressText && <p className="mt-1 truncate text-[10.5px] text-ink-400" title={agent.progressText}>{agent.progressText}</p>}
              {sessionPanes.length > 0 && (
                <ul className="mt-1 space-y-0.5 pl-1">
                  {sessionPanes.map((p) => (
                    <li
                      key={p.paneId}
                      className="flex items-center gap-2 font-mono text-[10.5px] text-ink-500"
                    >
                      <span className="text-ink-600">
                        {p.windowIndex}.{p.paneIndex}
                      </span>
                      <span className={p.active ? 'text-ink-300' : ''}>{p.command}</span>
                      <span className="min-w-0 flex-1 truncate">{p.path}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
        </section>)}
      </div>
    </div>
  )

  async function create() {
    const name = newName.trim()
    if (!name) return
    try {
      await tmuxApi.createSession(serverId, name, '')
      setNewName('')
      setCreating(false)
      await load()
    } catch (e) {
      toast('error', errText(e))
    }
  }
}
