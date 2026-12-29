import { orch, teams } from './api'
import { possibleReturns, retryNumbers, type Assignment, type TeamRun } from './team'
import { edgeText } from '../components/rooms/edgeText'
import { extraCalls, questionLimit, workflowText } from './workflow'
import { confirmAction } from '../store/useConfirm'
import { t, useI18n } from '../store/useI18n'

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
  retry?: { number: number; feedback: string }, dispatch?: { label: string; details: string; due: number }) {
  const numbers = retry ? retryNumbers(run.tasks, retry.number) : run.tasks.map((_, i) => i + 1)
  const tx = workflowText(useI18n.getState().lang)
  const et = edgeText(useI18n.getState().lang)
  const spec = run.workflow
  const used = run.tasks.reduce((sum, task) => sum + (task.previous?.filter(p => p.repair).length ?? 0), 0)
  const left = Math.max(0, (spec?.maxRepairs ?? 0) - used)
  const q = spec ? questionLimit(spec) : 0
  const scope = retry ? [...numbers, ...possibleReturns(run, numbers, left)] : numbers
  // These extra original-workspace calls can involve people outside
  // the set of tasks that are being retried, including a third reviewer.
  const handoffs = scope.flatMap(number => {
    const step = spec?.steps[number - 1]
    const rules = step?.handoffs?.map(h => {
      const reviewer = run.tasks.find(other => other.agentId === h.reviewerId)
      const sender = run.tasks[h.from - 1]
      const calls = extraCalls(h)
      return [
        '#' + h.from + ' ' + sender.agentName + ' → #' + number, et(h.mode),
        calls && et('calls', calls), calls && sender.hostName,
        reviewer && [et('approver'), reviewer.agentName, reviewer.hostName, reviewer.path, et('exposed')].join(' · '),
        h.criteria,
      ].filter(Boolean).join(' · ')
    }) ?? []
    return rules.concat(step?.returnRules?.map(r =>
      ['#' + number + ' ↩ #' + r.to, et('returns') + ' ' + r.limit, r.criteria].filter(Boolean).join(' · ')) ?? [])
  })
  const ok = await confirmAction({
    title: t(retry ? 'flow.confirmRetry' : 'flow.confirm', { n: numbers.length }),
    message: t(run.git ? 'flow.git' : 'flow.direct'),
    points: [
      ...(dispatch ? [run.goal, dispatch.details] : []),
      ...(spec ? [spec.name, spec.rules, q ? tx('questions') + ' ' + q + ' · ' + tx('cost', 2 * q) : '',
        spec.maxRepairs ? tx('returnsLeft') + ' ' + left + ' · ' + tx('repairCost') : ''].filter(Boolean) : []),
      ...(handoffs.length ? [et('cost'), ...handoffs] : []),
      ...scope.map(number => {
        const task = run.tasks[number - 1]
        const stage = run.workflow?.steps[number - 1]
        const permission = t(assignments[number - 1].readOnly ? 'team.readOnly' : 'team.write')
        return [
          !numbers.includes(number) && tx('ifReturned'),
          `#${number} ${task.agentName}`, stage?.name, stage?.gate && t('room.wGateHint'),
          !!stage?.repairTo?.length && tx('returnTo') + ' ' + stage.repairTo.map(n => '#' + n).join(' / '),
          task.role, permission, task.hostName, task.path,
          dispatch && task.cli, dispatch && task.instruction,
          task.files && Object.keys(task.files).length && t('room.fileAccess', { n: Object.keys(task.files).length }),
          task.lookup && t('room.lookupCost', { n: 1 }),
        ].filter(Boolean).join(' · ')
      }),
    ],
    reassurance: t('flow.permission'),
    confirmLabel: dispatch?.label ?? t(retry ? 'team.retry' : 'team.dispatch'),
    tone: scope.some(n => !assignments[n - 1].readOnly) ? 'warning' : 'info',
  })
  if (ok) act(() => retry ? teams.retry(run, retry.number, retry.feedback)
    : dispatch ? teams.schedule(run, dispatch.due ? 'schedule' : 'queue', dispatch.due) : teams.start(run, assignments))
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
