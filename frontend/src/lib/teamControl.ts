import { orch, teams } from './api'
import { retryNumbers, type Assignment, type TeamRun } from './team'
import { confirmAction } from '../store/useConfirm'
import { t } from '../store/useI18n'

export const ORCH_CONFIG_CHANGED = 'agentmux:orchestration-config'

/** The automation panel and all teams share this persistent, core-wide switch. */
export async function changeOrchestration(next: boolean) {
  const current = await orch.config()
  if (current.enabled === next) return current
  const title = t(next ? 'team.enable' : 'flow.disable')
  const ok = await confirmAction({
    title,
    message: t('flow.scope'),
    points: [
      t(next ? 'flow.enableAction' : 'flow.disableAction'),
      current.patrolMinutes > 0 ? t(next ? 'flow.patrolOn' : 'flow.patrolPause', { n: current.patrolMinutes }) : t('flow.noPatrol'),
    ],
    confirmLabel: title,
    tone: next ? 'info' : 'warning',
  })
  if (!ok) return current
  // Do not silently enable a schedule that changed while confirming.
  const latest = await orch.config()
  if (latest.enabled === next) return latest
  if (latest.patrolMinutes !== current.patrolMinutes) throw new Error(t('flow.changed'))
  const saved = await orch.saveConfig({ ...latest, enabled: next })
  window.dispatchEvent(new Event(ORCH_CONFIG_CHANGED))
  return saved
}

type Act = (job: () => Promise<TeamRun>) => void

export async function confirmExecution(run: TeamRun, assignments: Assignment[], act: Act,
  retry?: { number: number; feedback: string }) {
  const numbers = retry ? retryNumbers(run.tasks, retry.number) : run.tasks.map((_, i) => i + 1)
  const ok = await confirmAction({
    title: t(retry ? 'flow.confirmRetry' : 'flow.confirm', { n: numbers.length }),
    message: t(run.git ? 'flow.git' : 'flow.direct'),
    points: numbers.map(number => {
      const task = run.tasks[number - 1]
      const permission = t(assignments[number - 1].readOnly ? 'team.readOnly' : 'team.write')
      return [`#${number} ${task.agentName}`, task.role, permission, task.hostName, task.path].filter(Boolean).join(' · ')
    }),
    reassurance: t('flow.permission'),
    confirmLabel: t(retry ? 'team.retry' : 'team.dispatch'),
    tone: numbers.some(n => !assignments[n - 1].readOnly) ? 'warning' : 'info',
  })
  if (ok) act(() => retry ? teams.retry(run, retry.number, retry.feedback) : teams.start(run, assignments))
}

export async function confirmStop(run: TeamRun, act: Act) {
  if (await confirmAction({
    title: t('team.stop'),
    message: t('team.cancelHint'),
    confirmLabel: t('team.stop'),
    tone: 'warning',
  })) act(async () => {
    await teams.cancel(run.id)
    return teams.get(run.id)
  })
}
