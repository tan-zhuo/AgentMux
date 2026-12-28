import { ArrowRight, Check, ChevronRight, CornerUpLeft, GitFork, Handshake, Link2Off,
  MessageCircleQuestion, MessagesSquare, ShieldCheck, SlidersHorizontal, X } from 'lucide-react'
import type { Person, RoomDepartment } from '../../lib/rooms'
import { employeeCode } from '../../lib/staff'
import { eligible, type HandoffRule, type ReturnRule } from '../../lib/team'
import { defaultRounds, dialogueCalls, extraCalls, memberIDs, questionLimit, reviewerIDs, roundOptions,
  type WorkflowStep, type WorkflowTemplate } from '../../lib/workflow'
import type { SelectedLink } from '../../lib/workflowGraph'
import { useI18n, useT } from '../../store/useI18n'
import { Avatar } from './RoomParts'
import { edgeText } from './edgeText'
import { canvasText } from './canvasText'
import './edgeEditor.css'

const modes = { inherit: GitFork, direct: ArrowRight, clarify: MessageCircleQuestion, confirm: Handshake, review: ShieldCheck }
type Mode = keyof typeof modes
type EditorProps = {
  flow: WorkflowTemplate
  link: SelectedLink
  people: Person[]
  departments: RoomDepartment[]
  change: (id: string, patch: Partial<WorkflowStep>) => void
  close: () => void
  unlink: () => void
  select: (id: string) => void
}

export function EdgeEditor({ flow, link, people, departments, change, close, unlink, select }: EditorProps) {
  const lang = useI18n(s => s.lang)
  const et = edgeText(lang), ct = canvasText(lang), t = useT()
  const { from, to, kind } = link
  const sender = flow.steps[from - 1], recipient = flow.steps[to - 1]
  const handoff = kind === 'handoff'
  const h = handoff ? recipient.handoffs?.find(r => r.from === from) : undefined
  const r = handoff ? undefined : sender.returnRules?.find(r => r.to === to)
  const mode = h?.mode ?? 'inherit'
  const candidates = reviewerIDs(flow.steps, from, to)
  const supervisors = people.filter(p => candidates.has(p.id) && !p.agent.archived && eligible(p))
  const supervisor = supervisors.find(p => p.id === h?.reviewerId)
  const same = memberIDs(sender).some(id => memberIDs(recipient).includes(id))
  const pairs = memberIDs(sender).length * memberIDs(recipient).length
  const inherited = mode === 'inherit' && !r
  const q = questionLimit(flow)

  function updateHandoff(rule?: HandoffRule) {
    const handoffs = recipient.handoffs?.filter(item => item.from !== from) ?? []
    if (rule) handoffs.push(rule)
    change(recipient.nodeId!, { handoffs: handoffs.sort((a, b) => a.from - b.from) })
  }
  function updateReturn(rule?: ReturnRule) {
    const returnRules = sender.returnRules?.filter(item => item.to !== to) ?? []
    if (rule) returnRules.push(rule)
    change(sender.nodeId!, { returnRules: returnRules.sort((a, b) => a.to - b.to) })
  }
  function setMode(next: Mode) {
    if (mode === next) return
    if (next === 'inherit') return updateHandoff()
    updateHandoff({ from, mode: next, criteria: h?.criteria,
      ...(next !== 'direct' && { rounds: h?.rounds ?? defaultRounds }) })
  }
  function endpoint(step: WorkflowStep, number: number) {
    const owner = people.find(p => p.id === step.agentId)
    const dept = departments.find(d => d.id === step.departmentId)
    return <button type="button" className="wc-rule-node" onClick={() => select(step.nodeId!)}>
      <span>#{number}</span>
      {owner && <Avatar person={owner} size={23}/>}
      <span><strong>{step.name}</strong>
        <small>{dept ? dept.name + ' · ' + ct('count', memberIDs(step).length) : owner?.name || ct('unassigned')}</small>
      </span><ChevronRight size={15}/>
    </button>
  }
  return <aside className="wc-edge-editor" data-kind={kind} aria-label={et('title')}>
    <header className="wc-drawer-head">
      <h2><SlidersHorizontal size={16}/>{et('title')}</h2>
      <button className="rw-icon wc-panel-close" onClick={close} aria-label={t('common.close')}><X/></button>
    </header>
    <div className="rw-scroll wf-form wc-criteria">
      <div className="wc-rule-route">
        {endpoint(sender, from)}
        <div>{handoff ? <ArrowRight size={14}/> : <CornerUpLeft size={14}/>}{ct(kind)}</div>
        {endpoint(recipient, to)}
      </div>
      {handoff ? <>
        <div className="wc-mode-list" role="group" aria-label={et('mode')}>
          {(Object.keys(modes) as Mode[]).map(key => {
            const Icon = modes[key]
            return <button key={key} className="wc-rule-mode" data-mode={key} aria-pressed={mode === key} onClick={() => setMode(key)}>
              <Icon size={16}/>{et(key)}{key === mode && <Check size={15}/>}
            </button>
          })}
        </div>
        {inherited ? <p className="rw-note">{et('current')} · {et(q ? 'clarify' : 'direct')} {q || ''}</p> :
          <p className="rw-note">{h && et(`${h.mode}Note`)}</p>}
        {same && (mode === 'review' || mode === 'confirm') && <p role="alert">{et('sameOwner')}</p>}
        {mode === 'review' && <div className="wc-supervisor">
          <label>{et('approver')}
            <select className="wc-rule-reviewer" value={h?.reviewerId || ''} onChange={e => updateHandoff({ ...h!, reviewerId: e.target.value })}>
              <option value="">{t('team.select')}</option>
              {h?.reviewerId && !supervisor && <option disabled value={h.reviewerId}>{t('room.wUnavailable')}</option>}
              {supervisors.map(p => <option value={p.id} key={p.id}>{p.name} · {employeeCode(p.agent.employeeNo)} · {p.host.name}</option>)}
            </select>
          </label>
          {!supervisor && <small role="alert">{et('reviewer')}</small>}
          <small>{et('exposed')}</small>
        </div>}
      </> : <>
        <div className="wc-mode-list" role="group" aria-label={et('returns')}>
          <button className="wc-rule-mode" data-mode="inherit" aria-pressed={!r} onClick={() => updateReturn()}>{et('inherit')}</button>
          <button className="wc-rule-mode" data-mode="custom" aria-pressed={!!r}
            onClick={() => !r && updateReturn({ to, limit: flow.maxRepairs || defaultRounds })}>{et('custom')}</button>
        </div>
        <p className="rw-note">{et('shared', flow.maxRepairs)}</p>
      </>}
      {(r || (h && h.mode !== 'direct')) && <label className="wc-round-control">
        {et(r ? 'returns' : mode === 'clarify' ? 'questions' : 'rounds')}
        <select className="wc-rule-rounds" value={r?.limit ?? h?.rounds} onChange={e => {
          const value = Number(e.target.value)
          if (r) updateReturn({ ...r, limit: value })
          else if (h) updateHandoff({ ...h, rounds: value })
        }}>{roundOptions.map(n => <option key={n}>{n}</option>)}</select>
      </label>}
      {!inherited && <label>{et(handoff ? 'criteria' : 'repair')}
        <textarea className="wc-rule-criteria" rows={3} maxLength={1000}
          placeholder={et(handoff ? 'guidance' : 'defect')} value={h?.criteria ?? r?.criteria ?? ''}
          onChange={e => {
            const criteria = e.target.value
            if (h) updateHandoff({ ...h, criteria })
            if (r) updateReturn({ ...r, criteria })
          }}/>
      </label>}
      {inherited && handoff && <p className="rw-note">{et('inherited')}</p>}
      {pairs > 1 && <small>{et('pairs', pairs)}</small>}
      {h && h.mode !== 'direct' && <section className="wc-rule-cost">
        <strong><MessagesSquare size={15}/>{et('calls', extraCalls(h))}</strong>
        <small>{et('cost')}</small>
      </section>}
      <button type="button" className="wc-delete-node wc-rule-disconnect" onClick={unlink}><Link2Off size={15}/>{ct('unlink')}</button>
    </div>
  </aside>
}

// Use the expanded task numbers on both sides of the approval view. Each
// employee pair must be visible even when two departments are connected.
export function RuleSummary({ flow, owners }: { flow: WorkflowTemplate; owners: Person[] }) {
  const et = edgeText(useI18n(s => s.lang))
  if (!flow.steps.some(s => s.handoffs?.length || s.returnRules?.length)) return null
  const calls = dialogueCalls(flow)
  const who = (n: number) => '#' + n + ' ' + owners[n - 1].name
  return <section className="wc-rule-summary">
    <h3><MessagesSquare size={16}/>{et('limits')}</h3>
    {flow.steps.map((s, i) => <div key={i}>
      {s.handoffs?.map(h => {
        const reviewer = owners.find(p => p.id === h.reviewerId)
        return <div className="wc-rule-row" key={h.from}>
          <strong>{who(h.from)} → {who(i + 1)}</strong>
          <small>{et(h.mode)} {h.rounds ? '· ' + et(h.mode === 'clarify' ? 'questions' : 'rounds') + ' ' + h.rounds : ''}</small>
          {reviewer && <small>{et('approver')} · {reviewer.name} {employeeCode(reviewer.agent.employeeNo)} · {reviewer.host.name}</small>}
          {h.criteria && <p>{h.criteria}</p>}
        </div>
      })}
      {s.returnRules?.map(r => <div className="wc-rule-row" data-repair key={'return' + r.to}>
        <strong>{who(i + 1)} ↩︎ {who(r.to)}</strong>
        <small>{et('returns')} · {r.limit}</small>
        {r.criteria && <p>{r.criteria}</p>}
      </div>)}
    </div>)}
    {!!calls && <div className="wc-rule-cost">
      <strong>{et('total', calls)}</strong><small>{et('cost')}</small>
      {flow.steps.some(s => s.handoffs?.some(h => h.mode === 'review')) && <small>{et('exposed')}</small>}
    </div>}
  </section>
}
