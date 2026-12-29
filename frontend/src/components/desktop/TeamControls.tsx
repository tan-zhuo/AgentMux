import { CircleAlert, Power, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errText, llm } from '../../lib/api'
import type { LLMStatus, OrchConfig } from '../../lib/types'
import type { TeamRequest, TeamRun } from '../../lib/team'
import { BrandIcon } from '../BrandIcon'
import { useT } from '../../store/useI18n'

export function TeamPower({ config, busy, toggle }: {
  config?: OrchConfig; busy: boolean; toggle: () => void
}) {
  const t = useT()
  const label = t(config == null ? 'common.loading' : config.enabled ? 'orch.turnedOn' : 'orch.turnedOff')
  const action = t(config?.enabled ? 'flow.disable' : 'team.enable')
  return <button className="tm-power" aria-label={label} aria-pressed={config?.enabled} title={action} data-enabled={config?.enabled}
    disabled={busy || !config} onClick={toggle}>
    <Power size={16} />{label}
  </button>
}

export function PlannerNote({ request, update, active }: {
  request: TeamRequest; update: (req: TeamRequest) => void; active: boolean
}) {
  const t = useT()
  const { planner } = request
  const [status, setStatus] = useState<LLMStatus>()
  const [error, setError] = useState('')
  const [probe, setProbe] = useState(0)
  useEffect(() => {
    if (planner !== 'ollama' || !active) return
    let disposed = false
    setError('')
    setStatus(undefined)
    void llm.status().then(
      s => { if (!disposed) setStatus(s) },
      e => { if (!disposed) setError(errText(e)) },
    )
    return () => { disposed = true }
  }, [planner, probe, active])
  if (planner !== 'ollama') return <p className="tm-note">{t(planner === 'manual' ? 'flow.manual' : 'team.planHint')}</p>
  const unavailable = !!error || (status && (!status.reachable || !status.chatModelReady))
  return <div className="tm-note">
    <p><BrandIcon brand="ollama" size={15} className="mr-1.5 align-middle"/>{t('flow.ollama')}</p>
    {unavailable ? <div className="tm-ollama" role="status">
      <p><CircleAlert size={16} />{error || (status?.reachable ? t('flow.noChat', { model: status.chatModel }) : t('flow.offline'))}</p>
      <button type="button" onClick={() => update({ ...request, planner: 'manual' })}>{t('team.manual')}</button>
      <button type="button" onClick={() => window.dispatchEvent(new Event('agentmux:model-settings'))}>{t('llm.title')}</button>
      <button type="button" onClick={() => setProbe(p => p + 1)}><RefreshCw size={13} />{t('common.retry')}</button>
    </div> : <p role="status">{status ? t('flow.chatReady', { model: status.chatModel }) : t('common.loading')}</p>}
  </div>
}

export function RunNotice({ run }: { run: TeamRun }) {
  const t = useT()
  return <div className="tm-run-note">
    <p>{t(run.git ? 'flow.git' : 'flow.direct')}</p>
    {run.git && <details><summary>{t('flow.patchLimits')}</summary><p>{t('team.transfer')} {t('flow.limits')}</p></details>}
    {run.status === 'failed' && <p className="tm-run-warn" role="status">{t('flow.failed')}</p>}
    {run.status === 'cancelled' && <p className="tm-run-warn">{t('team.cancelHint')}</p>}
    {run.status === 'accepted' && <p>{t('flow.accepted')}</p>}
    {run.status === 'draft' && <p>{t('flow.permission')}</p>}
    {run.status === 'running' && <p>{t('flow.running')}</p>}
  </div>
}
