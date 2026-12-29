import clsx from 'clsx'
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, CheckCircle2, ChevronDown,
  ChevronRight, CircleAlert, Copy, GitBranch, History, Layers, ListChecks,
  LoaderCircle, Network, Play, Plus, ShieldCheck, Sparkles, Square,
  Users, Waypoints, X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { DeliveryReport } from '../rooms/Delivery'
import { useDeliveryText } from '../rooms/deliveryText'
import { isCustomOrder } from '../desktop/order'
import { BrandSelect } from '../BrandIcon'
import { CliMark } from '../desktop/CliMark'
import { PlannerNote, RunNotice } from '../desktop/TeamControls'
import { confirmExecution, confirmStop } from '../../lib/teamControl'
import { teams } from '../../lib/api'
import { cliName, type Task } from '../../lib/overview'
import {
  canPlan, hasReview, sharedWorkspace, type Assignment, type TeamInfo, type TeamMember,
  type TeamMode, type TeamRequest, type TeamRun, type TeamTask,
} from '../../lib/team'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import './phone-team.css'

const modes = [
  ['review', 'reviewMode', 'team.reviewHint', Network],
  ['parallel', 'parallel', 'flow.parallel', Layers],
  ['pipeline', 'pipeline', 'team.pipelineHint', Waypoints],
] as const

const copy = {
  zh: { intro: '让不同主机上的 Agent 分工完成同一个目标，汇总结果后由你验收。', next: '下一步', tasks: '成员任务', help: '点选成员，编写或调整任务说明。' },
  'zh-Hant': { intro: '讓不同主機上的 Agent 分工完成同一個目標，彙整結果後由你驗收。', next: '下一步', tasks: '成員任務', help: '點選成員，撰寫或調整任務說明。' },
  en: { intro: 'Give agents on different hosts a shared goal, then review their results together.', next: 'Next', tasks: 'Member tasks', help: 'Tap a member to write or edit their assignment.' },
  ja: { intro: '複数のホストのエージェントに作業を分担してもらい、結果をまとめて確認できます。', next: '次へ', tasks: 'メンバーのタスク', help: 'メンバーをタップしてタスクを入力・編集します。' },
}
const useCopy = () => useI18n((s) => copy[s.lang])

const setupSteps = {
  zh: ['协作目标', '团队成员', '执行设置'],
  'zh-Hant': ['協作目標', '團隊成員', '執行設定'],
  en: ['Goal', 'Members', 'Settings'],
  ja: ['目標', 'メンバー', '実行設定'],
}

interface Props {
  active: boolean
  power: ReactNode
  hasSetup: boolean
  fromAgent: boolean
  missingEntry: boolean
  retryLoad: () => void
  choices: Task[]
  request: TeamRequest
  update: (request: TeamRequest) => void
  reset: (mode?: TeamMode | 'copy') => void
  run: TeamRun | null
  receiveDelivery: (next: TeamRun) => void
  assignments: Assignment[]
  setAssignments: (next: Assignment[]) => void
  history: TeamInfo[]
  act: (job: () => Promise<TeamRun>, planner?: string) => void
  busy: boolean
  enabled?: boolean
  enable: () => void
  error: string
  dismiss: () => void
  create: () => void
  createLabel: string
  renderReport: (index: number) => ReactNode
}

function Page({ state, title, back, action, footer, children, page, position }: {
  state: Props; title: string; back?: () => void; action?: ReactNode
  footer?: ReactNode; children: ReactNode; page: string | number; position?: { current: number }
}) {
  const { active, busy, error, dismiss } = state
  const t = useT()
  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, error ? 0 : position?.current ?? 0)
  }, [page, error, position])
  useEffect(() => {
    if (!active || !back) return
    const handler = (event: Event) => {
      if (event.defaultPrevented) return
      event.preventDefault()
      if (!busy) back()
    }
    window.addEventListener('phone:back', handler)
    return () => window.removeEventListener('phone:back', handler)
  }, [active, busy, back])

  return (
    <div className="phone-team flex h-full min-h-0 min-w-0 flex-col">
      <header className={clsx('ptm-head', back && 'ptm-detail-head')}>
        {back && <button className="ptm-icon -ml-3" onClick={back} disabled={busy} aria-label={t('team.back')}><ArrowLeft size={22} /></button>}
        <h1 className="min-w-0 flex-1 truncate" title={title}>{title}</h1>
        {action}
      </header>
      <div ref={scroll} onScroll={event => { if (position) position.current = event.currentTarget.scrollTop }} className="ptm-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {error && <div role="alert" className="ptm-warning mb-4 flex items-center gap-2 text-danger">
          <CircleAlert size={18} /><span className="min-w-0 flex-1 select-text">{error}</span>
          {state.enabled == null && <button className="ptm-link" onClick={state.retryLoad}>{t('common.retry')}</button>}
          <button className="ptm-icon -mr-2" aria-label={t('common.close')} onClick={dismiss}><X size={18} /></button>
        </div>}
        {children}
      </div>
      {footer && <div className="ptm-footer">{footer}</div>}
    </div>
  )
}

function Enable({ state }: { state: Props }) {
  const t = useT()
  if (state.enabled !== false) return null
  return (
    <div className="ptm-panel flex flex-wrap items-center gap-x-2 px-4 pt-3 pb-1">
      <p className="ptm-note grow">{t('team.disabled')}</p>
      <button className="ptm-link" disabled={state.busy} onClick={state.enable}>
        <ShieldCheck size={18} />{t('team.enable')}<ArrowRight size={16} />
      </button>
    </div>
  )
}

function Status({ value }: { value: TeamInfo['status'] | TeamTask['status'] }) {
  const t = useT()
  return (
    <span className={clsx('ptm-status', {
      'text-ok': value === 'done' || value === 'accepted',
      'text-accent': value === 'running' || value === 'draft',
      'text-warn': value === 'review' || value === 'blocked',
      'text-danger': value === 'failed',
      'text-ink-300': value === 'pending' || value === 'cancelled',
    })}>
      {value === 'running' ? <LoaderCircle size={14} className="animate-spin" /> : <i />}
      {t(`team.${value}`)}
    </span>
  )
}

function Agent({ cli }: { cli?: string }) {
  return cli ? <CliMark cli={cliName(cli) || cli} /> : <span className="ptm-agent text-accent"><Users size={20} /></span>
}

function Modes({ selected, choose }: { selected?: TeamMode; choose: (mode: TeamMode) => void }) {
  const t = useT()
  return (
    <section className="ptm-modes">
      <h2 className="ptm-heading">{t('team.mode')}</h2>
      <div className="ptm-panel">
        {modes.map(([mode, label, hint, Icon]) =>
          <button key={mode} className="ptm-row" aria-pressed={selected && selected === mode} onClick={() => choose(mode)}>
            <Icon className="text-accent" size={21} />
            <span className="min-w-0 flex-1">
              <span className="font-semibold">{t(`team.${label}`)}</span>
              <span className="ptm-note mt-1 block">{t(hint)}</span>
            </span>
            {!selected ? <ChevronRight size={18} className="text-ink-300" /> : selected === mode ?
              <CheckCircle2 size={20} className="text-accent" /> : <span className="size-5 shrink-0 rounded-full border border-ink-300/50" />}
          </button>)}
      </div>
    </section>
  )
}

function Home({ state, start, resume }: { state: Props; start: (mode: TeamMode) => void; resume: () => void }) {
  const t = useT()
  const words = useCopy()
  const fmt = useFmt()
  const { history, enabled, busy, act } = state
  const groups = [history.filter((item) => item.status === 'running'), history.filter((item) => item.status !== 'running')]
  const create = <button className="ptm-primary" disabled={busy} onClick={() => start('review')}><Plus size={19} />{t('team.new')}</button>
  return (
    <Page state={state} page="home" title={t('team.short')} action={history.length > 0 && create}>
      <div className="ptm-home">
        {state.power}
        {state.hasSetup && <button className="ptm-row ptm-panel w-full" onClick={resume} disabled={busy}>
          <span className="min-w-0 flex-1">
            <span className="font-semibold text-accent">{t('flow.resume')}</span>
            <span className="ptm-note line-clamp-2">{state.request.goal}</span>
          </span>
          <ChevronRight size={18} className="text-ink-300" />
        </button>}
        {enabled == null && !state.error ? <p className="ptm-note">{t('common.loading')}</p> :
          history.length === 0 && <>
            <div className="ptm-intro">
              <div className="mb-4 flex items-center justify-center" aria-hidden>
                <Agent cli="codex" /><i /><Agent cli="claude" /><i /><Agent cli="gemini" />
              </div>
              <p className="mx-auto mb-5 max-w-80 leading-relaxed text-ink-200">{words.intro}</p>
              {create}
            </div>
            <Modes choose={start} />
          </>}
        {groups.map((list, i) => list.length > 0 &&
          <section key={i} className="ptm-log">
            <h2 className="ptm-heading">
              {i === 1 && <History size={17} />}{t(i ? 'team.history' : 'team.running')}
            </h2>
            <div className="ptm-panel">
              {list.map((item) => <button key={item.id} className="ptm-row" disabled={busy} onClick={() => act(() => teams.get(item.id))}>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-semibold leading-relaxed">{item.goal}</span>
                  <span className="ptm-note mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Status value={item.status} />{fmt.dateTime(item.updatedAt / 1000)}
                  </span>
                </span>
                <ChevronRight size={18} className="text-ink-300" />
              </button>)}
            </div>
          </section>)}
      </div>
    </Page>
  )
}

function Members({ state, selected }: { state: Props; selected: (Task | undefined)[] }) {
  const t = useT()
  const { choices, request, update, create, createLabel } = state
  const { members, planner } = request
  function setMembers(next: TeamMember[]) {
    const valid = ['manual', 'ollama'].includes(planner) || next.some((m) => m.agentId === planner)
    update({ ...request, members: next, planner: valid ? planner : 'manual' })
  }
  function move(i: number, delta: number) {
    const next = [...members]
    next.splice(i + delta, 0, ...next.splice(i, 1))
    setMembers(next)
  }
  return (
    <section>
      <h2 className="ptm-heading">{t('team.members')}</h2>
      {state.missingEntry && <p className="tm-run-warn">{t('flow.ineligible')}</p>}
      {choices.length < 2 ? (
        <div className="ptm-panel p-4">
          <p className="font-semibold">{t('team.selectTwo')}</p>
          <p className="ptm-note my-3">{t('flow.requirements')}</p>
          <button className="ptm-link" onClick={create}><Plus size={18} />{createLabel}</button>
        </div>
      ) : <>
        <div className="ptm-members">
          {members.map((member, i) => {
            const a = selected[i]
            const change = (patch: Partial<TeamMember>) => setMembers(members.map((m, j) => i === j ? { ...m, ...patch } : m))
            return (
              <div className="ptm-panel px-3 pb-3" key={i}>
                <div className="flex items-center">
                  <span className="mr-auto font-semibold text-accent">#{i + 1}</span>
                  {i > 0 && <button className="ptm-icon" aria-label={t('team.moveUp') + ' ' + (i + 1)} onClick={() => move(i, -1)}><ArrowUp size={18} /></button>}
                  {i < members.length - 1 && <button className="ptm-icon" aria-label={t('team.moveDown') + ' ' + (i + 1)} onClick={() => move(i, 1)}><ArrowDown size={18} /></button>}
                  {members.length > 2 && <button className="ptm-icon" aria-label={t('team.remove') + ' ' + (i + 1)}
                    onClick={() => setMembers(members.filter((_, j) => i !== j))}><X size={19} /></button>}
                </div>
                <label className="relative mb-3 flex min-h-12 items-center gap-3 rounded-xl focus-within:ring-2 focus-within:ring-accent">
                  <Agent cli={a?.agent.command.trim()} />
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{a?.agent.name || t('team.select')}</span>
                    {a && <span className="ptm-note block">{a.cli} · {a.host.name}<br />{[a.project.name, a.workspace.name, a.workspace.remotePath].filter(Boolean).join(' · ')}</span>}
                  </span>
                  <ChevronDown size={18} className="text-ink-300" />
                  <select className="absolute inset-0 size-full text-base opacity-0" value={a?.agent.id ?? ''}
                    aria-label={t('team.select') + ' ' + (i + 1)} onChange={(e) => change({ agentId: e.target.value })}>
                    <option value="">{t('team.select')}</option>
                    {choices.map(({ agent, cli, host, project }) =>
                      <option key={agent.id} value={agent.id} disabled={members.some((m, j) => j !== i && m.agentId === agent.id)}>
                        {agent.name} · {cli} · {host.name} · {project.name}
                      </option>)}
                  </select>
                </label>
                <input className="ptm-input" value={member.role} aria-label={t('team.role') + ' ' + (i + 1)}
                  maxLength={120} placeholder={t('team.roleHint')} onChange={(e) => change({ role: e.target.value })} />
              </div>
            )
          })}
        </div>
        {members.length < Math.min(choices.length, 12) && <button className="ptm-link mt-2" onClick={() => setMembers([...members, { agentId: '', role: '' }])}>
          <Plus size={18} />{t('team.add')}
        </button>}
        <p className="ptm-note mt-3">{t('flow.requirements')}</p>
      </>}
    </section>
  )
}

function Setup({ state, step, go }: { state: Props; step: number; go: (n: number) => void }) {
  const t = useT()
  const words = useCopy()
  const steps = useI18n(s => setupSteps[s.lang])
  const { request, update, choices, busy, enabled, act } = state
  const { goal, members, mode, git, planner } = request
  const selected = members.map((m) => choices.find((a) => a.agent.id === m.agentId))
  const duplicate = sharedWorkspace(selected)
  const valid = canPlan(request, choices)
  const button = step === 3 ?
    <button className="ptm-primary w-full" disabled={busy || !enabled || !valid} onClick={() => act(() => teams.plan(request), planner)}>
      {busy ? <LoaderCircle className="animate-spin" size={18} /> : <Sparkles size={18} />}
      {t(busy ? 'team.planning' : planner === 'manual' ? 'team.prepare' : 'team.generate')}
    </button> :
    <button className="ptm-primary w-full" onClick={() => go(step + 1)} disabled={step === 1 ? !goal.trim() : !valid}>
      {words.next}<ArrowRight size={18} />
    </button>

  return (
    <Page state={state} page={step} title={t('team.new')} back={() => go(step - 1)} footer={button}
      action={<span className="ptm-note tabular-nums">{step} / 3</span>}>
      <ol className="ptm-progress">
        {steps.map((label, i) => <li key={label} aria-current={step === i + 1 ? 'step' : undefined} data-done={step > i + 1}>
          <span>{step > i + 1 ? <Check size={13}/> : i + 1}</span>{label}
        </li>)}
      </ol>
      {step === 1 && <>
        <div className="mb-3">{state.power}</div>
        {state.missingEntry && <p className="tm-run-warn mb-3">{t('flow.ineligible')} {t('flow.requirements')}</p>}
        {state.fromAgent && selected[0] && <p className="ptm-note mb-3">
          {selected[0].project.name} · {selected[0].host.name} · {selected[0].agent.name}
        </p>}
        <label className="ptm-heading" htmlFor="phone-team-goal">{t('team.goal')}</label>
        <textarea className="ptm-input mb-6" id="phone-team-goal" rows={4} maxLength={4000} placeholder={t('team.placeholder')}
          value={goal} onChange={(e) => update({ ...request, goal: e.target.value })} />
        <Modes selected={mode} choose={(mode) => update({ ...request, mode })} />
      </>}
      {step === 2 && <Members state={state} selected={selected} />}
      {step === 3 && <div className="space-y-5">
        <fieldset className="min-w-0 space-y-5" disabled={busy}>
          <div>
            <label className="ptm-heading" htmlFor="phone-team-planner">{t('team.coordinator')}</label>
            <BrandSelect brand={planner === 'ollama' ? planner : selected.find(a => a?.agent.id === planner)?.cli}
              fallback={null} className="ptm-input" id="phone-team-planner" value={planner} onChange={(e) => update({ ...request, planner: e.target.value })}>
              {selected.map((a) => a && <option key={a.agent.id} value={a.agent.id}>{a.agent.name} · {a.host.name}</option>)}
              <option value="ollama">Ollama</option>
              <option value="manual">{t('team.manual')}</option>
            </BrandSelect>
            <PlannerNote request={request} update={update} active={state.active} />
          </div>
          <div className="ptm-panel px-4 pt-1 pb-4">
            <label className="flex min-h-12 items-center gap-2 font-semibold">
              <GitBranch size={18} className="text-accent" />{t('team.git')}
              <input type="checkbox" role="switch" className="ptm-switch ml-auto" checked={git} onChange={(e) => update({ ...request, git: e.target.checked })} />
            </label>
            <p className="ptm-note">{t(git ? 'flow.git' : 'flow.direct')}</p>
            {git && <p className="ptm-note mt-2">{t('team.transfer')}</p>}
            {!git && duplicate && <p className="mt-2 text-[13px] text-warn">{t('team.parallelConflict')}</p>}
          </div>
          <div>
            <h2 className="ptm-heading"><ListChecks size={18} />{t(mode === 'review' ? 'team.reviewMode' : `team.${mode}`)}</h2>
            <p className="whitespace-pre-wrap">{goal}</p>
            {selected.map((a, i) => a && <p key={a.agent.id} className="ptm-note mt-2">
              #{i + 1} {[a.agent.name, members[i].role, a.host.name].filter(Boolean).join(' · ')}
            </p>)}
            {!valid && <p className="mt-2 text-warn">{t('team.selectTwo')}</p>}
          </div>
        </fieldset>
        {state.power}
      </div>}
    </Page>
  )
}

function TaskEditor({ tasks, i, edit, update }: {
  tasks: TeamTask[]; i: number; edit: Assignment; update: (patch: Partial<Assignment>) => void
}) {
  const t = useT()
  return (
    <div className="mt-6 space-y-5">
      <div>
        <label className="ptm-heading" htmlFor="phone-instruction">{t('team.instruction')}</label>
        <textarea id="phone-instruction" rows={5} maxLength={4000} className="ptm-input"
          value={edit.instruction} placeholder={t('team.instruction')} onChange={(e) => update({ instruction: e.target.value })} />
      </div>
      <div>
        <label className="ptm-heading" htmlFor="phone-permission">{t('team.permission')}</label>
        <select id="phone-permission" value={edit.readOnly ? 'read' : 'edit'} className="ptm-input"
          onChange={(e) => update({ readOnly: e.target.value === 'read' })}>
          <option value="edit">{t('team.write')}</option>
          <option value="read">{t('team.readOnly')}</option>
        </select>
      </div>
      {i > 0 && <section>
        <h2 className="ptm-heading">{t('team.depends')}</h2>
        <div className="ptm-panel">
          {tasks.slice(0, i).map((dep, j) => {
            const id = j + 1
            const on = edit.dependsOn.includes(id)
            return <label key={dep.stage ?? dep.agentId} className="ptm-row">
              <span className="text-accent">#{id}</span>
              <span className="min-w-0 flex-1">{dep.agentName}<span className="ptm-note block">{dep.hostName}</span></span>
              <input className="size-5 shrink-0 accent-accent" type="checkbox" checked={on}
                onChange={() => update({ dependsOn: on ? edit.dependsOn.filter((n) => n !== id) : [...edit.dependsOn, id] })} />
            </label>
          })}
        </div>
      </section>}
    </div>
  )
}

function Run({ state, run, editTeam, exit }: { state: Props; run: TeamRun; editTeam: () => void; exit: () => void }) {
  const t = useT()
  const words = useCopy()
  const { act, busy, enabled, renderReport } = state
  const { assignments, setAssignments } = state
  const [index, setIndex] = useState<number | null>(null)
  const draft = run.status === 'draft'
  const completed = run.tasks.filter((task) => task.status === 'done').length
  const coordinator = run.tasks.find((task) => task.agentId === run.planner)
  const final = hasReview(run.mode, run.tasks) ? run.tasks.at(-1) : undefined
  const closeTask = () => setIndex(null)
  const listPosition = useRef(0)
  if (index != null && run.tasks[index]) {
    const task = run.tasks[index]
    const after = assignments.findIndex((a, i) => i > index && !a.instruction.trim())
    const next = after >= 0 ? after : assignments.findIndex((a, i) => i < index && !a.instruction.trim())
    const update = (patch: Partial<Assignment>) => setAssignments(assignments.map((a, i) => i === index ? { ...a, ...patch } : a))
    return (
      <Page state={state} page={index} title={`#${index + 1} · ${t(draft ? 'team.instruction' : 'team.result')}`} back={closeTask}
        footer={draft && <button className="ptm-primary w-full" disabled={!assignments[index].instruction.trim()} onClick={() => setIndex(next < 0 ? null : next)}>
          {next < 0 ? <><Check size={18} />{t('team.preview')}</> : <>{words.next} · #{next + 1}<ArrowRight size={18} /></>}
        </button>}>
        <div className="ptm-panel p-4">
          <div className="flex items-center gap-3">
            <Agent cli={task.cli} />
            <div className="min-w-0 flex-1">
              <h2 className="font-bold">{task.agentName}</h2>
              <p className="ptm-note">{[task.cli, task.role, task.hostName].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
          <p className="ptm-note mt-3 select-text">{task.path}</p>
          {!draft && <div className="mt-3"><Status value={task.status} /></div>}
        </div>
        {draft ? <TaskEditor tasks={run.tasks} i={index} edit={assignments[index]} update={update} /> :
          <div className="ptm-report mt-4">
            {renderReport(index)}
            <Enable state={state} />
          </div>}
      </Page>
    )
  }

  const custom = isCustomOrder(run.mode, assignments.map(a => a.dependsOn))
  const incomplete = assignments.findIndex((a) => !a.instruction.trim())
  const footer = draft ?
    incomplete >= 0 ? <button className="ptm-primary w-full" onClick={() => setIndex(incomplete)}>
      {t('team.prepare')} · #{incomplete + 1}<ArrowRight size={17} />
    </button> : <button className="ptm-primary w-full" disabled={!enabled || busy} onClick={() => void confirmExecution(run, assignments, act)}>
      <Play size={17} />{t('team.dispatch')}
    </button> : run.status === 'review' ?
      <button className="ptm-primary w-full" disabled={busy} onClick={() => act(() => teams.accept(run))}>
        <Check size={18} />{t('team.accept')}
      </button> : null
  return (
    <Page state={state} title={t(draft ? 'team.preview' : 'team.summary')} page={run.id + run.status}
      back={exit} footer={footer} position={listPosition}>
      <div className="space-y-5">
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3">
            {run.chat && run.status === 'accepted' ? <span className="text-ok">{t('room.replied')}</span> : <Status value={run.status} />}
            <button className="ptm-link" disabled={busy} onClick={editTeam}><Copy size={16} />{t(draft ? 'team.edit' : 'team.copyTeam')}</button>
          </div>
          <p className="whitespace-pre-wrap leading-relaxed font-medium select-text">{run.goal}</p>
          <p className="ptm-note mt-2">
            {t(custom ? 'team.desktopCustom' : run.mode === 'review' ? 'team.reviewMode' : `team.${run.mode}`)} · {t('team.coordinator')} · {coordinator?.agentName ?? (run.planner === 'manual' ? t('team.manual') : 'Ollama')}
          </p>
          {run.git && <p className="ptm-note mt-1">{t('team.base')} · <code className="select-all">{run.base}</code></p>}
        </section>
        {state.power}
        <div className="ptm-note ptm-panel p-4">
          {draft && <p className="font-medium text-ink-200">{t('team.approveHint')}</p>}
          <RunNotice run={run} />
        </div>
        {run.status === 'review' && <p className="ptm-note">{t('team.reviewHintDone')}</p>}
        <section>
          <h2 className="ptm-heading">{words.tasks}
            {!draft && <span className="ptm-note ml-auto tabular-nums">{t('team.progress', { done: completed, total: run.tasks.length })}</span>}
          </h2>
          {draft && <p className="ptm-note mb-3">{words.help}</p>}
          <div className="ptm-panel">
            {run.tasks.map((task, i) => {
              const a = draft ? assignments[i] : task
              return <button className="ptm-row" key={task.stage ?? task.agentId} onClick={() => setIndex(i)} disabled={busy}>
                <Agent cli={task.cli} />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold"><span className="mr-1.5 text-accent">#{i + 1}</span>{task.agentName}</span>
                  <span className="ptm-note mt-0.5 block">
                    {[cliName(task.cli), task.role, task.hostName, t(a.readOnly ? 'team.readOnly' : 'team.write')].filter(Boolean).join(' · ')}
                  </span>
                  <span className="ptm-note block">{a.dependsOn.length ? t('team.depends') + ' ' + a.dependsOn.map((n) => '#' + n).join(', ') : t('team.independent')}</span>
                  {draft ? <>
                    <span className="ptm-note block">{task.path}</span>
                    <span className={clsx('mt-2 line-clamp-2 text-sm', !a.instruction.trim() && 'text-accent')}>{a.instruction.trim() || t('team.prepare')}</span>
                  </> : <span className="mt-2 block"><Status value={task.status} /></span>}
                </span>
                <ChevronRight size={18} className="text-ink-300" />
              </button>
            })}
          </div>
        </section>
        {final?.result && final.status === 'done' && <section className="ptm-panel p-4">
          <h2 className="ptm-heading">{t('team.result')} · {final.agentName}</h2>
          <p className="whitespace-pre-wrap leading-relaxed select-text">{final.result}</p>
        </section>}
        {run.status === 'running' && <div>
          <p className="ptm-note mb-3">{t('team.cancelHint')}</p>
          <button className="ptm-stop w-full" disabled={busy} onClick={() => void confirmStop(run, act)}><Square size={16} />{t('team.stop')}</button>
        </div>}
      </div>
    </Page>
  )
}

export function PhoneTeam(state: Props) {
  const tx = useDeliveryText()
  const [step, setStep] = useState(state.fromAgent ? 1 : 0)
  function start(mode: TeamMode | 'copy') {
    state.reset(mode)
    setStep(1)
  }
  const exit = () => { setStep(0); state.reset() }
  if (state.run?.delivery) return <Page state={state} page={state.run.id} title={tx('title')} back={exit}>
    <DeliveryReport key={state.run.id} run={state.run} receive={state.receiveDelivery}/>
  </Page>
  if (state.run) return <Run key={state.run.id} state={state} run={state.run} editTeam={() => start('copy')} exit={exit} />
  if (step) return <Setup state={state} step={step} go={(n) => { state.dismiss(); setStep(n) }} />
  return <Home state={state} start={start} resume={() => setStep(1)} />
}
