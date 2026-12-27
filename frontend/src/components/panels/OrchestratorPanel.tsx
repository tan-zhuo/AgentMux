import { ToolEmpty } from './PanelParts'
import clsx from 'clsx'
import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleSlash,
  Clock,
  History,
  Play,
  Square,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { errText, on, orch as orchApi } from '../../lib/api'
import { changeOrchestration, ORCH_CONFIG_CHANGED } from '../../lib/teamControl'
import type { MsgKey, TFunc } from '../../lib/i18n'
import type { Approval, OrchStatus, Run, Step } from '../../lib/types'
import { useAppStore } from '../../store/useAppStore'
import { useFmt, useT } from '../../store/useI18n'
import { Badge, Button, Switch, inputClass, textareaClass } from '../ui'

const runTone: Record<string, 'ok' | 'warn' | 'danger' | 'accent' | 'neutral'> = {
  running: 'accent',
  waiting_approval: 'warn',
  succeeded: 'ok',
  failed: 'danger',
  cancelled: 'neutral',
}

const runStatusKey: Record<string, MsgKey> = {
  running: 'orch.status.running',
  waiting_approval: 'orch.status.waiting',
  succeeded: 'orch.status.succeeded',
  failed: 'orch.status.failed',
  cancelled: 'orch.status.cancelled',
}

/** A status the backend may extend: an unknown one is shown as it arrived. */
function runStatus(t: TFunc, status: string): string {
  const key = runStatusKey[status]
  return key ? t(key) : status.replace('_', ' ')
}

/**
 * The orchestrator: give it a goal, watch what it does, allow or refuse the
 * parts that change something.
 *
 * The panel is built around the idea that a person can always see what is being
 * proposed and stop it. Every step it takes appears here as it happens, and
 * anything that touches a server appears as a card with the reason it gave.
 */
export function OrchestratorPanel() {
  const toast = useAppStore((s) => s.toast)
  const t = useT()

  const [status, setStatus] = useState<OrchStatus | null>(null)
  const [runs, setRuns] = useState<Run[]>([])
  const [goal, setGoal] = useState('')
  const [current, setCurrent] = useState<Run | null>(null)
  const [steps, setSteps] = useState<Step[]>([])
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([orchApi.status(), orchApi.runs(20)])
      setStatus(s)
      setLoadError('')
      setRuns(r ?? [])
      if (s.running && s.runId) {
        const live = (r ?? []).find((x) => x.id === s.runId) ?? null
        setCurrent(live)
        if (live) setSteps(await orchApi.steps(live.id))
      }
    } catch (e) {
      setLoadError(errText(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
    window.addEventListener(ORCH_CONFIG_CHANGED, refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener(ORCH_CONFIG_CHANGED, refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])

  // Live updates. The run is happening whether or not this panel is open, so
  // the events carry the state rather than the panel polling for it.
  useEffect(() => {
    const offRun = on<Run>('orch:run', (run) => {
      if (!run) return
      setRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)])
      setCurrent((prev) => (prev?.id === run.id || !prev ? run : prev))
      if (run.status !== 'running' && run.status !== 'waiting_approval') void refresh()
    })
    const offStep = on<Step>('orch:step', (step) => {
      if (!step) return
      setSteps((prev) => (prev.some((s) => s.id === step.id) ? prev : [...prev, step]))
    })
    const offApproval = on<Approval>('orch:approval', () => void refresh())
    const offDraft = on<unknown>('orch:draft', () => toast('ok', t('orch.draftProposed')))
    return () => {
      offRun()
      offStep()
      offApproval()
      offDraft()
    }
  }, [refresh, toast, t])

  async function start() {
    if (busy || !status?.enabled || status.running || !goal.trim()) return
    setBusy(true)
    try {
      const run = await orchApi.start(goal.trim(), '')
      setCurrent(run)
      setSteps([])
      setGoal('')
      await refresh()
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setBusy(false)
    }
  }

  const pending = status?.pending ?? []

  return (
    <div className="am-columns">
      <div className="am-stack">
        <div className="am-surface am-stack">
          <div className="am-toolbar">
            <span className="am-heading">{t('orch.title')}</span>
            <div className="flex items-center gap-1.5">
              {status?.running && (
                <Button variant="danger" onClick={() => void orchApi.stop()}>
                  <Square size={16} /> {t('orch.stop')}
                </Button>
              )}
              <Switch
                disabled={!status || saving}
                checked={!!status?.enabled}
                label={t(!status ? 'common.loading' : status.enabled ? 'orch.turnedOn' : 'orch.turnedOff')}
                title={t(status?.enabled ? 'flow.disable' : 'team.enable')}
                onChange={async (next) => {
                  if (!status || saving) return
                  setSaving(true)
                  try {
                    const cfg = await changeOrchestration(next)
                    if (cfg.enabled === next) toast('ok', cfg.enabled ? t('orch.turnedOn') : t('orch.turnedOff'))
                  } catch (e) {
                    toast('error', errText(e))
                  } finally {
                    setSaving(false)
                    void refresh()
                  }
                }}
              />
            </div>
          </div>
          {loadError && <div role="alert" className="am-record">
            <p className="text-danger">{loadError}</p>
            <Button onClick={() => void refresh()}>{t('common.retry')}</Button>
          </div>}
          <p className="am-copy leading-relaxed text-ink-300">{t('flow.scope')}</p>
          {status && (status.enabled ?
            <p className="am-note">{t('orch.patrol.title')}</p>
            : <p className="am-note">{t('flow.enableAction')}</p>)}

          <div className="am-stack">
            <textarea
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              rows={4}
              disabled={busy || !status?.enabled || status?.running}
              placeholder={t('orch.goalPlaceholder')}
              className={textareaClass}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  void start()
                }
              }}
            />
            <div className="am-toolbar">
              <Button
                variant="primary"
                disabled={busy || !goal.trim() || !status?.enabled || status?.running}
                onClick={() => void start()}
              >
                <Play size={16} /> {t('orch.run')}
              </Button>
              <PatrolControl status={status} onSaved={refresh} />
            </div>
          </div>
        </div>
        {pending.map((a) => (
          <ApprovalCard key={a.id} approval={a} onDone={refresh} />
        ))}
      </div>

      <div className="am-surface">
        <h3 className="am-heading mb-3">
          <History size={18} />
          {t('orch.history')}
        </h3>
        {current && <RunView run={current} steps={steps} />}
        {!current && runs.length === 0 && (
          <ToolEmpty icon={History} title={t('orch.empty')} hint={t('orch.empty.hint')} />
        )}
        {runs
          .filter((r) => r.id !== current?.id)
          .map((r) => (
            <PastRun key={r.id} run={r} />
          ))}
      </div>
    </div>
  )
}

function PatrolControl({ status, onSaved }: { status: OrchStatus | null; onSaved: () => void }) {
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  if (!status?.enabled) return null

  return (
    <label className="am-option am-note am-faint">
      <Clock size={16} />
      {t('orch.patrolEvery')}
      <input
        type="number"
        min={0}
        key={status.patrolMinutes}
        defaultValue={status.patrolMinutes}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.currentTarget.value = String(status.patrolMinutes)
            e.currentTarget.blur()
          }
        }}
        onBlur={async (e) => {
          const field = e.currentTarget
          if (!field.value || !field.validity.valid) {
            field.value = String(status.patrolMinutes)
            return
          }
          if (field.valueAsNumber === status.patrolMinutes) return
          try {
            const minutes = field.valueAsNumber
            const cfg = await orchApi.config()
            // Never re-enable the shared switch from a stale patrol field.
            if (!cfg.enabled || cfg.patrolMinutes !== status.patrolMinutes) {
              onSaved()
              throw new Error(t('flow.changed'))
            }
            await orchApi.saveConfig({ ...cfg, patrolMinutes: minutes })
            window.dispatchEvent(new Event(ORCH_CONFIG_CHANGED))
          } catch (err) {
            field.value = String(status.patrolMinutes)
            toast('error', errText(err))
          }
        }}
        className={`${inputClass} max-w-20`}
        title={t('orch.patrol.title')}
      />
      {t('orch.patrolMinutes')}
    </label>
  )
}

/** One request for permission, with everything needed to answer it in a glance. */
function ApprovalCard({ approval, onDone }: { approval: Approval; onDone: () => void }) {
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  async function decide(approved: boolean) {
    setBusy(true)
    try {
      await orchApi.decide(approval.id, approved, note)
      onDone()
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setBusy(false)
    }
  }

  let args: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(approval.args || '{}')
    args = parsed && typeof parsed === 'object' ? parsed : { args: approval.args }
  } catch {
    args = { args: approval.args }
  }

  return (
    <div className="am-warning am-surface">
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 font-mono am-copy text-ink-100">{approval.tool}</span>
        <Badge tone={approval.risk === 'destructive' ? 'danger' : 'warn'}>{approval.risk}</Badge>
      </div>

      <dl className="mt-3 grid gap-1 am-note">
        {Object.entries(args).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="am-faint">{k}</dt>
            <dd className="whitespace-pre-wrap font-mono text-ink-300">
              {typeof v === 'object' ? JSON.stringify(v) : String(v)}
            </dd>
          </div>
        ))}
      </dl>

      <p className="mt-1.5 am-copy leading-relaxed text-ink-200">
        {approval.rationale || t('orch.noReason')}
      </p>

      {approval.injectionFlag && (
        <p className="mt-1.5 flex items-start gap-1.5 am-note leading-relaxed text-warn">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          {t('orch.injection')}
        </p>
      )}

      <div className="am-actions mt-3">
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('orch.notePlaceholder')}
          className={inputClass}
        />
        <Button variant="primary" disabled={busy} onClick={() => void decide(true)}>
          <Check size={16} /> {t('orch.allow')}
        </Button>
        <Button disabled={busy} onClick={() => void decide(false)}>
          <X size={16} /> {t('orch.refuse')}
        </Button>
      </div>
    </div>
  )
}

function RunView({ run, steps }: { run: Run; steps: Step[] }) {
  const t = useT()
  return (
    <div className="am-record">
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 am-copy font-medium text-ink-100">{run.goal}</span>
        <Badge tone={runTone[run.status] ?? 'neutral'}>{runStatus(t, run.status)}</Badge>
        {run.trigger === 'schedule' && <Badge>{t('orch.patrol')}</Badge>}
      </div>
      <StepList steps={steps} />
      {run.summary && <p className="mt-1.5 am-copy leading-relaxed text-ink-200">{run.summary}</p>}
      {run.error && <p className="mt-1.5 am-copy text-danger">{run.error}</p>}
    </div>
  )
}

function StepList({ steps }: { steps: Step[] }) {
  const t = useT()
  if (steps.length === 0) return null
  return (
    <ol className="am-steps">
      {steps.map((s) => (
        <li key={s.id} className="flex gap-1.5 am-note leading-relaxed">
          <span className="w-4 shrink-0 text-right am-faint">{s.seq}</span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1">
              {s.tool ? (
                <span className="font-mono text-ink-200">{s.tool}</span>
              ) : (
                <span className="am-faint">{s.phase}</span>
              )}
              {s.outcome.startsWith('denied') && (
                <Badge tone="danger">{t('orch.step.refused')}</Badge>
              )}
              {s.outcome === 'rejected' && <Badge tone="warn">{t('orch.step.youSaidNo')}</Badge>}
              {s.outcome === 'failed' && <Badge tone="danger">{t('orch.step.failed')}</Badge>}
              {s.injectionFlag && (
                <span title={s.outcome}>
                  <Badge tone="warn">{t('orch.step.suspicious')}</Badge>
                </span>
              )}
              {s.skillId && <Badge tone="accent">{t('orch.step.skill')}</Badge>}
            </span>
            {s.reasoning && <span className="block text-ink-400">{s.reasoning}</span>}
            {s.result && (
              <span className="block whitespace-pre-wrap font-mono am-note am-faint">
                {s.result}
              </span>
            )}
          </span>
        </li>
      ))}
    </ol>
  )
}

function PastRun({ run }: { run: Run }) {
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  const fmt = useFmt()
  const [open, setOpen] = useState(false)
  const [steps, setSteps] = useState<Step[]>([])

  return (
    <div className="am-record">
      <button
        onClick={async () => {
          const next = !open
          setOpen(next)
          if (next && steps.length === 0) {
            try {
              setSteps(await orchApi.steps(run.id))
            } catch (e) {
              toast('error', errText(e))
            }
          }
        }}
        aria-expanded={open}
        className="am-disclose"
      >
        <ChevronRight
          size={16}
          className={clsx('shrink-0 am-faint transition-transform', open && 'rotate-90')}
        />
        <span className="min-w-0 flex-1 am-copy text-ink-200">{run.goal}</span>
        {run.status === 'cancelled' && <CircleSlash size={16} className="shrink-0 am-faint" />}
        <Badge tone={runTone[run.status] ?? 'neutral'}>{runStatus(t, run.status)}</Badge>
      </button>
      {open && (
        <div className="pl-4">
          <StepList steps={steps} />
          {run.summary && (
            <p className="mt-1.5 am-copy leading-relaxed text-ink-300">{run.summary}</p>
          )}
          {run.error && <p className="mt-1.5 am-copy text-danger">{run.error}</p>}
          <p className="mt-1 am-note am-faint">
            {fmt.dateTime(run.startedAt)} · {run.model}
            {run.trigger === 'schedule' && ` · ${t('orch.patrol')}`}
          </p>
        </div>
      )}
    </div>
  )
}
