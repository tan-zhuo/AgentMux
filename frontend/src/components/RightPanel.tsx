import {
  Bot,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Plus,
  TerminalSquare,
  Wand2,
  Workflow,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { collectTasks } from '../lib/overview'
import { anchorBelow, openContextMenu, separator } from '../store/useContextMenu'
import { SessionDetail } from './desktop/SessionDetail'
import { on, orch as orchApi, skills as skillApi } from '../lib/api'
import { agentActivityLabel } from '../lib/agentStatus'
import { useTools } from './useTools'
import { DesktopHostPanel } from './panels/DesktopHostPanel'
import { isDesktopKind } from '../lib/types'
import { useAppStore, type RightPanel as PanelKind } from '../store/useAppStore'
import { useDialogs } from '../store/useDialogs'
import { useT } from '../store/useI18n'
import './panels/tools.css'
import { AgentDetail } from './panels/AgentDetail'
import { BroadcastPanel } from './panels/BroadcastPanel'
import { MemoryPanel } from './panels/MemoryPanel'
import { MetricsPanel } from './panels/MetricsPanel'
import { OrchestratorPanel } from './panels/OrchestratorPanel'
import { ServerDetail } from './panels/ServerDetail'
import { SkillPanel } from './panels/SkillPanel'
import { TmuxPanel } from './panels/TmuxPanel'
import { ToolkitPanel } from './panels/ToolkitPanel'
import { AttentionDot, Badge, Button, Empty } from './ui'

/**
 * Resolves the server behind the current selection — directly, or via the
 * selected workspace or agent.
 *
 * It returns a plain string on purpose: the store compares selector results with
 * Object.is, so a component reading this only re-renders when the server
 * actually changes, not on every agent status poll.
 */
function useSelectedServerId(): string {
  return useAppStore((s) => {
    const sel = s.selection
    if (sel.kind === 'server') return sel.id
    if (sel.kind === 'workspace') {
      return s.snapshot.workspaces.find((w) => w.id === sel.id)?.serverId ?? ''
    }
    if (sel.kind === 'agent') {
      const agent = s.snapshot.agents.find((a) => a.id === sel.id)
      return s.snapshot.workspaces.find((w) => w.id === agent?.workspaceId)?.serverId ?? ''
    }
    return ''
  })
}

/**
 * Renders a server-scoped panel for the current selection.
 *
 * This must stay at module scope. Declared inside RightPanel it would be a new
 * function identity on every render, and React compares element types by
 * reference — so the whole subtree would unmount and remount, re-running the
 * child's data fetch and flashing its loading state several times a minute.
 */
function ForServer({ render }: { render: (serverId: string) => React.ReactNode }) {
  const t = useT()
  const serverId = useSelectedServerId()
  const servers = useAppStore((s) => s.snapshot.servers)
  if (!serverId) {
    return <Empty title={t('panel.selectServer')} hint={t('panel.selectServer.hint')} />
  }
  // These panels all ask a host questions through its shell. A desktop host has
  // none, and letting them ask anyway turns every one of them into the same
  // error about a missing shell — which reads like a fault rather than the
  // plain fact that this host was added for its screen.
  const server = servers.find((s) => s.id === serverId)
  if (server && isDesktopKind(server.kind)) {
    return <DesktopHostPanel key={server.id} server={server} />
  }
  return <div key={serverId}>{render(serverId)}</div>
}

export function RightPanel() {
  const t = useT()
  const panel = useAppStore((s) => s.rightPanel)
  const setPanel = useAppStore((s) => s.setRightPanel)
  const toggleRight = useAppStore((s) => s.toggleRight)
  const targets = useAppStore((s) => s.broadcastTargets)
  // Agents waiting on a human. A number, so the store only re-renders this
  // component when the count itself moves, not on every status poll.
  const attention = useAppStore((s) =>
    s.snapshot.agents.reduce((n, a) => n + (a.attention ? 1 : 0), 0),
  )

  // A tree selection can intentionally point at a different resource from
  // the focused terminal. Keep its controls accessible without calling it
  // the current session or changing the terminal underneath it.
  const snapshot = useAppStore(s => s.snapshot)
  const connections = useAppStore(s => s.connections)
  const selection = useAppStore(s => s.selection)
  const activeAgent = useAppStore(s => {
    const tab = s.tabs.find(tab => tab.id === s.activeTabId)
    return tab?.kind === 'agent' ? tab.agentId : ''
  })
  const tasks = useMemo(() => collectTasks(snapshot, connections), [snapshot, connections])
  const task = tasks.find(task => task.agent.id === activeAgent)
  const selected = !!task && selection.kind === 'agent' && selection.id === activeAgent
  const [manage, setManage] = useState('')
  const [drafts, setDrafts] = useState(0)
  const [pending, setPending] = useState(0)

  // Counts also appear in the panel menu. Refresh skill drafts on return
  // from review, and listen for approvals while another panel is open.
  useEffect(() => {
    let alive = true
    void skillApi
      .stats()
      .then((s) => alive && setDrafts(s?.draft ?? 0))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [panel])

  useEffect(() => {
    let alive = true
    const load = () =>
      void orchApi
        .pending()
        .then((list) => alive && setPending(list?.length ?? 0))
        .catch(() => {})
    load()
    const offApproval = on('orch:approval', load)
    const offRun = on('orch:run', load)
    return () => {
      alive = false
      offApproval()
      offRun()
    }
  }, [])

  const counts: Partial<Record<PanelKind, number>> = {
    detail: attention, broadcast: targets.length, skills: drafts, orchestrator: pending,
  }
  const panels = useTools().flatMap(group => group.entries).map(item => ({
    ...item,
    label: item.id === 'detail' && selected ? t('terminal.manage') : item.label,
    badge: counts[item.id],
  }))
  const session = panel === 'detail' && selected && manage !== activeAgent
  const current = panels.find(item => item.id === panel)
  const title = session ? t('terminal.session') : current?.label ?? t('tools.detail')

  function choosePanel(anchor: HTMLButtonElement) {
    openContextMenu(anchorBelow(anchor), [
      ...(task ? [{
        label: t('terminal.session'), icon: TerminalSquare,
        onSelect: () => {
          setManage('')
          useAppStore.getState().select({ kind: 'agent', id: task.agent.id })
          setPanel('detail')
        },
      }, separator] : []),
      ...panels.map(item => ({
        label: item.label, icon: item.icon,
        hint: item.badge ? String(item.badge) : undefined,
        onSelect: () => {
          setManage(item.id === 'detail' && selected ? activeAgent : '')
          setPanel(item.id)
        },
      })),
    ])
  }

  return (
    <div className="dterm-panel">
      <div className="dterm-panel-bar">
        <button
          type="button"
          className="dterm-panel-picker"
          aria-haspopup="menu"
          title={t('terminal.selectPanel')}
          onClick={e => choosePanel(e.currentTarget)}
        >
          <span className="truncate">{title}</span>
          <ChevronDown size={15} />
        </button>
        {pending > 0 && (
          <button className="dterm-count" title={t('panel.run')} onClick={() => setPanel('orchestrator')}>
            <Workflow size={13} />{pending}
          </button>
        )}
        {drafts > 0 && (
          <button className="dterm-count" title={t('panel.skills')} onClick={() => setPanel('skills')}>
            <Wand2 size={13} />{drafts}
          </button>
        )}
        <button
          type="button"
          className="d-icon ml-auto"
          onClick={toggleRight}
          aria-label={t('panel.collapse')}
          title={t('panel.collapse')}
        >
          <X size={16} />
        </button>
      </div>
      <div key={panel} className="min-h-0 min-w-0 flex-1 animate-rise-in">
        {session && task
          ? <SessionDetail key={task.agent.id} task={task} tasks={tasks} />
          : <PanelContent panel={panel} />}
      </div>
    </div>
  )
}

export function PanelContent({ panel }: { panel: PanelKind }) {
  return (
    <div className="am-pane" data-tool={panel}>
      {panel === 'broadcast' && <BroadcastPanel />}
      {panel === 'metrics' && <ForServer render={(id) => <MetricsPanel serverId={id} />} />}
      {panel === 'tmux' && <ForServer render={(id) => <TmuxPanel serverId={id} />} />}
      {panel === 'toolkit' && <ForServer render={(id) => <ToolkitPanel serverId={id} />} />}
      {/* Memory is not server-scoped: what is remembered spans the fleet. */}
      {panel === 'memory' && <MemoryPanel />}
      {panel === 'skills' && <SkillPanel />}
      {panel === 'orchestrator' && <OrchestratorPanel />}
      {panel === 'detail' && <DetailRouter />}
    </div>
  )
}

function DetailRouter() {
  const t = useT()
  const selection = useAppStore((s) => s.selection)
  const snapshot = useAppStore((s) => s.snapshot)
  const openTab = useAppStore((s) => s.openTab)
  const openDialog = useDialogs((s) => s.open)

  if (selection.kind === 'server') {
    const server = snapshot.servers.find((s) => s.id === selection.id)
    if (!server) return <Empty title={t('panel.serverNotFound')} />
    if (isDesktopKind(server.kind)) return <DesktopHostPanel key={server.id} server={server} />
    return <ServerDetail key={server.id} server={server} />
  }

  if (selection.kind === 'agent') {
    const agent = snapshot.agents.find((a) => a.id === selection.id)
    const workspace = snapshot.workspaces.find((w) => w.id === agent?.workspaceId)
    if (!agent || !workspace) return <Empty title={t('panel.agentNotFound')} />
    return <AgentDetail key={agent.id} agent={agent} workspace={workspace} />
  }

  if (selection.kind === 'workspace') {
    const ws = snapshot.workspaces.find((w) => w.id === selection.id)
    if (!ws) return <Empty title={t('panel.workspaceNotFound')} />
    const server = snapshot.servers.find((s) => s.id === ws.serverId)
    const wsAgents = snapshot.agents.filter((a) => a.workspaceId === ws.id)
    return (
      <div className="am-columns">
        <div className="am-surface am-summary">
          <h3 className="am-name"><FolderOpen size={19} />{ws.name}</h3>
          <p className="font-mono am-note am-faint">{ws.remotePath}</p>
          <p className="mt-1 am-note am-faint">
            {t('panel.onServer', { name: server?.name ?? t('tree.missingServer') })}
          </p>
          <div className="mt-4 am-actions">
            <Button
              variant="primary"
              onClick={() =>
                openTab({
                  title: ws.name,
                  kind: 'shell',
                  serverId: ws.serverId,
                  workspaceId: ws.id,
                  agentId: '',
                  tmuxSession: '',
                })
              }
            >
              <TerminalSquare size={16} /> {t('tree.openShell')}
            </Button>
            <Button onClick={() => openDialog({ kind: 'agent', workspaceId: ws.id })}>
              <Plus size={16} /> {t('tree.addAgent')}
            </Button>
          </div>
          {Object.keys(ws.env).length > 0 && (
            <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-0.5 font-mono am-note">
              {Object.entries(ws.env).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="am-faint">{k}</dt>
                  <dd className="truncate text-ink-300">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div className="am-surface am-resources">
          <p className="am-heading">
            {t('panel.agentsCount', { n: wsAgents.length })}
          </p>
          {wsAgents.map((a) => (
            <button
              key={a.id}
              onClick={() => useAppStore.getState().select({ kind: 'agent', id: a.id })}
              className="am-link"
            >
              <Bot size={17} className="am-faint" />
              <span className="min-w-0 flex-1 truncate text-ink-200">{a.name}</span>
              {a.attention && (
                <AttentionDot
                  kind={a.attention}
                  title={t(
                    a.attention === 'input' ? 'agent.attention.input' : 'agent.attention.done',
                  )}
                />
              )}
              <Badge
                tone={
                  a.status === 'running'
                    ? a.activity === 'input'
                      ? 'warn'
                      : a.activity === 'quiet'
                        ? 'neutral'
                        : 'ok'
                    : 'neutral'
                }
              >
                {agentActivityLabel(t, a)}
              </Badge>
              <ChevronRight size={16} />
            </button>
          ))}
          {!wsAgents.length && (
            <p className="px-3 py-2 am-note am-faint">{t('panel.noAgentsHere')}</p>
          )}
        </div>
      </div>
    )
  }

  if (selection.kind === 'project') {
    const project = snapshot.projects.find((p) => p.id === selection.id)
    if (!project) return <Empty title={t('panel.projectNotFound')} />
    const wss = snapshot.workspaces.filter((w) => w.projectId === project.id)
    return (
      <div className="am-columns">
        <div className="am-surface am-summary">
          <h3 className="am-name"><Folder size={19} />{project.name}</h3>
          {project.description && (
            <p className="mt-1 am-note leading-relaxed text-ink-400">{project.description}</p>
          )}
          <Button
            variant="primary"
            className="mt-4"
            onClick={() => openDialog({ kind: 'workspace', projectId: project.id })}
          >
            <Plus size={16} /> {t('tree.addWorkspace')}
          </Button>
        </div>
        <div className="am-surface am-resources">
          <p className="am-heading">
            {t('panel.workspacesCount', { n: wss.length })}
          </p>
          {wss.map((w) => {
            const server = snapshot.servers.find((s) => s.id === w.serverId)
            return (
              <button
                key={w.id}
                onClick={() => useAppStore.getState().select({ kind: 'workspace', id: w.id })}
                className="am-link"
              >
                <FolderOpen size={17} className="am-faint" />
                <span className="min-w-0 flex-1 truncate text-ink-200">{w.name}</span>
                <span className="am-note max-w-[40%] truncate am-faint">{server?.name ?? t('common.none')}</span>
                <ChevronRight size={16} />
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <Empty title={t('panel.nothingSelected')} hint={t('panel.nothingSelected.hint')} />
  )
}
