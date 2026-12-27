import { Plus } from 'lucide-react'
import { taskState, type Task } from '../../lib/overview'
import type { Agent } from '../../lib/types'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { CliMark } from './CliMark'
import { statusLabel } from '../../lib/agentStatus'
import { TaskContext, TaskControls } from './TaskControls'
import { openTask } from './navigation'

// The tab, session badge and project list should agree, including when
// disconnected hosts still have a cached "waiting for input" activity.
export function SessionStatus({ agent, disconnected, badge = false }: {
  agent: Agent
  disconnected: boolean
  badge?: boolean
}) {
  const t = useT()
  const state = disconnected ? 'other' : taskState(agent)
  const label = statusLabel({ state, agent, disconnected }, t)
  return (
    <span
      className={badge ? 'dterm-status dterm-badge' : 'dterm-status'}
      data-state={state}
      title={label}
      aria-label={badge ? undefined : label}
      role={badge ? undefined : 'img'}
    >
      {badge && label}
    </span>
  )
}

export function SessionDetail({ task, tasks }: { task: Task; tasks: Task[] }) {
  const t = useT()
  const openDialog = useDialogs(s => s.open)
  const { agent, cli, workspace, project, disconnected } = task
  const peers = tasks.filter(other => other.project.id === project.id && other.agent.id !== agent.id)
  return (
    <div className="dterm-detail">
      <div className="dterm-detail-scroll">
        <div className="dterm-detail-lead">
          <CliMark cli={cli} />
          <span className="min-w-0 flex-1 truncate" title={cli}>{cli || t('overview.other')}</span>
          <SessionStatus agent={agent} disconnected={disconnected} badge />
        </div>
        <h2>{agent.name}</h2>
        <TaskContext task={task} />
        <TaskControls task={task} />

        <section className="dterm-peers">
          <h3>{t('terminal.related')}</h3>
          {peers.map(peer => (
            <button
              key={peer.agent.id}
              type="button"
              title={`${peer.agent.name} · ${peer.host.name} · ${peer.workspace.remotePath}`}
              onClick={() => openTask(peer)}
              className="dterm-peer"
            >
              <CliMark cli={peer.cli} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{peer.agent.name}</span>
                <small className="block truncate">{peer.host.name}</small>
              </span>
              <SessionStatus agent={peer.agent} disconnected={peer.disconnected} />
            </button>
          ))}
          {!peers.length && (
            <button
              className="d-btn"
              type="button"
              onClick={() => openDialog({ kind: 'agent', workspaceId: workspace.id })}
            >
              <Plus size={15} />{t('tree.addAgent')}
            </button>
          )}
        </section>
      </div>
    </div>
  )
}
