import { Folder, FolderOpen, Layers, Link2, Network, Pencil, Play, Radio, RefreshCw, Server, Square } from 'lucide-react'
import { useState } from 'react'
import { agents, errText, servers } from '../../lib/api'
import { startMessage } from '../../lib/agentStatus'
import { isLocalKind } from '../../lib/types'
import { confirmAction } from '../../store/useConfirm'
import { eligible } from '../../lib/team'
import { allTasks, type Task } from '../../lib/overview'
import { useAppStore } from '../../store/useAppStore'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { hostTool, openHosts, openOverview, openTeam, openTools } from './navigation'

export function TaskContext({ task, phone }: { task: Task; phone?: boolean }) {
  const t = useT()
  const { project, workspace, host } = task
  const browse = () => {
    const store = useAppStore.getState()
    store.select({ kind: 'workspace', id: workspace.id })
    store.openTab({ title: workspace.name || project.name, kind: 'files', command: workspace.remotePath,
      serverId: host.id, workspaceId: workspace.id, agentId: '', tmuxSession: '' })
  }
  const detail = (kind: 'workspace' | 'project', id: string) => {
    useAppStore.getState().select({ kind, id })
    openTools('detail')
  }
  return <dl className="am-task-path">
    <dt><Folder />{t('workspace.project')}</dt>
    <dd><button onClick={() => phone ? detail('project', project.id) : openOverview({ ...allTasks, project: project.id })}>{project.name}</button></dd>
    <dt><Server />{t('overview.hosts')}</dt>
    <dd><button onClick={() => phone ? hostTool(host.id, 'detail') : openHosts(host.id)}>{host.name}</button></dd>
    <dt><Layers />{t('control.workspace')}</dt>
    <dd><button onClick={() => phone ? detail('workspace', workspace.id) : openOverview({ ...allTasks,
      project: project.id, host: host.id, workspace: workspace.id })}>{workspace.name || workspace.remotePath}</button></dd>
    <dt><FolderOpen />{t('desk.directory')}</dt>
    <dd><button title={t('tree.browseFilesInWorkspace')} onClick={browse}>{workspace.remotePath}</button></dd>
  </dl>
}

export function TaskControls({ task, onTeam }: { task: Task; onTeam?: () => void }) {
  const t = useT()
  const { agent, host, project, disconnected } = task
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const open = useDialogs(s => s.open)
  const running = agent.status === 'running'
  const selected = useAppStore(s => s.broadcastTargets.some(target => target.agentId === agent.id))
  const member = eligible(task)

  async function act(action: 'connect' | 'start' | 'interrupt' | 'refresh') {
    if (busy) return
    if (action === 'interrupt' && !await confirmAction({
      title: t('agent.stopCtrlC'),
      message: t('control.interrupt', { host: host.name, name: agent.name }),
      tone: 'warning', confirmLabel: t('agent.stopCtrlC'),
    })) return
    const store = useAppStore.getState()
    const live = store.snapshot.agents.find(a => a.id === agent.id)
    if (!live || live.workspaceId !== agent.workspaceId || live.tmuxSession !== agent.tmuxSession
      || live.command !== agent.command || live.tmuxPaneId !== agent.tmuxPaneId || !store.snapshot.workspaces.some(w => w.id === live.workspaceId && w.serverId === host.id)) {
      setError(t('desk.targetChanged'))
      return
    }
    setBusy(true)
    setError('')
    try {
      if (action === 'connect') {
        if (isLocalKind(host.kind)) {
          const probe = await servers.test(host.id)
          if (!probe.ok) throw new Error(probe.error || t('serverDetail.unavailable'))
        } else await servers.connect(host.id)
      }
      if (action === 'interrupt') {
        await agents.stop(agent.id)
        store.toast('info', t('toast.sentCtrlC', { name: agent.name }))
      }
      if (action === 'start') {
        const result = await agents.start(agent.id)
        store.toast('info', startMessage(t, result, host.name))
      }
      store.applyAgents(await agents.refresh(host.id))
    } catch (e) {
      setError(errText(e))
    } finally {
      await store.refreshConnections()
      setBusy(false)
    }
  }

  return <div className="am-task-controls">
    <div className="am-task-actions">
      {disconnected ? <button className="d-btn d-primary" disabled={busy} onClick={() => void act('connect')}>
        <Link2 size={15} />{t(isLocalKind(host.kind) ? 'serverDetail.test' : 'tree.connect')}
      </button> : running ?
        <button className="d-btn" disabled={busy} onClick={() => void act('interrupt')} title={t('agent.stopCtrlC')}>
          <Square size={13} />Ctrl+C
        </button> :
        <button className="d-btn d-primary" disabled={busy} onClick={() => void act('start')}>
          <Play size={15} />{t('agent.start')}
        </button>}
      {member && <button className="d-btn" onClick={onTeam ?? (() => openTeam(project.id, agent.id))}>
        <Network size={15} />{t('team.short')}
      </button>}
      <button className="d-icon" disabled={busy} aria-label={t('control.refresh')} title={t('control.refresh')} onClick={() => void act('refresh')}>
        <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
      </button>
      <button className="d-icon" aria-label={t('tree.editAgent')} title={t('tree.editAgent')}
        onClick={() => open({ kind: 'agent', agent })}><Pencil size={16} /></button>
    </div>
    {error && <p className="text-danger" role="alert">{error}</p>}
    {!running && !disconnected && <p>{t('control.attachHint')}</p>}
    {!member && <p>{t('control.ineligible')}</p>}
    <div className="am-task-links">
      <button onClick={() => hostTool(host.id, 'tmux')}>{t('control.diagnose')}</button>
      <button onClick={() => {
        const store = useAppStore.getState()
        if (!selected) store.toggleBroadcastTarget({ agentId: agent.id, serverId: '', session: '' })
        openTools('broadcast')
      }}><Radio size={15} />{t(selected ? 'tools.broadcast' : 'tree.addToBroadcast')}</button>
      <button onClick={() => {
        useAppStore.getState().select({ kind: 'agent', id: agent.id })
        openTools('detail')
      }}>{t('terminal.manage')}</button>
    </div>
  </div>
}
