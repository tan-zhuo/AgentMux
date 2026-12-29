import { ManagerCheck } from './ManagerCheck'
import { useStaffing } from './useStaffing'
import { staffingStamp } from '../../lib/staffing'
import { useStaffingText } from './staffingText'
import { UsersRound, ArrowLeft, Check, ChevronRight, Copy, GitBranch, ListChecks, LoaderCircle, MessagesSquare,
  Play, Plus, Power, RotateCcw, Save, Settings2, ShieldCheck, Trash2, Waypoints, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { errText, orch, rooms, teams, type WorkflowCatalog } from '../../lib/api'
import { FileAccess, LookupChoice } from './FileAccess'
import { IntakeChoice } from './IntakeChoice'
import { useIntake } from './useIntake'
import { approvedFiles, fileApproval, knowledgeLabel, newRoomId, projectDocumentVersions, type Person, type RoomDepartment } from '../../lib/rooms'
import { changeReview, hasVersion, type Alignment } from '../../lib/changeReview'
import type { ITRole } from '../../lib/itRoles'
import { employeeCode } from '../../lib/staff'
import { eligible, sharedWorkspace, workflowFailure, type TeamRun } from '../../lib/team'
import { changeOrchestration } from '../../lib/teamControl'
import {
  canvasPosition, defaultRounds, emptyStep, handoffAssignment, hasRoutes, invalidRoute, invalidRule, invalidStep, normalizeTemplate,
  presets, presetTemplate, questionLimit, roundOptions, sameWorkflow, shiftStep,
  workflowSpec, workflowText, type WorkflowStep, type WorkflowTemplate,
} from '../../lib/workflow'
import { autoLayout, expandGraph, hydrateGraph, linkId, linkSteps, sameCanvas, selectedLink, unlinkSteps, type LinkKind } from '../../lib/workflowGraph'
import { confirmAction } from '../../store/useConfirm'
import { useI18n, useT } from '../../store/useI18n'
import { directoryText } from './directoryText'
import { Avatar, Sheet, SheetTitle } from './RoomParts'
import { WorkflowBoard, type Addition, type TaskRange } from './WorkflowBoard'
import { ModulePalette } from './ModulePalette'
import { NodeInspector } from './NodeInspector'
import { EdgeEditor, RuleSummary } from './EdgeEditor'
import { edgeText } from './edgeText'
import { canvasText } from './canvasText'
import './workflow.css'
import './workflowCanvas.css'

type Props = {
  initialTemplateId?: string
  alignment?: Alignment
  enterprise?: boolean
  roleBindings?: Partial<Record<ITRole, string>>
  departments: RoomDepartment[]
  roomName: string
  people: Person[]
  room: string
  revision: number
  goal: string
  close: () => void
  saved: (run: TeamRun, message: string) => void
}


type Review = { owners: Person[]; flow: WorkflowTemplate; revision: number }
function StepInfo({ step, number }: { step: WorkflowStep; number: number }) {
  const t = useT()
  const tx = workflowText(useI18n(s => s.lang))
  return <span className="wf-info">
    <span className="wf-line"><strong>{step.name || tx('stage') + ' ' + number}</strong>
      {step.gate && <span className="wf-badge"><ShieldCheck size={13}/>{tx('gate')}</span>}
      {!step.readOnly && <span className="wf-badge wf-write">{t('team.write')}</span>}</span>
    <small>{step.role && step.role + ' · '}{step.dependsOn.length
      ? tx('incoming') + ' ' + step.dependsOn.map(d => '#' + d).join(' + ') : tx('start')}</small>
    {!!step.repairTo?.length && <small className="wf-return"><RotateCcw size={12}/>{tx('returnTo')} {step.repairTo.map(n => '#' + n).join(' / ')}</small>}
  </span>
}


function Limits({ flow, patch }: { flow: WorkflowTemplate; patch?: (part: Partial<WorkflowTemplate>) => void }) {
  const tx = workflowText(useI18n(s => s.lang))
  const et = edgeText(useI18n(s => s.lang))
  const q = questionLimit(flow)
  const hasRules = flow.steps.some(s => s.handoffs?.length)
  const inherits = flow.steps.some(s => s.dependsOn.some(n => !s.handoffs?.some(h => h.from === n)))
  const targets = new Set(flow.steps.flatMap(s => s.repairTo ?? []))
  const readonly = flow.steps.flatMap((s, i) => targets.has(i + 1) && s.readOnly ? ['#' + (i + 1)] : [])
  return <div className="wf-limits">
    {!!targets.size && <section className="wf-repair-plan">
      <div>
        <strong><RotateCcw size={16}/>{tx('repairPlan')}</strong>
        <label>{tx('repairs')} {patch
          ? <select className="wf-max-repairs" value={flow.maxRepairs} onChange={e => patch({ maxRepairs: Number(e.target.value) })}>
            {roundOptions.map(n => <option key={n}>{n}</option>)}
          </select>
          : <b>{flow.maxRepairs}</b>}</label>
      </div>
      <p className="rw-note">{tx('repairCost')}</p>
      {!!readonly.length && <p className="wf-readonly">{readonly.join(' / ')} · {tx('readOnlyReturn')}</p>}
    </section>}
    {(patch || !hasRules || inherits) && <section>
      {hasRules && <strong>{et('current')}</strong>}
      <div>
        {patch ? <label className="wf-option"><input className="wf-clarify" type="checkbox" checked={!!flow.clarify}
          onChange={e => patch({ clarify: e.target.checked, maxQuestions: flow.maxQuestions || defaultRounds })}/>
          <MessagesSquare size={16}/>{tx('clarify')}</label> :
          <strong><MessagesSquare size={16}/>{tx(q ? 'clarify' : 'noClarify')}</strong>}
        {!!q && <label>{tx('questions')} {patch
          ? <select className="wf-max-questions" value={q} onChange={e => patch({ maxQuestions: Number(e.target.value) })}>
            {roundOptions.map(n => <option key={n}>{n}</option>)}
          </select>
          : <b>{q}</b>}</label>}
      </div>
      {!!q && !hasRules && <p className="rw-note">{tx('cost', 2 * q)}</p>}
      {hasRules && <p className="rw-note">{et('inherited')}</p>}
      {!q && !targets.size && !hasRules && patch && <p className="rw-note">{tx('parallel')}</p>}
    </section>}
  </div>
}

function Preview({ template, goal, owners, selected }: {
  template: WorkflowTemplate; goal: string; owners: Person[]; selected?: TaskRange
}) {
  const t = useT()
  const tx = workflowText(useI18n(s => s.lang))
  return <div className="wf-preview">
    <h2>{template.name}</h2>
    <p className="rw-goal">{goal}</p>
    {template.rules && <p className="wf-instructions"><strong>{tx('rules')}</strong> · {template.rules}</p>}
    <Limits flow={template}/>
    <RuleSummary flow={template} owners={owners}/>
    {template.steps.some(s => s.gate) && <p className="wf-callout"><ShieldCheck size={16}/>{tx('verdict')}</p>}
    <div className="wf-rows">
      {template.steps.map((step, i) => {
        const p = owners[i]
        return <article className="wf-item" key={i} data-task={i + 1}
          data-highlight={!!selected && selected.first <= i + 1 && selected.last >= i + 1}>
          <header>
            <span className="wf-index">{i + 1}</span>
            <StepInfo step={step} number={i + 1}/>
            <span className="wf-selected"><Avatar person={p} size={26}/><strong>{p.name}</strong></span>
          </header>
          <div className="wf-check">
            <p className="wf-instructions">{step.instruction}</p>
            {!!step.repairTo?.length && <small className="wf-return"><RotateCcw size={12}/>{step.repairTo.map(n =>
              '#' + n + ' ' + owners[n - 1].name + ' · ' + t(template.steps[n - 1].readOnly ? 'team.readOnly' : 'team.write')).join(' / ')}</small>}
            <small>{[employeeCode(p.agent.employeeNo), step.departmentId && p.department, p.cli, p.host.name, p.project.name, p.workspace.name, p.workspace.remotePath].filter(Boolean).join(' · ')}</small>
            <small>{t(step.readOnly ? 'team.readOnly' : 'team.write')} · {t('room.resources', {
              n: (p.profile?.skillIds?.length ?? 0) + Number(!!p.roleSkill), k: p.profile?.memoryIds?.length ?? 0,
            })}</small>
            {p.roleSkill && <small>Skill · {p.roleSkill}</small>}
            <FileAccess person={p}/>
            {!!p.knowledge.length && <small>{t('room.included')} · {p.knowledge.map(knowledgeLabel).join('、')}</small>}
          </div>
        </article>
      })}
    </div>
  </div>
}


const portrait = () => matchMedia('(max-width: 620px) and (orientation: portrait)').matches

function slots(steps: WorkflowStep[]) {
  return steps.reduce((n, s) => n + Math.max(1, s.memberIds?.length || 0), 0)
}

function visibleTemplates(catalog: WorkflowCatalog, room: string) {
  return catalog.templates.filter(t => !t.roomId || t.roomId === room)
}

function TemplateOptions({ templates, defaultId, defaults = false }: {
  templates: WorkflowTemplate[]; defaultId?: string; defaults?: boolean
}) {
  const lang = useI18n(s => s.lang)
  const tx = workflowText(lang)
  const local = templates.filter(f => f.roomId)
  const shared = templates.filter(f => !f.roomId)
  const option = ({ id, name }: Pick<WorkflowTemplate, 'id' | 'name'>) =>
    <option key={id} value={id}>{name}{id === defaultId && ' · ' + tx('defaultTag')}</option>
  return <>
    <optgroup label={tx('builtin')}>
      {presets.map(id => id === 'blank' ? !defaults && option({id, name: tx('blank')}) : option(presetTemplate(id, lang)))}
    </optgroup>
    {!!local.length && <optgroup label={tx('local')}>{local.map(option)}</optgroup>}
    {!!shared.length && <optgroup label={tx('shared')}>{shared.map(option)}</optgroup>}
  </>
}

// Do not mount an editable fallback while the requested template is loading.
// This also keeps a room switch from retaining the previous group's canvas.
export function Workflow(props: Props) {
  return <WorkflowEntry key={JSON.stringify([props.room, props.initialTemplateId, props.enterprise])} {...props}/>
}

function WorkflowEntry(props: Props) {
  const { room, alignment, enterprise, initialTemplateId, people, roleBindings, close } = props
  const t = useT()
  const lang = useI18n(s => s.lang)
  const tx = workflowText(lang)
  const [library, loaded] = useState<WorkflowCatalog>()
  const [error, fail] = useState('')
  const [reload, retry] = useState(0)
  const [selected, select] = useState('')
  useEffect(() => {
    let active = true
    void rooms.workflowCatalog().then(data => {
      if (!data?.defaults || !Array.isArray(data.templates) || !Number.isSafeInteger(data.directoryRevision)) {
        throw new Error(workflowText(useI18n.getState().lang)('catalogError'))
      }
      if (active) loaded(data)
    }).catch(e => { if (active) fail(errText(e)) })
    return () => { active = false }
  }, [reload])

  const templates = library ? visibleTemplates(library, room) : []
  const defaultId = library?.defaults[room]
  const explicit = selected || (enterprise ? 'enterprise' : initialTemplateId)
  const id = explicit || defaultId || 'delivery'
  const builtin = presets.find(p => p === id)
  const initial = alignment ? alignment.participants && changeReview(lang, alignment.participants, alignment.doc)
    : builtin === 'blank' ? explicit && { ...presetTemplate('blank', lang), steps: [] }
    : builtin ? presetTemplate(builtin, lang, people, roleBindings)
    : templates.find(item => item.id === id)

  if (library && initial) return <WorkflowCanvas {...props} catalog={library} initial={initial}
    fromDefault={!!defaultId && !explicit && !alignment}/>

  return <Sheet title={tx('title')} close={close}>
    <SheetTitle title={tx('title')} close={close}/>
    <div className="wf-entry">
      {!library && !error && <p role="status">{t('common.loading')}</p>}
      {error && <p role="alert">{error} <button className="rw-link" onClick={() => { fail(''); retry(n => n + 1) }}>{t('common.retry')}</button></p>}
      {library && !initial && <>
        <p role="alert">{tx('missingTemplate')}</p>
        {!alignment && <label className="wf-template">
          <select className="am-input" value="" aria-label={tx('template')} onChange={e => select(e.target.value)}>
            <option value="" disabled>{tx('template')}</option>
            <TemplateOptions templates={templates} defaultId={defaultId}/>
          </select>
        </label>}
      </>}
    </div>
  </Sheet>
}

function WorkflowCanvas({ alignment, people, room, roomName, roleBindings, departments, revision, goal: initialGoal, close, saved, catalog, initial, fromDefault }: Props & {
  catalog: WorkflowCatalog; initial: WorkflowTemplate; fromDefault: boolean
}) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const tx = workflowText(lang)
  const dt = directoryText(lang)
  const [library, setLibrary] = useState(catalog)
  const [share, setShare] = useState(false)
  const [usingDefault, followDefault] = useState(fromDefault)
  const [enabled, setEnabled] = useState<boolean>()
  const [reload, retry] = useState(0)
  const [loadError, fail] = useState('')
  const [base, reset] = useState(() => hydrateGraph(normalizeTemplate(initial), portrait()))
  const [flow, edit] = useState(base)
  const [goal, update] = useState(initialGoal)
  const [lookup, setLookup] = useState(false)
  const [git, setGit] = useState(false)
  const [review, preview] = useState<Review>()
  const staff = useStaffing(room)
  const staffingText = useStaffingText()
  const intake = useIntake(people, review?.owners ?? [])

  const ct = canvasText(lang)
  const [panel, show] = useState('')
  const [fitKey, refit] = useState(0)
  const [past, remember] = useState<WorkflowTemplate[]>([])
  const [future, rewind] = useState<WorkflowTemplate[]>([])
  const root = useRef<HTMLDivElement>(null)
  const index = flow.steps.findIndex(s => s.nodeId === panel)
  const edge = selectedLink(flow.steps, panel)
  const count = slots(flow.steps)
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [notice, notify] = useState('')
  const templates = visibleTemplates(library, room)
  const defaultId = library.defaults[room] || ''
  const custom = !alignment && templates.find(t => t.id === flow.id)
  const shared = custom ? !custom.roomId : share
  const dirty = JSON.stringify(flow) !== JSON.stringify(base)
  const stale = !!review && (review.revision !== revision || review.owners.some(p => {
    const live = people.find(item => item.id === p.id)
    return !live || !approvedFiles(live, fileApproval(p, lookup), lookup) || live.workspace.id !== p.workspace.id || live.workspace.remotePath !== p.workspace.remotePath ||
      live.project.id !== p.project.id || live.host.id !== p.host.id || live.host.name !== p.host.name ||
      live.agent.command !== p.agent.command || live.name !== p.name
  }))
  useEffect(() => {
    let active = true
    void orch.config().then(config => {
      if (!active) return
      setEnabled(config.enabled)
      fail('')
    }).catch(e => { if (active) fail(errText(e)) })
    return () => { active = false }
  }, [reload])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(''), 2400)
    return () => clearTimeout(timer)
  }, [notice])

  function reveal(selector: string) {
    if (selector === '.wf-name' || selector === '.wf-limits') show('settings')
    else show('')
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(selector)?.focus())
  }
  function patch(change: Partial<WorkflowTemplate>) {
    if (busy || review) return
    const next = { ...flow, ...change }
    if (change.steps) {
      if (!hasRoutes(change.steps)) next.maxRepairs = 0
      else if (!flow.maxRepairs) next.maxRepairs = defaultRounds
    }
    if (JSON.stringify(next) === JSON.stringify(flow)) return
    warn(''); notify('')
    remember([...past.slice(-49), flow])
    rewind([])
    edit(next)
  }
  function history(redo: boolean) {
    const next = (redo ? future : past).at(-1)
    if (!next || busy || review) return
    remember(redo ? [...past, flow] : past.slice(0,-1))
    rewind(redo ? future.slice(0,-1) : [...future, flow])
    if (!next.steps.some(s => s.nodeId === panel) && !selectedLink(next.steps, panel)) show('')
    warn(''); notify('')
    edit(next)
  }
  function replace(template: WorkflowTemplate) {
    const loaded = hydrateGraph(template, portrait())
    edit(loaded); reset(loaded); remember([]); rewind([]); show('')
    setShare(false); followDefault(false)
    refit(k => k + 1)
    warn(''); notify('')
  }
  async function discard() {
    return confirmAction({
      title: dt('discard'), message: flow.name || tx('blank'), confirmLabel: dt('discardAction'), tone: 'warning',
    })
  }
  function back() {
    show('')
    preview(undefined)
    warn('')
  }
  async function dismiss() {
    if (busy) return
    if (review) return back()
    if (panel) { show(''); return }
    if (!(dirty || goal !== initialGoal) || await discard()) close()
  }
  async function choose(id: string) {
    if (busy || (dirty && !await discard())) return
    const preset = presets.find(key => key === id)
    const next = preset ? presetTemplate(preset, lang, people, roleBindings) : templates.find(item => item.id === id)
    if (next) replace(id === 'blank' ? { ...next, steps: [] } : normalizeTemplate(next))
  }

  function changeNode(id: string, change: Partial<WorkflowStep>) {
    patch({ steps: flow.steps.map(s => s.nodeId === id ? { ...s, ...change } : s) })
  }
  function add(m: Addition, at?: {x:number;y:number}) {
    if (flow.steps.length >= 12) { warn(ct('full')); return }
    const person = m.type === 'person' && m.id ? people.find(p => p.id === m.id) : undefined
    const dept = m.type === 'department' ? departments.find(d => d.id === m.id) : undefined
    const available = dept ? people.filter(p => p.profile?.departmentId === dept.id && eligible(p)) : []
    const pos = { x: 0, y: 0 }
    const columns = portrait() ? 2 : 3
    for (let i = 0; !at && i < 48; i++) {
      pos.x = (i % columns) * 336
      pos.y = Math.floor(i / columns) * 264
      if (flow.steps.every(s => Math.abs(s.position!.x - pos.x) > 250 || Math.abs(s.position!.y - pos.y) > 155)) break
    }
    const step: WorkflowStep = {
      ...emptyStep(0), nodeId: newRoomId(), position: canvasPosition(at || pos), gate: m.type === 'review',
      name: dept?.name || person?.name || ct(m.type === 'review' ? 'review' : 'owner'),
      role: person?.profile?.title || '', agentId: person?.id || '',
      ...(dept && { departmentId: dept.id, memberIds: available.map(p => p.id) }),
    }
    patch({ steps: [...flow.steps, step] })
    show(step.nodeId!)
    if (!at) refit(k => k + 1)
  }
  async function remove(id: string) {
    const i = flow.steps.findIndex(s => s.nodeId === id)
    if (i < 0) return
    const steps = flow.steps.length > 1 ? shiftStep(flow.steps, i, 0) : []
    if (!steps) return
    const affected = flow.steps.flatMap((s, j) => {
      if (i === j) return []
      const next = steps[j > i ? j - 1 : j]
      return s.dependsOn.includes(i + 1) || (s.repairTo?.length ?? 0) !== (next.repairTo?.length ?? 0)
        ? ['#' + (j + 1) + ' ' + s.name] : []
    })
    if (!await confirmAction({ title: tx('delete') + ' · ' + flow.steps[i].name,
      message: affected.length ? tx('detach') : flow.name, points: affected, confirmLabel: t('common.delete'), tone: 'danger' })) return
    patch({ steps }); show('')
  }
  function link(from: string, to: string, kind: LinkKind) {
    const next = linkSteps(flow.steps, from, to, kind)
    if (typeof next === 'string') { warn(ct(next)); return }
    patch({ steps: next })
  }
  async function unlink(from: string, to: string, kind: LinkKind) {
    const steps = unlinkSteps(flow.steps, from, to, kind)
    if (kind === 'handoff' && steps.some((s, i) => s.repairTo?.length !== flow.steps[i].repairTo?.length &&
      (s.repairTo?.length || 0) < (flow.steps[i].repairTo?.length || 0)) &&
      !await confirmAction({ title: ct('unlink'), message: ct('prune'), confirmLabel: t('common.delete'), tone: 'warning' })) return
    patch({ steps })
    if (edge) show('')
  }
  function validate() {
    if (!flow.steps.length) { warn(ct('empty')); return false }
    if (count > 12) { warn(ct('full')); return false }
    if (!flow.name.trim()) { warn(tx('name')); reveal('.wf-name'); return false }
    if ((flow.clarify && !roundOptions.includes(questionLimit(flow))) ||
      (hasRoutes(flow.steps) && !roundOptions.includes(flow.maxRepairs ?? 0))) {
      warn(tx('range'))
      reveal('.wf-limits')
      return false
    }
    const broken = invalidRoute(flow.steps)
    if (broken !== -1) {
      show(flow.steps[broken].nodeId!)
      warn('#' + (broken + 1) + ' · ' + tx('disconnect'))
      return false
    }
    const bad = invalidRule(flow.steps)
    if (bad) {
      show(linkId(flow.steps, bad))
      warn('#' + bad.from + ' → #' + bad.to + ' · ' + edgeText(lang)(bad.error))
      return false
    }
    const i = invalidStep(flow.steps)
    if (i < 0) return true
    show(flow.steps[i].nodeId!)
    warn('#' + (i + 1) + ' · ' + tx('invalid'))
    return false
  }

  async function store(entries: WorkflowTemplate[], selected: string, accept: (data: WorkflowCatalog) => void) {
    if (busy || alignment) return
    if (library.directoryRevision !== revision) return warn(tx('changed'))
    wait(true)
    warn('')
    notify('')
    try {
      // This RPC replaces only shared templates and those owned by this group.
      // Never send another group's templates, even when using the admin catalog.
      const data = await rooms.saveWorkflowCatalog(library.revision, library.directoryRevision, room, entries, selected)
      if ((data.defaults[room] || '') !== selected) return warn(tx('partialSave'))
      setLibrary(data)
      accept(data)
    } catch (e) {
      const reason = errText(e)
      warn(reason.includes('workflow template names') ? tx('duplicate')
        : reason.includes('up to 32 workflow') ? tx('full')
        : reason.includes('up to 256 workflow') ? tx('catalogFull')
        : /workflow template|room directory changed|invalid default workflow|room no longer exists/.test(reason) ? tx('changed') : reason)
    } finally { wait(false) }
  }

  function changeDefault(id: string) {
    if (id === 'blank' || id === defaultId) return
    void store(templates, id, () => {
      followDefault(false)
      notify(tx(id ? 'defaultUpdated' : 'defaultCleared'))
    })
  }

  async function persist(action: 'save' | 'copy' | 'remove') {
    if (busy || alignment) return
    const fresh = action === 'copy' || !custom
    if (action === 'remove') {
      if (!custom) return
      const affected = Object.values(library.defaults).filter(id => id === custom.id).length
      const points = [shared && tx('removeShared'), affected > 0 && tx('removeDefault', affected)].filter((s): s is string => !!s)
      if (!await confirmAction({ title: tx(shared ? 'remove' : 'removeLocal'), message: base.name, points,
        confirmLabel: t('common.delete'), tone: 'danger' })) return
      return store(templates.filter(t => t.id !== custom.id), defaultId === custom.id ? '' : defaultId, data => {
        if (data.templates.some(t => t.id === custom.id)) return warn(tx('partialSave'))
        replace({ ...presetTemplate('blank', lang), steps: [] })
      })
    }
    if (!validate()) return
    const scope = fresh ? share ? undefined : room : custom.roomId
    if (fresh && templates.filter(item => (item.roomId || '') === (scope || '')).length >= 32) return warn(tx('full'))
    if (fresh && library.templates.length >= 256) return warn(tx('catalogFull'))
    const taken = (name: string) => templates.some(item =>
      (fresh || item.id !== flow.id) && item.name.toLowerCase() === name.toLowerCase())
    let name = flow.name.trim()
    if (action === 'copy' && custom && name === custom.name) {
      for (let i = 1; taken(name); i++) {
        const suffix = ' · ' + tx('suffix') + (i > 1 ? ' ' + i : '')
        name = Array.from(custom.name).slice(0, 64 - suffix.length).join('') + suffix
      }
    }
    if (taken(name)) {
      warn(tx('duplicate'))
      reveal('.wf-name')
      return
    }
    if (!fresh && shared && !await confirmAction({ title: tx('editShared'), message: tx('editSharedNote'),
      points: [base.name], confirmLabel: tx('save'), tone: 'warning' })) return

    const item = normalizeTemplate({ ...flow, name, roomId: scope, id: fresh ? newRoomId() : flow.id })
    const entries = fresh ? [item, ...templates] : templates.map(t => t.id === item.id ? item : t)
    return store(entries, defaultId, data => {
      const stored = visibleTemplates(data, room).find(t => t.id === item.id)
      if (!stored || (stored.roomId || '') !== (item.roomId || '') || !sameCanvas(item, stored)) {
        if (stored && (stored.roomId || '') === (item.roomId || '')) {
          reset(normalizeTemplate(stored))
          edit(item)
        }
        warn(tx('partialSave'))
        return
      }
      const updated = normalizeTemplate(stored)
      edit(updated); reset(updated)
      setShare(false)
      if (fresh) { remember([]); rewind([]); followDefault(false) }
      notify(tx(stored.roomId ? 'localSaved' : 'saved'))
    })
  }

  function check() {
    if (!validate()) return
    if (!goal.trim()) { warn(t('room.goal')); reveal('.wf-goal'); return }
    const expanded = expandGraph(flow, people)
    if ('error' in expanded) {
      show(flow.steps[expanded.index].nodeId!)
      warn('#' + (expanded.index + 1) + ' · ' + (expanded.error === 'limit' ? ct('full') :
        expanded.error === 'department' ? ct('noTeam') : tx('target')))
      return
    }
    const doc = alignment?.doc
    if (doc && !expanded.owners.every(owner => hasVersion(owner, doc))) {
      warn(t('desk.targetChanged'))
      return
    }
    warn(''); notify(''); show('')
    preview({ ...expanded, revision })
  }
  async function run() {
    if (busy || stale || !review || !intake.valid || enabled == null) return
    wait(true)
    warn('')
    const normalized = normalizeTemplate(review.flow)
    const assignments = normalized.steps.map(handoffAssignment)
    const workflow = workflowSpec(normalized)
    let draft: TeamRun | undefined
    try {
      if (!enabled) {
        const config = await changeOrchestration(true)
        setEnabled(config.enabled)
        return
      }
      // A removed or replaced template must not silently turn into a different
      // workflow between opening the canvas and approving the handoff.
      if (custom || usingDefault) {
        const current = await rooms.workflowCatalog()
        const live = visibleTemplates(current, room).find(t => t.id === flow.id)
        if (current.directoryRevision !== review.revision || (usingDefault && current.defaults[room] !== flow.id) ||
          (custom && (!live || live.roomId !== custom.roomId || !sameCanvas(custom, live)))) throw new Error(tx('changed'))
      }
      if (staff.data?.revision!==review.revision || review.owners.some(p=>!staffingStamp(staff.data,p.id,false))) throw new Error(staffingText('stale'))
      draft = await teams.plan({
        roomId: room, directoryRevision: review.revision, goal: goal.trim(), mode: 'parallel', planner: 'manual', git,
        workflow, assignments, members: review.owners.map((p, i) => ({
          agentId: p.id, skillStamp:staffingStamp(staff.data,p.id,false), ...fileApproval(p, lookup), role: normalized.steps[i].role, projectDocs: projectDocumentVersions(p), projectId: p.project.id, workspaceId: p.workspace.id, serverId: p.host.id,
        })),
      })
      // Do not start a stale draft or let an older service silently drop AI review gates.
      if (draft.roomId !== room || !sameWorkflow(workflow, draft.workflow) ||
        draft.tasks.length !== review.owners.length || draft.git !== git || draft.tasks.some((task, i) => {
          const p = review.owners[i]
          if (task.skillStamp!==staffingStamp(staff.data,p.id,false)) return true
          const docs = projectDocumentVersions(p)
          return !approvedFiles(p, task, lookup) || Object.keys(task.projectDocs ?? {}).length !== Object.keys(docs).length ||
            Object.entries(docs).some(([id, version]) => task.projectDocs?.[id] !== version) || p.id !== task.agentId || p.host.name !== task.hostName || p.workspace.remotePath !== task.path ||
            p.agent.command.trim() !== task.cli || p.id !== normalized.steps[i].agentId ||
            task.readOnly !== assignments[i].readOnly || task.instruction !== assignments[i].instruction ||
            JSON.stringify(task.dependsOn) !== JSON.stringify(assignments[i].dependsOn)
        })) throw new Error(t('desk.targetChanged'))
      saved(await teams.submit(draft, assignments, intake.route, intake.pmId), '')
    } catch (e) {
      const reason = workflowFailure(errText(e), t)
      if (draft) saved(draft, t('room.draft') + ' ' + reason)
      else {
        warn(reason)
        retry(n => n + 1)
      }
    } finally { wait(false) }
  }


  // A module can expand into several numbered tasks. In review, show the
  // exact numbers used in the reports and REVISE directives on both sides.
  const ranges = review && flow.steps.map((s, i) => {
    const first = slots(flow.steps.slice(0, i)) + 1
    return { first, last: first + slots([s]) - 1 }
  })
  function select(id: string) {
    show(id)
    const range = ranges?.[flow.steps.findIndex(s => s.nodeId === id)]
    if (range) root.current?.querySelector('[data-task="' + range.first + '"]')?.scrollIntoView({ block: 'start' })
  }
  const title = review ? tx('check') : ct('canvas')
  const showPanel = review || edge || panel === 'settings' || panel === 'staffing' || index >= 0
  const positions = flow.steps.flatMap((node,index) => {
    const ids = node.departmentId && node.memberIds?.length ? node.memberIds : [node.agentId]
    return ids.map((id,n) => ({
      index, n, id, name:node.name, role:node.role, readOnly:!!alignment,
      allowed:people.filter(p=>eligible(p) && (!node.departmentId ||
        p.profile?.departmentId===node.departmentId && (p.id===id || !ids.includes(p.id)))).map(p=>p.id),
    }))
  })
  function assign(index:number,id:string) {
    const slot=positions[index]
    if (alignment || !slot.allowed.includes(id)) return
    const step=flow.steps[slot.index]
    if (step.departmentId) {
      const members=[...(step.memberIds ?? [])]
      members[slot.n]=id
      changeNode(step.nodeId!,{memberIds:members})
    } else changeNode(step.nodeId!,{agentId:id})
  }
  const exit = async () => {
    if (!busy && (!(dirty || goal !== initialGoal) || await discard())) close()
  }
  const closePanel = () => show('')
  const warning = stale ? t('desk.targetChanged') : error || loadError
  return <Sheet wide title={title} close={dismiss} busy={busy}>
    <div ref={root} className="wc-workspace" data-panel={!!showPanel} data-picker={panel === 'palette'} data-preview={!!review}
      onKeyDown={e => {
        if (busy || review || e.nativeEvent.isComposing || (e.target as HTMLElement).matches('input,textarea,select')) return
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault()
          history(e.shiftKey)
        }
      }}>
      <header className="wc-top" inert={busy}>
        <button className="rw-icon wc-exit" onClick={() => void (review ? back() : exit())} aria-label={t('team.back')}><ArrowLeft/></button>
        <div className="wc-context"><Waypoints size={18}/><span>{roomName}</span><ChevronRight size={14}/></div>
        <label className="wf-template">
          <select disabled={!!review || !!alignment} value={flow.id} aria-label={tx('template')} onChange={e => void choose(e.target.value)}>
            {alignment && <option value={base.id}>{base.name}</option>}
            <TemplateOptions templates={templates} defaultId={defaultId}/>
          </select>
        </label>
        {!review && !alignment && <button className="rw-icon wf-blank" title={ct('create')} aria-label={ct('create')} onClick={() => void choose('blank')}><Plus/></button>}
        <div className="wc-spacer"/>
        {!review && <>
          {!alignment && <button className="rw-btn wc-staffing" disabled={busy} aria-pressed={panel==='staffing'}
            title={staffingText('title')} aria-label={staffingText('title')} onClick={()=>show(panel==='staffing'?'':'staffing')}>
            <UsersRound/><span>{staffingText('title')}</span>
          </button>}
          <button className="rw-icon wc-settings" aria-pressed={panel === 'settings'} aria-label={ct('setup')} title={ct('setup')}
            onClick={() => show(panel === 'settings' ? '' : 'settings')}><Settings2/></button>
          {!alignment && <button className="rw-btn wf-save" disabled={!!custom && !dirty} title={tx(shared ? 'sharing' : 'localNote')} aria-label={tx('save')}
            onClick={() => void persist('save')}><Save/><span>{tx('save')}</span></button>}
          <button className="rw-btn rw-primary wf-next" disabled={enabled == null} onClick={check}><Play/>{tx('check')}</button>
        </>}
      </header>
      <div className="wc-main">
        <div className="wc-palette-wrap" inert={busy || !!review}>
          <ModulePalette people={people} departments={departments} add={add} close={closePanel}/>
        </div>
        <div className="wc-content" inert={busy}>
          <WorkflowBoard key={flow.id} steps={flow.steps} people={people} departments={departments} selected={edge || index >= 0 ? panel : ''}
            select={select} ranges={ranges} fitKey={fitKey} add={add} move={(id, position) => changeNode(id, {position})}
            remove={remove} link={link} unlink={unlink} showPalette={() => show('palette')}
            undo={past.length ? () => history(false) : undefined} redo={future.length ? () => history(true) : undefined}
            arrange={() => { patch({steps:autoLayout(flow.steps, portrait())}); refit(k => k + 1) }}/>
          <div className="wc-composer" inert={!!review}>
            <div className="wc-summary">
              <strong>{flow.name || ct('create')}</strong>
              {!review && flow.steps.some(s => s.dependsOn.length) &&
                <span className="wc-edge-tip"><Settings2 size={14}/>{edgeText(lang)('tip')}</span>}
              <small>{ct('steps', flow.steps.length)}</small>
              <small data-over={count > 12}>{ct('tasks', count)}</small>
              {git && <small><GitBranch size={14}/> Git</small>}
            </div>
            <label><textarea className="wf-goal" rows={2} maxLength={4000} placeholder={t('room.goal')} value={goal}
              aria-label={t('team.goal')} onChange={e => { warn(''); update(e.target.value) }}/></label>
          </div>
        </div>
        {!!showPanel && <div className="wc-drawer">
          {review ? <>
            <header className="wc-drawer-head"><h2>{title}</h2>
              <button disabled={busy} className="rw-icon" onClick={back} aria-label={t('team.back')}><X/></button>
            </header>
            <div className="rw-scroll wf-form wc-preview-body">
              <ManagerCheck onEnabled={setEnabled} room={room} mode="workflow" state={staff} goal={goal} disabled={busy || stale} wait={wait}
                slots={review.flow.steps.map(s=>({name:s.name,role:s.role,id:s.agentId,readOnly:true}))}/>
              <IntakeChoice intake={intake} disabled={busy || stale}/>
              {flow.steps.some(s => s.departmentId) && <p className="wf-callout">{ct('roster')}</p>}
              <LookupChoice people={review.owners} selected={lookup} change={setLookup} disabled={busy}/>
              <Preview template={review.flow} goal={goal} owners={review.owners} selected={ranges?.[index]}/>
              <p className="rw-note">{t(git ? 'flow.git' : 'flow.direct')}</p>
              {git && <p className="rw-note">{t('team.transfer')} {t('flow.limits')}</p>}
              {!git && sharedWorkspace(review.owners) && <p className="rw-note">{t('team.parallelConflict')}</p>}
              <p className="rw-note">{t('flow.permission')} {t('room.perMember')}</p>
            </div>
            <footer className="rw-actions wf-actions">
              <button className="rw-btn wf-back" disabled={busy} onClick={back}>{t('team.back')}</button>
              <button className="rw-btn rw-primary wf-start" disabled={busy || !staff.data || stale || !intake.valid || enabled == null} onClick={() => void run()}>
                {busy ? <LoaderCircle className="animate-spin"/> : enabled ? <intake.Icon/> : <Power/>}
                {enabled === false ? t('team.enable') : intake.label}
              </button>
            </footer>
          </> : panel === 'staffing' ? <>
            <header className="wc-drawer-head"><h2>{staffingText('title')}</h2>
              <button className="rw-icon" disabled={busy} onClick={closePanel} aria-label={t('common.close')}><X/></button>
            </header>
            <div className="rw-scroll wf-form wc-options">
              <ManagerCheck onEnabled={setEnabled} room={room} mode="workflow" state={staff} slots={positions} goal={goal} disabled={busy}
                apply={assign} wait={wait} initialOpen/>
            </div>
          </> : panel === 'settings' ? <>
            <header className="wc-drawer-head"><h2>{ct('setup')}</h2>
              <button className="rw-icon wc-panel-close" onClick={closePanel} aria-label={t('common.close')}><X/></button>
            </header>
            <fieldset className="rw-scroll wf-form wc-options" disabled={busy}>
              <label>
                <span className="wf-line">{tx('name')}{custom && <span className="wf-badge">{tx(shared ? 'availableToAll' : 'localOnly')}</span>}</span>
                <input className="wf-name" maxLength={64} value={flow.name} onChange={e => patch({name:e.target.value})}/>
              </label>
              {!alignment && <section className="wf-catalog">
                <label>{tx('groupDefault')}
                  <select className="wf-default" value={defaultId} onChange={e => changeDefault(e.target.value)}>
                    <option value="">{tx('defaultNone')}</option>
                    <TemplateOptions templates={templates} defaults/>
                  </select>
                </label>
                <label>{tx(custom ? 'copyDestination' : 'destination')}
                  <select className="wf-scope" value={share ? 'shared' : 'room'} onChange={e => setShare(e.target.value === 'shared')}>
                    <option value="room">{tx('localOnly')}</option>
                    <option value="shared">{tx('availableToAll')}</option>
                  </select>
                </label>
                {custom && <div className="wc-manage">
                  <button className="rw-btn wf-copy" onClick={() => void persist('copy')}><Copy/>{tx('copy')}</button>
                  <button className="rw-btn wf-remove" onClick={() => void persist('remove')}><Trash2/>{t('common.delete')}</button>
                </div>}
                <p className="wf-sharing"><ListChecks size={16}/>{tx(share || shared ? 'sharing' : 'localNote')}</p>
              </section>}
              <label>{tx('rules')}<textarea className="wf-rules" rows={4} maxLength={2000} placeholder={tx('guidance')} value={flow.rules}
                onChange={e => patch({rules:e.target.value})}/></label>
              <Limits flow={flow} patch={patch}/>
              <label className="wf-option"><input className="wf-git" type="checkbox" checked={git}
                onChange={e => setGit(e.target.checked)}/><GitBranch size={16}/>{t('team.git')}</label>
              <p className="rw-note">{t(git ? 'flow.git' : 'flow.direct')}</p>
              {git && <p className="rw-note">{t('team.transfer')} {t('flow.limits')}</p>}
            </fieldset>
          </> : edge ?
            <EdgeEditor key={panel} flow={flow} link={edge} people={people} departments={departments}
              select={show} change={changeNode} close={closePanel}
              unlink={() => void unlink(flow.steps[edge.from - 1].nodeId!, flow.steps[edge.to - 1].nodeId!, edge.kind)}/>
            : <NodeInspector key={panel} steps={flow.steps} index={index} people={people} departments={departments}
            patch={part => changeNode(panel, part)} remove={() => void remove(panel)} close={closePanel} select={show} unlink={unlink}/>}
        </div>}
        {(warning || notice) && <div className="wc-feedback">
          {warning ? <p role="alert">{warning}
            {loadError && <button className="rw-link" onClick={() => retry(n => n + 1)}>{t('common.retry')}</button>}
            {!stale && !loadError && <button className="rw-icon" onClick={() => warn('')} aria-label={t('common.close')}><X/></button>}
          </p> : <p role="status"><Check size={16}/>{notice}</p>}
        </div>}
      </div>
    </div>
  </Sheet>
}
