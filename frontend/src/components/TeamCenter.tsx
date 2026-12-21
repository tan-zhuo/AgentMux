import clsx from 'clsx'
import {
  ArrowDown, ArrowRight, ArrowUp, Check, CheckCircle2, ChevronDown, CircleAlert,
  CodeXml, Copy, Download, GitBranch, History, Layers, ListChecks, LoaderCircle, Menu, Network,
  Play, Plus, RotateCcw, Server, ShieldCheck, Sparkle, Sparkles, Square,
  Terminal, Users, Waypoints, X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { errText, on, orch, teams } from '../lib/api'
import type { Task } from '../lib/overview'
import {
  assignment, canPlan, eligible, reuseTeam,
  type Assignment, type TaskStatus, type TeamInfo, type TeamMember, type TeamRequest,
  type TeamRun, type TeamStatus, type TeamTask,
} from '../lib/team'
import { useFmt, useT } from '../store/useI18n'

const workflows = [
  ['review', 'reviewMode', 'reviewHint', Network],
  ['parallel', 'parallel', 'parallelHint', Layers],
  ['pipeline', 'pipeline', 'pipelineHint', Waypoints],
] as const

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

function AgentIcon({ cli }: { cli?: string }) {
  const Icon = cli === 'codex' ? CodeXml : cli === 'gemini' ? Sparkle : Terminal
  return (
    <span className={clsx('grid size-9 shrink-0 place-items-center rounded-[10px] border border-current/15 bg-current/10',
      cli === 'claude' ? 'text-warn' : cli === 'gemini' ? 'text-ok' : 'text-accent')}>
      <Icon size={20} />
    </span>
  )
}

function blank(choices: Task[]): TeamRequest {
  const project = choices[0]?.project.id
  const same = choices.filter((a) => a.project.id === project)
  // Never silently include a different project in the initial selection.
  const members = (same.length <= 3 ? same : []).map((a) => ({ agentId: a.agent.id, role: '' }))
  while (members.length < 2) members.push({ agentId: '', role: '' })
  return { goal: '', mode: 'review', planner: members[0].agentId || 'manual', git: false, members }
}

interface SetupProps {
  choices: Task[]
  request: TeamRequest
  update: (request: TeamRequest) => void
  prepare: () => void
  busy: boolean
  enabled: boolean
  create: () => void
  createLabel: string
}

function Setup({ choices, request, update, prepare, enabled, busy, create, createLabel }: SetupProps) {
  const t = useT()
  const { members, goal, mode, git, planner } = request
  const selected = members.map((m) => choices.find((a) => a.agent.id === m.agentId))
  const duplicate = selected.some((a, i) => a && selected.slice(0, i).some((b) =>
    b?.host.id === a.host.id && a.workspace.remotePath === b.workspace.remotePath))
  function setMembers(next: TeamMember[]) {
    const valid = ['manual', 'ollama'].includes(planner) || next.some((m) => m.agentId === planner)
    update({ ...request, members: next, planner: valid ? planner : next[0].agentId || 'manual' })
  }
  function move(index: number, delta: number) {
    const next = [...members]
    next.splice(index + delta, 0, ...next.splice(index, 1))
    setMembers(next)
  }
  return (
    <div className="team-layout">
      <div className="min-w-0 space-y-4">
        <section className="team-panel">
          <label className="team-heading" htmlFor="team-goal"><ListChecks size={20} />{t('team.goal')}</label>
          <textarea className="team-input mt-3 min-h-28" id="team-goal" maxLength={4000}
            value={goal} onChange={(e) => update({ ...request, goal: e.target.value })} placeholder={t('team.placeholder')} />
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <label htmlFor="team-planner" className="flex items-center gap-2 font-medium"><Sparkles size={18} className="text-accent" />{t('team.coordinator')}</label>
            <select id="team-planner" className="team-input min-w-0 flex-1 basis-44" value={planner}
              onChange={(e) => update({ ...request, planner: e.target.value })}>
              {selected.map((a) => a && <option key={a.agent.id} value={a.agent.id}>{a.agent.name} · {a.host.name}</option>)}
              <option value="ollama">Ollama</option>
              <option value="manual">{t('team.manual')}</option>
            </select>
          </div>
          {planner !== 'manual' && <p className="team-note mt-3">{t('team.planHint')}</p>}
        </section>
        <section className="team-panel">
          <div className="flex items-center justify-between gap-1">
            <h2 className="team-heading"><Users size={20} />{t('team.members')} <span className="overview-count">{selected.filter(Boolean).length}</span></h2>
            <button className="team-link" disabled={members.length >= Math.min(choices.length, 12)}
              onClick={() => setMembers([...members, { agentId: '', role: '' }])}><Plus size={16} />{t('team.add')}</button>
          </div>
          <div className="divide-y divide-ink-100/10">
            {members.map((m, i) => {
              const a = selected[i]
              const change = (patch: Partial<TeamMember>) => setMembers(members.map((item, j) => j === i ? { ...item, ...patch } : item))
              return (
                <div className="flex items-start gap-2 py-3.5 md:gap-3" key={i}>
                  <div className="hidden pt-1 sm:block"><AgentIcon cli={a?.agent.command.trim()} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="grid gap-2 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                      <select aria-label={t('team.select') + ' ' + (i + 1)} className="team-input" value={a?.agent.id ?? ''}
                        onChange={(e) => change({ agentId: e.target.value })}>
                        <option value="">{t('team.select')}</option>
                        {choices.map(({ agent, cli, host }) =>
                          <option key={agent.id} value={agent.id} disabled={members.some((other) => other !== m && other.agentId === agent.id)}>
                            {agent.name} · {agent.name.toLowerCase().includes(agent.command.trim()) ? host.name : cli + ' · ' + host.name}
                          </option>)}
                      </select>
                      <input aria-label={t('team.role') + ' ' + (i + 1)} className="team-input" maxLength={120}
                        placeholder={t('team.roleHint')} value={m.role} onChange={(e) => change({ role: e.target.value })} />
                    </div>
                    {a && <div className="team-note mt-2 flex min-w-0 items-center gap-1.5">
                      <Server size={13} className="shrink-0" /><span className="truncate" title={a.workspace.remotePath}>{a.project.name} · {a.cli} · {a.workspace.remotePath}</span>
                    </div>}
                  </div>
                  <div className="flex flex-col items-center sm:w-16">
                    {members.length > 2 && <button className="team-icon" aria-label={t('team.remove') + ' ' + (i + 1)} onClick={() => setMembers(members.filter((_, j) => j !== i))}><X size={17} /></button>}
                    <div className="flex max-sm:flex-col">
                      {i > 0 && <button className="team-icon" aria-label={t('team.moveUp') + ' ' + (i + 1)} onClick={() => move(i, -1)}><ArrowUp size={15} /></button>}
                      {i < members.length - 1 && <button className="team-icon" aria-label={t('team.moveDown') + ' ' + (i + 1)} onClick={() => move(i, 1)}><ArrowDown size={15} /></button>}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <p className="team-note">{t('team.eligible')}</p>
          {choices.length < 2 && <button className="team-link mt-1" onClick={create}><Plus size={16} />{createLabel}</button>}
        </section>
      </div>
      <section className="team-panel min-w-0 space-y-4">
        <h2 className="team-heading"><Network size={20} />{t('team.mode')}</h2>
        <div className="space-y-2">
          {workflows.map(([key, label, hint, Icon]) => (
            <button key={key} className="team-mode" aria-pressed={mode === key} onClick={() => update({ ...request, mode: key })}>
              <Icon size={20} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex-1">
                <span className="block font-semibold">{t(`team.${label}`)}</span>
                <span className="team-note mt-1 block">{t(`team.${hint}`)}</span>
              </span>
              {mode === key && <CheckCircle2 size={17} className="shrink-0 text-accent" />}
            </button>
          ))}
        </div>
        <div className="border-t border-ink-100/10 pt-4">
          <label className="flex cursor-pointer items-center gap-2 font-semibold">
            <GitBranch size={18} className="text-accent" />{t('team.git')}
            <input className="ml-auto size-5 accent-accent" type="checkbox" checked={git} onChange={(e) => update({ ...request, git: e.target.checked })} />
          </label>
          <p className="team-note mt-2">{t(git ? 'team.gitHint' : 'team.directHint')}</p>
          {!git && duplicate && <p className="mt-2 text-sm text-warn">{t('team.parallelConflict')}</p>}
        </div>
        {selected.filter(Boolean).length < 2 && <p className="text-sm text-warn">{t('team.selectTwo')}</p>}
        <button className="team-primary w-full" disabled={busy || !enabled || !canPlan(request, choices)} onClick={prepare}>
          {busy ? <LoaderCircle className="animate-spin" size={17} /> : <Sparkles size={17} />}
          {t(busy ? 'team.planning' : planner === 'manual' ? 'team.prepare' : 'team.generate')}
          {!busy && <ArrowRight size={16} />}
        </button>
      </section>
    </div>
  )
}

type Action = (job: () => Promise<TeamRun>, planning?: boolean) => void

function Patch({ run, number }: { run: TeamRun; number: number }) {
  const t = useT()
  const [diff, setDiff] = useState('')
  const [error, setError] = useState('')
  async function load() {
    setError('')
    try {
      setDiff(await teams.patch(run, number))
    } catch (e) {
      setError(errText(e))
    }
  }
  function download() {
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
    <details className="mt-2" onToggle={(e) => { if (e.currentTarget.open && !diff) void load() }}>
      <summary className="cursor-pointer text-sm font-medium text-accent">
        {t('team.patch')} · {run.tasks[number - 1].patchBytes} B
      </summary>
      {error ? <p role="alert" className="text-danger">{error}</p> : diff ? <>
        <pre className="mt-2 max-h-80 overflow-auto rounded-control bg-ink-900/80 p-3 text-[13px] select-text">{diff}</pre>
        <button className="team-link" onClick={download}><Download size={15} />{t('files.menu.download')}</button>
      </> : t('common.loading')}
    </details>
  )
}


function Report({ task, retry, busy }: { task: TeamTask; retry?: (feedback: string) => void; busy: boolean }) {
  const t = useT()
  const fmt = useFmt()
  const [feedback, setFeedback] = useState('')
  return (
    <>
      <div className="team-note mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{t(task.readOnly ? 'team.readOnly' : 'team.write')}</span>
        <span>{task.dependsOn.length ? t('team.depends') + ' ' + task.dependsOn.map((d) => '#' + d).join(', ') : t('team.independent')}</span>
        {!!task.attempt && <span>{t('team.attempt', { n: task.attempt })}</span>}
        {!!task.startedAt && <span>{fmt.time(task.startedAt)}{task.endedAt ? ' – ' + fmt.time(task.endedAt) : ''}</span>}
      </div>
      <p className="mt-2 whitespace-pre-wrap text-ink-200">{task.instruction}</p>
      {task.feedback && <p className="mt-1 whitespace-pre-wrap text-accent">{task.feedback}</p>}
      {task.result && <div className="mt-3 rounded-control bg-ink-100/5 p-3">
        <h4 className="mb-1 text-xs font-semibold text-ink-300">{t('team.result')}</h4>
        <p className="max-h-80 overflow-auto whitespace-pre-wrap leading-relaxed select-text">{task.result}</p>
      </div>}
      {task.error && <p className="mt-2 text-danger select-text">{task.error}</p>}
      {task.worktree && <p className="team-note mt-3">{t('team.worktree')} · <code className="select-all">{task.worktree}</code></p>}
      {task.previous?.map((a, i) => (
        <details key={i} className="team-note mt-2">
          <summary className="cursor-pointer">{t('team.attempt', { n: i + 1 })}</summary>
          <p className="whitespace-pre-wrap select-text">{a.result || a.error}</p>
          <code className="select-all">{a.worktree}</code>
        </details>
      ))}
      {retry && (
        <details className="mt-3">
          <summary className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-accent">
            <RotateCcw size={14} />{t('team.retry')}
          </summary>
          <textarea className="team-input mt-2" rows={2} maxLength={4000} value={feedback} onChange={(e) => setFeedback(e.target.value)}
            aria-label={t('team.feedback')} placeholder={t('team.feedback')} />
          <p className="team-note my-2">{t('team.retryHint')} {task.worktree && t('team.fresh')}</p>
          <button className="team-primary" disabled={busy} onClick={() => retry(feedback)}>{t('team.retry')}</button>
        </details>
      )}
    </>
  )
}

function Detail({ run, act, busy, enabled, copy }: {
  run: TeamRun; act: Action; busy: boolean; enabled: boolean; copy: () => void
}) {
  const t = useT()
  const [assignments, setAssignments] = useState(() => run.tasks.map(assignment))
  const draft = run.status === 'draft'
  const done = run.tasks.filter((a) => a.status === 'done').length
  const canRetry = ['review', 'failed', 'cancelled'].includes(run.status)
  const final = run.mode === 'review' ? run.tasks.at(-1) : undefined
  const coordinator = run.tasks.find((a) => a.agentId === run.planner)
  return (
    <div className="team-layout">
      <section className="team-panel min-w-0 xl:col-span-2">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="team-heading"><ListChecks size={20} />{t('team.goal')}</h2>
          <Status status={run.status} />
          <button className="team-link ml-auto" disabled={busy} onClick={copy}><Copy size={15} />{t(draft ? 'team.edit' : 'team.copyTeam')}</button>
        </div>
        <p className="mt-2 whitespace-pre-wrap select-text">{run.goal}</p>
        <div className="team-note mt-3 flex flex-wrap gap-x-5 gap-y-1">
          <span>{t('team.coordinator')} · {coordinator?.agentName ?? (run.planner === 'manual' ? t('team.manual') : 'Ollama')}</span>
          <span>{t(run.mode === 'review' ? 'team.reviewMode' : `team.${run.mode}`)}</span>
          {run.git && <span title={run.base}>{t('team.base')} · <code>{run.base.slice(0, 10)}</code></span>}
        </div>
        {!draft && <div className="mt-3 flex items-center gap-4">
          <div className="flex flex-1 gap-1.5">{run.tasks.map((a) =>
            <div key={a.agentId} className={clsx('h-1.5 flex-1 rounded-full',
              a.status === 'done' ? 'bg-ok' : a.status === 'running' ? 'bg-accent' : a.status === 'failed' ? 'bg-danger' : 'bg-ink-100/10')} />)}
          </div>
          <span className="text-sm text-ink-200 tabular-nums">{t('team.progress', { done, total: run.tasks.length })}</span>
        </div>}
      </section>
      <div className="min-w-0 space-y-3">
        {run.tasks.map((task, i) => {
          const edit = assignments[i]
          const update = (patch: Partial<Assignment>) => setAssignments(assignments.map((a, j) => i === j ? { ...a, ...patch } : a))
          return (
            <article className="team-panel" key={task.agentId}>
              <div className="flex items-center gap-3">
                <AgentIcon cli={task.cli} />
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold"><span className="mr-2 text-accent">#{i + 1}</span>{task.agentName}</h3>
                  <p className="team-note">{[task.cli, task.role, task.hostName].filter(Boolean).join(' · ')}</p>
                </div>
                {!draft && <Status status={task.status} />}
              </div>
              <p className="team-note mt-2 select-text">{task.path}</p>
              {draft ? <>
                <textarea rows={3} maxLength={4000} className="team-input mt-3" value={edit.instruction}
                  aria-label={t('team.instruction') + ' ' + (i + 1)} placeholder={t('team.instruction')} onChange={(e) => update({ instruction: e.target.value })} />
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                  {i > 0 ? <>
                    <span className="text-ink-300">{t('team.depends')}</span>
                    {run.tasks.slice(0, i).map((dep, j) => {
                      const on = edit.dependsOn.includes(j + 1)
                      return (
                        <button key={dep.agentId} className="team-dep" title={dep.agentName} aria-pressed={on}
                          onClick={() => update({ dependsOn: on ? edit.dependsOn.filter((v) => v !== j + 1) : [...edit.dependsOn, j + 1] })}>
                          {on && <Check size={13} />}#{j + 1}
                        </button>
                      )
                    })}
                  </> : <span className="text-ink-300">{t('team.independent')}</span>}
                  <select className="overview-control ml-auto px-3" aria-label={t('team.permission') + ' ' + (i + 1)}
                    value={edit.readOnly ? 'read' : 'edit'} onChange={(e) => update({ readOnly: e.target.value === 'read' })}>
                    <option value="edit">{t('team.write')}</option>
                    <option value="read">{t('team.readOnly')}</option>
                  </select>
                </div>
              </> : <Report key={task.attempt} task={task} busy={busy || !enabled}
                retry={canRetry && task.status !== 'blocked' ? (feedback) => act(() => teams.retry(run, i + 1, feedback)) : undefined} />}
              {task.patchBytes > 0 && <Patch key={task.attempt + '-patch'} run={run} number={i + 1} />}
            </article>
          )
        })}
      </div>
      <section className="team-panel min-w-0 space-y-3 xl:sticky xl:top-4">
        <h2 className="team-heading"><ShieldCheck size={20} />{t(draft ? 'team.preview' : 'team.summary')}</h2>
        {draft && <p className="text-ink-200">{t('team.approveHint')}</p>}
        {final?.result && final.status === 'done' && (
          <div className="rounded-control border border-accent/25 bg-accent/10 p-3">
            <p className="mb-1 text-sm font-semibold text-accent">{final.agentName}</p>
            <p className="max-h-56 overflow-auto whitespace-pre-wrap leading-relaxed select-text">{final.result}</p>
          </div>
        )}
        {run.status === 'review' && <p className="text-ink-200">{t('team.reviewHintDone')}</p>}
        {run.tasks.map((a, i) =>
          <div className="flex items-center gap-2" key={a.agentId}>
            <span className="text-accent">#{i + 1}</span><span className="flex-1 truncate">{a.agentName}</span>
            {draft ? <span className="text-sm text-ink-200">{t(assignments[i].readOnly ? 'team.readOnly' : 'team.write')}</span> : <Status status={a.status} />}
          </div>)}
        {draft && <p className="team-note border-t border-ink-100/10 pt-3">{t(run.git ? 'team.gitHint' : 'team.directHint')}</p>}
        {draft && run.git && <p className="team-note">{t('team.transfer')}</p>}
        {draft && <button className="team-primary w-full" disabled={!enabled || busy || assignments.some((a) => !a.instruction.trim())}
          onClick={() => act(() => teams.start(run, assignments))}><Play size={16} />{t('team.dispatch')}</button>}
        {run.status === 'running' && <>
          <p className="team-note">{t('team.cancelHint')}</p>
          <button className="team-primary w-full bg-danger!" disabled={busy} onClick={() => act(async () => {
            await teams.cancel(run.id)
            return teams.get(run.id)
          })}><Square size={14} />{t('team.stop')}</button>
        </>}
        {run.status === 'review' && <button className="team-primary w-full" disabled={busy} onClick={() => act(() => teams.accept(run))}>
          <Check size={17} />{t('team.accept')}
        </button>}
      </section>
    </div>
  )
}


interface Props {
  tasks: Task[]
  active: boolean
  create: () => void
  createLabel: string
  menu: () => void
  top: () => void
}

export function TeamCenter({ tasks, active, menu, top, create, createLabel }: Props) {
  const t = useT()
  const fmt = useFmt()
  const choices = tasks.filter(eligible)
  const [request, setRequest] = useState(() => blank(choices))
  const [history, setHistory] = useState<TeamInfo[]>([])
  const [run, setRun] = useState<TeamRun | null>(null)
  const [enabled, setEnabled] = useState<boolean>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const initializing = useRef(true)
  const current = run?.id
  const status = run?.status

  useEffect(() => {
    if (!active) return
    let live = true
    let seq = 0
    async function refresh() {
      const ticket = ++seq
      try {
        const [list, config] = await Promise.all([teams.list(), orch.config()])
        if (!live || seq !== ticket) return
        setHistory(list)
        setEnabled(config.enabled)
        const id = current ?? (initializing.current ? list.find((r) => r.status === 'running')?.id : undefined)
        if (id) {
          const updated = await teams.get(id)
          if (!live || seq !== ticket) return
          setRun((prev) => prev && (prev.id !== id || prev.revision >= updated.revision) ? prev : updated)
        }
        initializing.current = false
      } catch (e) {
        if (live) setError(errText(e))
      }
    }
    void refresh()
    const stop = on<string>('team:changed', () => void refresh())
    const stopError = on<string>('team:error', setError)
    // Also recover missed events when a phone wakes from sleep.
    const timer = window.setInterval(refresh, status === 'running' ? 3500 : 30000)
    window.addEventListener('focus', refresh)
    return () => {
      live = false
      stop()
      stopError()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [active, current, status])

  function reset(next: TeamRequest) {
    initializing.current = false
    setRequest(next)
    setRun(null)
    setError('')
    top()
  }

  const act: Action = async (job, planning = false) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await job()
      initializing.current = false
      setRun((prev) => prev?.id === result.id && prev.revision > result.revision ? prev : result)
      top()
    } catch (e) {
      setError((planning ? t('team.plannerError') + ' ' : '') + errText(e))
      top()
    } finally {
      setBusy(false)
    }
  }

  async function enable() {
    setBusy(true)
    try {
      const cfg = await orch.config()
      setEnabled((await orch.saveConfig({ ...cfg, enabled: true })).enabled)
      setError('')
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1380px] px-3 pt-2 pb-10 text-sm [overflow-wrap:anywhere] md:px-5 md:pt-6 md:text-[15px] lg:px-8">
      <header className="mb-3 flex flex-wrap items-center gap-2 md:mb-5">
        <button className="overview-icon md:hidden" aria-label={t('overview.menu')} onClick={menu}><Menu size={22} /></button>
        <h1 className="mr-auto text-xl font-bold tracking-tight md:text-[30px]">{t('team.title')}</h1>
        <label className="overview-control relative inline-flex focus-within:ring-2 focus-within:ring-accent items-center justify-center gap-2 px-3 hover:bg-ink-700">
          <History size={17} /><span className="hidden sm:inline">{t('team.history')}</span>
          <span className="overview-count">{history.length}</span><ChevronDown size={14} className="hidden sm:block" />
          <select aria-label={t('team.history')} className="absolute inset-0 size-full opacity-0" value="" disabled={busy}
            onChange={(e) => { const id = e.target.value; if (id) act(() => teams.get(id)) }}>
            <option disabled value="">{t(history.length ? 'team.history' : 'team.empty')}</option>
            {history.map((r) => (
              <option key={r.id} value={r.id}>{t(`team.${r.status}`)} · {r.goal.slice(0, 48)} · {fmt.dateTime(r.updatedAt / 1000)}</option>
            ))}
          </select>
        </label>
        <button className="overview-create pressable" aria-label={t('team.new')} disabled={busy} onClick={() => reset(blank(choices))}>
          <Plus size={20} /><span className="hidden md:inline">{t('team.new')}</span>
        </button>
      </header>
      {error && <div role="alert" className="mb-4 flex items-center gap-2 rounded-control border border-danger/30 bg-danger/10 p-3 text-danger">
        <CircleAlert size={18} className="shrink-0" /><span className="flex-1 select-text">{error}</span>
        <button className="team-icon" aria-label={t('common.close')} onClick={() => setError('')}><X size={16} /></button>
      </div>}
      {enabled === false && <div className="mb-4 flex flex-wrap items-center gap-3 rounded-card border border-accent/25 bg-accent/10 px-4 py-3">
        <ShieldCheck size={20} className="text-accent" /><span className="flex-1 basis-48">{t('team.disabled')}</span>
        <button className="team-link" disabled={busy} onClick={enable}>{t('team.enable')}<ArrowRight size={16} /></button>
      </div>}
      {run ? <Detail key={run.id} run={run} act={act} busy={busy} enabled={!!enabled} copy={() => reset(reuseTeam(run))} />
        : <fieldset disabled={busy} className="min-w-0">
          <Setup choices={choices} request={request} update={setRequest} create={create} createLabel={createLabel}
            enabled={!!enabled} busy={busy} prepare={() => act(() => teams.plan(request), request.planner !== 'manual')} />
        </fieldset>}
    </div>
  )
}
