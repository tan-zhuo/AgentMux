import clsx from 'clsx'
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronRight, CircleAlert, Copy, Download,
  History, LoaderCircle, Play, Plus, RotateCcw, ShieldCheck, Sparkles, Square, X,
  Clock, FileDiff, FileText, GitBranch, LockKeyhole, Pencil,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { errText, on, orch, teams } from '../lib/api'
import type { OrchConfig } from '../lib/types'
import { ORCH_CONFIG_CHANGED, changeOrchestration, confirmExecution, confirmStop } from '../lib/teamControl'
import { cliName, type Task } from '../lib/overview'
import {
  assignmentsFor, attemptExchanges, canPlan, eligible, hasReview, initialTeam, reuseTeam, workflowFailure, type Attempt,
  type Assignment, type AssignmentDrafts, type TaskStatus, type TeamInfo, type TeamRequest,
  type TeamRun, type TeamStatus,
} from '../lib/team'
import { DeliveryReport } from './rooms/Delivery'
import { handoffText } from './rooms/handoffText'
import { useFmt, useI18n, useT } from '../store/useI18n'
import { Button, textareaClass } from './ui'
import { CliMark } from './desktop/CliMark'
import { TeamPower, RunNotice } from './desktop/TeamControls'
import { TeamFlow } from './desktop/TeamFlow'
import { TeamSetup } from './desktop/TeamSetup'
import { PhoneTeam } from './phone/PhoneTeam'
import './desktop/team.css'

function Status({ status }: { status: TeamStatus | TaskStatus }) {
  const t = useT()
  const Icon = status === 'running' ? LoaderCircle : status === 'failed' ? CircleAlert
    : status === 'done' || status === 'accepted' ? CheckCircle2 : null
  return (
    <span className={clsx('inline-flex shrink-0 items-center gap-1.5 rounded-full bg-current/10 px-2.5 py-1 text-xs font-medium', {
      'text-ok': status === 'done' || status === 'accepted',
      'text-accent': status === 'running' || status === 'draft',
      'text-warn': status === 'blocked' || status === 'review',
      'text-danger': status === 'failed',
      'text-ink-300': status === 'pending' || status === 'cancelled',
    })}>
      {Icon && <Icon size={14} className={clsx(status === 'running' && 'animate-spin')} />}
      {t(`team.${status}`)}
    </span>
  )
}

type Action = (job: () => Promise<TeamRun>, planner?: string) => void

function Patch({ run, number }: { run: TeamRun; number: number }) {
  const t = useT()
  const [diff, setDiff] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  async function load() {
    if (loading) return
    setLoading(true)
    setError('')
    try {
      setDiff(await teams.patch(run, number))
    } catch (e) {
      setError(errText(e))
    } finally {
      setLoading(false)
    }
  }
  function download() {
    if (!diff) return
    const url = URL.createObjectURL(new Blob([diff], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `agentmux-${run.id.slice(0, 8)}-${number}-v${run.tasks[number - 1].attempt}.patch`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <details className="tm-fold" onToggle={e => { if (e.currentTarget.open && diff == null) void load() }}>
      <summary>
        <FileDiff size={17} />{t('team.patch')}
        <small>{run.tasks[number - 1].patchBytes} B</small><ChevronRight size={17} />
      </summary>
      {error ? <div role="alert" className="tm-failure">
        <p>{error}</p>
        <Button onClick={load}><RotateCcw size={16} />{t('common.retry')}</Button>
      </div> : diff != null ? <>
        <pre className="tm-diff" tabIndex={0} aria-label={t('team.patch')}>{diff}</pre>
        <Button disabled={!diff} onClick={download}><Download size={16} />{t('files.menu.download')}</Button>
      </> : <p className="team-note">{t('common.loading')}</p>}
    </details>
  )
}

function HandoffReport({ run, attempt }: { run: TeamRun; attempt: Attempt }) {
  const t = useT()
  const repair = attempt.repair
  const tx = handoffText(useI18n(s => s.lang))
  const member = (n: number) => '#' + n + ' ' + run.tasks[n - 1]?.agentName
  return <>
    {attempt.dialogue?.map(turn => <div className="tm-questions" key={turn.atMs}>
      <h4>{member(turn.from)} → {member(turn.to)} · {tx(turn.kind)} · {tx('round', turn.round)}</h4>
      <p>{turn.text}</p>
    </div>)}
    {attemptExchanges(attempt).map((turn, i) => <div className="tm-questions" key={i}>
      <h4>{t('room.wQuestion', { name: run.tasks[turn.step - 1].agentName })} · {t('room.wQuestionIndex', { n: i + 1 })}</h4>
      <p>{turn.question}</p><p>{turn.answer || t(attempt.status === 'running' ? 'room.wWait' : 'room.wNoReply')}</p>
    </div>)}
    {repair && <h4 className="text-warn">{t('room.wRepairTo', { n: repair.round })} #{repair.step} {run.tasks[repair.step - 1].agentName}</h4>}
  </>
}

function TaskReport({ run, index, act, busy }: { run: TeamRun; index: number; act: Action; busy: boolean }) {
  const t = useT()
  const fmt = useFmt()
  const task = run.tasks[index]
  const canRetry = !run.intake?.cancelledAtMs && ['review', 'failed', 'cancelled'].includes(run.status) && task.status !== 'blocked'
  const Permission = task.readOnly ? LockKeyhole : Pencil
  return (
    <div className="tm-report">
      <div className="tm-meta">
        <span><Permission size={14} />{t(task.readOnly ? 'team.readOnly' : 'team.write')}</span>
        <span><GitBranch size={14} />{task.dependsOn.length
          ? t('team.depends') + ' ' + task.dependsOn.map(d => '#' + d).join(', ')
          : t('team.independent')}</span>
        {!!task.attempt && <span>{t('team.attempt', { n: task.attempt })}</span>}
        {!!task.startedAt && <span><Clock size={14} />{fmt.time(task.startedAt)}{task.endedAt ? ' – ' + fmt.time(task.endedAt) : ''}</span>}
      </div>
      <div className="tm-brief">
        {run.workflow && <h4>#{index + 1} {run.workflow.steps[index].name} · {run.workflow.name}</h4>}
        <h4>{t('team.instruction')}</h4>
        <p>{task.instruction}</p>
        <HandoffReport run={run} attempt={task}/>
        {task.feedback && <><h4>{t('team.feedback')}</h4><p>{task.feedback}</p></>}
      </div>
      {task.result && <section className="tm-output">
        <h4><FileText size={17} />{t('team.result')}</h4>
        <p>{task.result}</p>
      </section>}
      {task.error && <p role="alert" className="tm-failure">{workflowFailure(task.error, t)}</p>}
      {task.status === 'blocked' && <p className="tm-failure">{t('flow.blocked', {
        tasks: task.dependsOn.filter(n => run.tasks[n - 1]?.status !== 'done').map(n => '#' + n).join(', '),
      })}</p>}
      {task.worktree && <div className="tm-worktree">
        <GitBranch size={15} />{t('team.worktree')}<code>{task.worktree}</code>
      </div>}
      {task.patchBytes > 0 && <Patch key={'patch-' + task.attempt} run={run} number={index + 1} />}
      {task.previous?.map((a, i) => (
        <details key={i} className="tm-fold">
          <summary><History size={17} />{t('team.attempt', { n: a.attempt || i + 1 })}
            {a.repair && <small>{t('room.wReturned')}</small>}<ChevronRight size={17} /></summary>
          <HandoffReport run={run} attempt={a}/>
          {a.result && <p>{a.result}</p>}
          {a.error && !a.repair && <p className="tm-failure">{workflowFailure(a.error, t)}</p>}
          {a.worktree && <code>{a.worktree}</code>}
        </details>
      ))}
      {canRetry && <Retry key={task.attempt} isolated={run.git} busy={busy}
        submit={feedback => void confirmExecution(run, run.tasks, act, { number: index + 1, feedback })} />}
    </div>
  )
}

function Retry({ busy, submit, isolated }: { busy: boolean; isolated: boolean; submit: (feedback: string) => void }) {
  const t = useT()
  const [feedback, setFeedback] = useState('')
  return (
    <details className="tm-fold">
      <summary><RotateCcw size={17} />{t('team.retry')}<ChevronRight size={17} /></summary>
      <textarea className={textareaClass} rows={3} maxLength={4000} value={feedback} onChange={e => setFeedback(e.target.value)}
        aria-label={t('team.feedback')} placeholder={t('team.feedback')} />
      <p className="team-note">{t('team.retryHint')} {isolated && t('team.fresh')}</p>
      <Button variant="primary" disabled={busy} onClick={() => submit(feedback)}>
        <RotateCcw size={16} />{t('team.retry')}
      </Button>
    </details>
  )
}

function Steps({ current, edit }: { current: number; edit?: () => void }) {
  const t = useT()
  const steps = [t('team.desktopSetup'), t('team.preview'), t('team.desktopProgress'), t('flow.review')]
  return (
    <ol className="dt-steps">
      {steps.map((label, i) => <li key={label} aria-current={i === current ? 'step' : undefined}>
        {i > 0 && <ChevronRight size={16} />}
        <button disabled={i !== 0 || !edit} onClick={edit}>
          <b>{i < current ? <Check size={14} /> : i + 1}</b>{label}
        </button>
      </li>)}
    </ol>
  )
}

function Actions({ hint, children }: { hint: string; children: ReactNode }) {
  return (
    <footer className="dt-actions">
      <span><ShieldCheck size={16} />{hint}</span>
      {children}
    </footer>
  )
}

function Detail({ run, act, busy, enabled, copy, enable, scroll, assignments, setAssignments }: {
  run: TeamRun; act: Action; busy: boolean; enabled: boolean; copy: () => void; enable: () => void
  scroll: Ref<HTMLDivElement>
  assignments: Assignment[]; setAssignments: (next: Assignment[]) => void
}) {
  const t = useT()
  const rows = useRef<(HTMLElement | null)[]>([])
  const draft = run.status === 'draft'
  const incomplete = draft && assignments.some((a) => !a.instruction.trim())
  const done = run.tasks.filter((a) => a.status === 'done').length
  const final = hasReview(run.mode, run.tasks) ? run.tasks.at(-1) : undefined
  const coordinator = run.tasks.find((a) => a.agentId === run.planner)
  const replied = run.chat && run.status === 'accepted'
  const hint = replied ? t('room.replied') : draft ? t(!enabled ? 'team.disabled' : incomplete ? 'team.desktopInstructions' : 'team.desktopCheck')
    : run.status === 'running' ? t('team.cancelHint') : run.status === 'review' ? t('team.reviewHintDone') : t(`team.${run.status}`)
  return (
    <>
      <div ref={scroll} className="dt-scroll dt-results">
        {!run.chat && <Steps current={draft ? 1 : ['review', 'accepted'].includes(run.status) ? 3 : 2} edit={draft && !busy ? copy : undefined} />}
        <div className="dt-grid">
          <div className="dt-left">
            <div className="dt-line">
              <h2>{t('team.goal')}</h2>
              {replied ? <span className="text-ok">{t('room.replied')}</span> : <Status status={run.status} />}
            </div>
            <p className="dt-request">{run.goal}</p>
            <div className="dt-line">
              <h2>{t('team.members')}<small>{run.tasks.length}</small></h2>
              {!draft && <small>{t('team.progress', { done, total: run.tasks.length })}</small>}
            </div>
            {run.tasks.map((task, i) => {
              const edit = assignments[i]
              const update = (patch: Partial<Assignment>) => setAssignments(assignments.map((a, j) => i === j ? { ...a, ...patch } : a))
              return (
                <article className="dt-task" key={task.stage ?? task.agentId} tabIndex={-1} ref={el => { rows.current[i] = el }}>
                  <div className="flex items-center gap-3">
                    <CliMark cli={task.cli} />
                    <div className="min-w-0 flex-1">
                      <h3 className="font-semibold"><span className="mr-2 text-accent">#{i + 1}</span>{task.agentName}</h3>
                      <p className="team-note">{[cliName(task.cli), task.role, task.hostName].filter(Boolean).join(' · ')}</p>
                    </div>
                    {!draft && <Status status={task.status} />}
                  </div>
                  <p className="team-note mt-2 select-text">{task.path}</p>
                  {draft ? <fieldset disabled={busy} className="min-w-0">
                    <textarea rows={3} maxLength={4000} className="dt-input mt-3" value={edit.instruction}
                      aria-label={t('team.instruction') + ' ' + (i + 1)} placeholder={t('team.instruction')} onChange={(e) => update({ instruction: e.target.value })} />
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                      {i > 0 ? <>
                        <small>{t('team.depends')}</small>
                        {run.tasks.slice(0, i).map((dep, j) => {
                          const on = edit.dependsOn.includes(j + 1)
                          return (
                            <button key={dep.stage ?? dep.agentId} className="team-dep" title={dep.agentName} aria-pressed={on}
                              onClick={() => update({ dependsOn: on ? edit.dependsOn.filter((v) => v !== j + 1) : [...edit.dependsOn, j + 1] })}>
                              {on && <Check size={13} />}#{j + 1}
                            </button>
                          )
                        })}
                      </> : <small>{t('team.independent')}</small>}
                      <select className="dt-permission" aria-label={t('team.permission') + ' ' + (i + 1)}
                        value={edit.readOnly ? 'read' : 'edit'} onChange={(e) => update({ readOnly: e.target.value === 'read' })}>
                        <option value="edit">{t('team.write')}</option>
                        <option value="read">{t('team.readOnly')}</option>
                      </select>
                    </div>
                  </fieldset> : <TaskReport run={run} index={i} act={act} busy={busy || !enabled} />}
                </article>
              )
            })}
          </div>
          <section className="dt-card dt-summary-panel">
            <TeamFlow mode={run.mode} members={run.tasks.map((a) => ({ cli: cliName(a.cli), name: a.agentName, role: a.role }))}
              dependencies={(draft ? assignments : run.tasks).map((a) => a.dependsOn)} />
            <p>{t('team.coordinator')} · {coordinator?.agentName ?? (run.planner === 'manual' ? t('team.manual') : 'Ollama')}</p>
            {run.git && <p>{t('team.base')} · <code title={run.base} className="select-all">{run.base.slice(0, 10)}</code></p>}
            <hr />
            <h2>{t(draft ? 'team.preview' : 'team.summary')}</h2>
            {draft && <p>{t('team.approveHint')}</p>}
            {run.tasks.map((a, i) =>
              <button className="dt-progress" key={a.stage ?? a.agentId} onClick={() => {
                const row = rows.current[i]
                if (!row) return
                row.scrollIntoView({ block: 'start' })
                const target = draft ? row.querySelector('textarea') ?? row : row
                target.focus({ preventScroll: true })
              }}>
                <span className="text-accent">#{i + 1}</span><span className="flex-1 truncate">{a.agentName}</span>
                {draft ? <small>{t(assignments[i].readOnly ? 'team.readOnly' : 'team.write')}</small> : <Status status={a.status} />}
                <ChevronRight size={15} />
              </button>)}
            <RunNotice run={run} />
            {final?.result && final.status === 'done' && <div className="dt-summary">
              <strong>{final.agentName}</strong>
              <p className="whitespace-pre-wrap select-text">{final.result}</p>
            </div>}
            {!draft && !enabled && !['running', 'accepted'].includes(run.status) && <button className="d-btn mt-3" disabled={busy} onClick={enable}>
              <ShieldCheck size={15} />{t('team.enable')}
            </button>}
          </section>
        </div>
      </div>
      <Actions hint={hint}>
        <button className="d-btn" disabled={busy} onClick={copy}><Copy size={15} />{t(draft ? 'team.edit' : 'team.copyTeam')}</button>
        {draft && (!enabled ?
          <button className="d-btn d-primary" disabled={busy} onClick={enable}><ShieldCheck size={16} />{t('team.enable')}</button> :
          <button className="d-btn d-primary" disabled={busy || incomplete}
            onClick={() => void confirmExecution(run, assignments, act)}><Play size={16} />{t('team.dispatch')}</button>)}
        {run.status === 'running' && <button className="d-btn dt-stop" disabled={busy} onClick={() => void confirmStop(run, act)}><Square size={14} />{t('team.stop')}</button>}
        {run.status === 'review' && <button className="d-btn d-primary" disabled={busy} onClick={() => act(() => teams.accept(run))}>
          <Check size={17} />{t('team.accept')}
        </button>}
      </Actions>
    </>
  )
}

type Props = {
  tasks: Task[]
  linked?: TeamRun
  projectId?: string
  agentId?: string
  active: boolean
  create: () => void
  createLabel: string
} & (
  | { phone: true; onProject?: never }
  | { phone?: false; onProject: (id: string) => void }
)

interface ProjectTeam {
  request?: TeamRequest
  run?: TeamRun
  busy?: boolean
  error?: string
}

export function TeamCenter({ tasks, linked, projectId, agentId, onProject, active, create, createLabel, phone }: Props) {
  const t = useT()
  const fmt = useFmt()
  const scroll = useRef<HTMLDivElement>(null)
  const choices = tasks.filter(eligible)
  // Switching projects from the rail can also happen during planning or
  // approval. Keep async responses and unsubmitted edits with their project.
  const entry = JSON.stringify([projectId, agentId])
  const [projects, setProjects] = useState(() => new Map<string, ProjectTeam>())
  // History can show several drafts for the same project. Keep edits in
  // memory only, without writing unapproved instructions to storage.
  const [drafts, setDrafts] = useState<AssignmentDrafts>(() => new Map())
  const selection = projects.get(entry)
  const missingEntry = !!agentId && !choices.some(task => task.agent.id === agentId && (!projectId || task.project.id === projectId))
  const newRequest = () => initialTeam(choices, projectId || (phone && !agentId ? choices[0]?.project.id : undefined), agentId)
  const request = selection?.request ?? newRequest()
  const run = selection?.run ?? null
  const change = useCallback((update: (s: ProjectTeam) => ProjectTeam) => {
    setProjects((prev) => {
      const current = prev.get(entry) ?? {}
      const next = update(current)
      return next === current ? prev : new Map(prev).set(entry, next)
    })
  }, [entry])
  function setRequest(next: TeamRequest) {
    initializing.current = false
    change((s) => ({ ...s, request: next }))
  }
  const [history, setHistory] = useState<TeamInfo[]>([])
  const [config, setConfig] = useState<OrchConfig>()
  const [changing, setChanging] = useState(false)
  const [reload, setReload] = useState(0)
  const enabled = config?.enabled
  const error = selection?.error ?? ''
  const busy = !!selection?.busy || changing
  const setError = useCallback((message: string) => change((s) => ({ ...s, error: message })), [change])
  const setBusy = (value: boolean) => change((s) => ({ ...s, busy: value }))
  const initializing = useRef(true)
  const previousLink = useRef<TeamRun | undefined>(undefined)
  useLayoutEffect(() => {
    if (!linked || linked === previousLink.current) return
    previousLink.current = linked
    initializing.current = false
    change(s => ({ ...s, error: '', run: linked }))
  }, [change, linked])
  const current = run?.id
  const status = run?.status

  useLayoutEffect(() => { scroll.current?.scrollTo(0, 0) }, [current, status, error, entry])

  useEffect(() => {
    if (!active) return
    let live = true
    // One read at a time. Discarding every response older than a timer
    // tick starves a slow host forever when a read takes more than 3.5 s.
    let reading = false
    let queued = false
    async function refresh() {
      if (reading) {
        queued = true
        return
      }
      reading = true
      try {
        const config = await orch.config()
        if (!live) return
        setConfig(config)
        const list = await teams.list()
        if (!live) return
        setHistory(list)
        const id = current ?? (!phone && !agentId && !projectId && initializing.current ? list.find((r) => r.status === 'running')?.id : undefined)
        if (id) {
          const updated = await teams.get(id)
          if (!live || (!current && !initializing.current)) return
          change((s) => s.run && (s.run.id !== id || s.run.revision >= updated.revision) ? s : { ...s, run: updated })
        }
        initializing.current = false
      } catch (e) {
        if (live) setError(errText(e))
      } finally {
        reading = false
        if (live && queued) {
          queued = false
          void refresh()
        }
      }
    }
    void refresh()
    const stop = on<string>('team:changed', () => void refresh())
    const stopError = on<string>('team:error', setError)
    // Also recover missed events when a phone wakes from sleep.
    const timer = window.setInterval(refresh, status === 'running' ? 3500 : 30000)
    window.addEventListener('focus', refresh)
    window.addEventListener(ORCH_CONFIG_CHANGED, refresh)
    return () => {
      live = false
      stop()
      stopError()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener(ORCH_CONFIG_CHANGED, refresh)
    }
  }, [active, current, status, phone, projectId, agentId, change, setError, reload])

  function reset(next: TeamRequest) {
    initializing.current = false
    change(() => ({ request: next }))
  }

  const act: Action = async (job, planner) => {
    if (busy) return
    initializing.current = false
    setBusy(true)
    setError('')
    try {
      const result = await job()
      // A successful plan replaces the setup form. Reading a history item
      // must leave an unfinished setup available on return.
      change((s) => s.run?.id === result.id && s.run.revision >= result.revision ? s
        : { ...s, run: result, request: planner ? undefined : s.request })
    } catch (e) {
      setError((planner && planner !== 'manual' ? t('team.plannerError') + ' ' : '') + errText(e))
    } finally {
      setBusy(false)
    }
  }

  async function toggle(next: boolean) {
    if (busy) return
    setChanging(true)
    try {
      setConfig(await changeOrchestration(next))
      setError('')
    } catch (e) {
      setError(errText(e))
    } finally {
      setChanging(false)
      setReload(n => n + 1)
    }
  }

  const power = <TeamPower config={config} busy={busy} toggle={() => void toggle(!enabled)} />
  const enable = () => void toggle(true)
  const retryLoad = () => { setError(''); setReload(n => n + 1) }

  // Remote actions can finish after the user has selected another history entry.
  const receiveDelivery = (next: TeamRun) => change(s => s.run?.id === next.id && s.run.revision < next.revision
    ? { ...s, run: next } : s)
  const assignments = run && !run.delivery ? assignmentsFor(run, drafts) : []
  const setAssignments = (next: Assignment[]) => {
    if (run?.status !== 'draft') return
    setDrafts(prev => new Map(prev).set(run.id, { revision: run.revision, assignments: next }))
  }

  if (phone) return (
    <PhoneTeam key={entry} active={active} power={power} retryLoad={retryLoad}
      hasSetup={!!selection?.request} fromAgent={!!agentId} missingEntry={missingEntry} choices={choices} request={request} update={setRequest}
      history={history} run={run} receiveDelivery={receiveDelivery} assignments={assignments} setAssignments={setAssignments} act={act} enabled={enabled} enable={enable} busy={busy}
      error={error} dismiss={() => setError('')} create={create} createLabel={createLabel}
      reset={(mode) => {
        if (!mode) change(s => ({ request: s.request }))
        else if (mode === 'copy') { if (run) reset(reuseTeam(run)) }
        else reset({ ...newRequest(), mode })
      }}
      renderReport={(index) => run && <TaskReport run={run} index={index} act={act} busy={busy || !enabled} />} />
  )

  const ready = canPlan(request, choices)
  const invite = choices.length < 2
  const missing = request.members.findIndex((m) => !choices.some((a) => a.agent.id === m.agentId))
  const hint = invite ? t('team.selectTwo') : enabled === false ? t('team.disabled')
    : !request.goal.trim() ? t('team.desktopGoal') : ready ? t('team.desktopCheck')
    : missing >= 0 ? `${t('team.select')} #${missing + 1}` : t('team.selectTwo')
  return (
    <div className="dt-team">
      <header className="d-header">
        <h1>{t('team.title')}</h1>
        {!run?.delivery && power}
        <label className="d-btn dt-picker dt-history">
          <History size={16} /><span>{t('team.history')}</span>
          <select aria-label={t('team.history')} value="" disabled={busy}
            onChange={(e) => { const id = e.target.value; if (id) act(() => teams.get(id)) }}>
            <option disabled value="">{t(history.length ? 'team.history' : 'team.empty')}</option>
            {history.map((r) => (
              <option key={r.id} value={r.id}>{r.chat && t('room.talk') + ' · '}{t(`team.${r.status}`)} · {r.goal.slice(0, 48)} · {fmt.dateTime(r.updatedAt / 1000)}</option>
            ))}
          </select>
        </label>
        {run && <button className="d-btn" aria-label={t(selection?.request ? 'flow.resume' : 'team.new')}
          disabled={busy} onClick={() => change(s => ({ request: s.request }))}>
          {selection?.request ? <ArrowLeft size={16} /> : <Plus size={16} />}
          <span>{t(selection?.request ? 'flow.resume' : 'team.new')}</span>
        </button>}
      </header>
      {error && <div role="alert" className="dt-error">
        <CircleAlert size={18} /><span className="flex-1 select-text">{error}</span>
        {!config && <button className="d-btn" onClick={retryLoad}>{t('common.retry')}</button>}
        <button className="d-icon" aria-label={t('common.close')} onClick={() => setError('')}><X size={16} /></button>
      </div>}
      {run?.delivery ? <div ref={scroll} className="dt-scroll">
        <DeliveryReport key={run.id} run={run} receive={receiveDelivery}/>
      </div> : run ? <Detail key={run.id} run={run} act={act} busy={busy} enabled={!!enabled} enable={enable}
        assignments={assignments} setAssignments={setAssignments}
        copy={() => reset(reuseTeam(run))} scroll={scroll} /> : <>
        <div ref={scroll} className="dt-scroll" key={entry}>
          <Steps current={0} />
          <TeamSetup active={active} missingEntry={missingEntry} choices={choices} request={request} update={setRequest} create={create} createLabel={createLabel}
            projectId={projectId} onProject={(id) => { setError(''); onProject(id) }} busy={busy} />
        </div>
        <Actions hint={hint}>
          {invite ? <button className="d-btn d-primary" onClick={create} disabled={busy}><Plus size={17} />{createLabel}</button>
            : enabled === false ? <button className="d-btn d-primary" disabled={busy} onClick={enable}>
              <ShieldCheck size={17} />{t('team.enable')}<ArrowRight size={16} />
            </button> : <button className="d-btn d-primary" disabled={!enabled || busy || !ready}
              onClick={() => act(() => teams.plan(request), request.planner)}>
              {busy ? <LoaderCircle className="animate-spin" size={17} /> : <Sparkles size={17} />}
              {t(busy ? 'team.planning' : request.planner === 'manual' ? 'team.prepare' : 'team.generate')}
              {!busy && <ArrowRight size={16} />}
            </button>}
        </Actions>
      </>}
    </div>
  )
}
