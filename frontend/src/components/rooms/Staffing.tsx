import { useState } from 'react'
import { AlertCircle, Check, ChevronDown, ClipboardCheck, MessageCircle, RefreshCw } from 'lucide-react'
import type { useStaffing } from './useStaffing'
import { rolePreset } from '../../lib/itRoles'
import { useI18n } from '../../store/useI18n'
import {
  candidateRole, compareStaff, inspectCandidate, openAssignments,
  type Candidate, type StaffingMode, type StaffingSlot,
} from '../../lib/staffing'
import { BrandIcon } from '../BrandIcon'
import { Avatar } from './RoomParts'
import { useStaffingText } from './staffingText'
import './staffing.css'

export type { StaffingSlot } from '../../lib/staffing'

interface Props {
  state: ReturnType<typeof useStaffing>
  slots: StaffingSlot[]
  mode: StaffingMode
  apply?: (index: number, id: string) => void
  disabled?: boolean
  ask?: () => void
  advice?: { id: string; reason: string }[]
  initialOpen?: boolean
}

function CandidateInfo({ person, slot, select, disabled }: {
  person: Candidate; slot: StaffingSlot; select?: () => void; disabled?: boolean
}) {
  const tx = useStaffingText()
  const lang = useI18n(s => s.lang)
  const role = candidateRole(person)
  const { target, mismatch, skills, usable } = inspectCandidate(person, slot.role)
  const visible = skills.filter(s => s.status !== 'private')
  const roleName = role ? rolePreset(role, lang).title : person.title || tx('unknown')
  const counts = [
    [tx('total'),openAssignments(person)],[tx('active'),person.active],[tx('pending'),person.waiting],[tx('assigned'),person.assigned],[tx('blocked'),person.blocked],
  ] as const
  return <div className="st-candidate" data-id={person.id}>
    <div className="sc-id">
      <Avatar person={{name:person.name,id:person.agentId || person.id}} size={27}/>
      <div className="sc-owner"><strong>{person.name}</strong>
        <span>{roleName}{person.provider && <> · <BrandIcon brand={person.provider} size={13} fallback={null} className="mr-1 align-middle"/>{person.provider}</>}</span></div>
      {target && <small className="sc-fit" data-check={mismatch}>{tx(mismatch ? 'mismatch' : person.role ? 'matched' : 'byTitle')}</small>}
      {select && <button type="button" disabled={disabled} className="st-apply" onClick={select}>
        {tx('choose')}
      </button>}
    </div>
    <div className="sc-skills">
      {visible.map((skill,i) => <span key={i} data-check={skill.status !== 'ready'}>
        {tx(skill.kind === 'role' ? 'preset' : 'personal')} · {skill.name}
        {skill.status !== 'ready' && (skill.name ? ' · ' : '') + tx(skill.status)}
      </span>)}
      {!usable.length && <span data-check="true">{tx('noSkills')}</span>}
      {skills.length > visible.length && <span>{tx('private')}</span>}
    </div>
    <div className="sc-facts">{counts.map(([key,n],i) =>
      <span key={key} data-check={i===counts.length-1 && n>0}>{key} <b>{n}</b></span>)}</div>
  </div>
}

export function StaffingPanel({ state, slots, mode, apply, disabled, ask, advice, initialOpen }: Props) {
  const tx = useStaffingText()
  const [panel, setPanel] = useState<{ open:boolean; advice?:Props['advice'] }>({ open:!!initialOpen })
  const [focus, inspect] = useState<number>()
  const { data, error, loading } = state
  const cloud = mode === 'cloud'
  const people = data?.people ?? []
  const tech = people.find(p => p.id === data?.techId && !p.provider)
  if (!slots.length) return null

  const rows = slots.map((slot,index) => {
    const assigned = people.find(p => p.id === slot.id && !!p.provider === cloud)
    const pool = compareStaff(people, slots, index, mode)
    const selected = pool.find(p => p.person.id === slot.id)
    const check = selected?.check
    const issue = !slot.id ? 'unfilled' : !selected ? 'missing' : !check?.usable.length ? 'noSkills' :
      check.unavailable ? 'invalid' : check.mismatch ? 'mismatch' : selected.person.blocked ? 'blocked' : undefined
    const choice = advice?.[index]?.id
    const suggestion = choice && pool.find(p => p.person.id === choice)?.person
    return {slot, index, pool, selected, assigned, issue, choice, suggestion} as const
  })
  const unfilled = slots.filter(slot => !slot.id).length
  const warnings = rows.filter(row => row.issue && row.slot.id)
  const warning = warnings.length
  const show = panel.open || !!advice && panel.advice !== advice
  return <section className="st-check" aria-busy={loading} aria-label={tx('title')}>
    <div className="sc-head">
      <button className="st-open" type="button" aria-expanded={show} onClick={() => setPanel({ open:!show, advice })}>
        <ClipboardCheck size={16}/>
        <strong>{tx('title')}</strong>
        <ChevronDown size={14}/>
      </button>
      <button type="button" className="sc-reload" aria-label={tx('refresh')} title={tx('refresh')}
        disabled={disabled || loading} onClick={state.refresh}><RefreshCw size={14}/></button>
      {ask && <button type="button" className="st-ask" onClick={ask} disabled={disabled || !data}>
        <MessageCircle size={14}/>{tx('ask')}{tech && <span> · {tech.name}</span>}
      </button>}
    </div>
    {loading && <div className="sc-summary" role="status">{tx('loading')}</div>}
    {error && <p className="sc-error" role="alert">{error}</p>}
    {data && <>
      <div className="sc-summary" aria-live="polite">
        {unfilled>0 && <span>{tx('unfilled')} {unfilled}</span>}
        {warning>0 && <span data-check="true"><AlertCircle size={13}/>{tx('check')} {warning}</span>}
        {unfilled+warning<slots.length && <span><Check size={14}/>{tx('checked')} {slots.length-warning-unfilled}</span>}
        {!show && warning>0 && <button type="button" className="sc-hint" data-check="true" onClick={()=>{
          setPanel({open:true,advice})
          inspect(warnings[0].index)
        }}>
          {warnings.slice(0,2).map(row=>[row.assigned?.name ?? row.slot.name,tx(row.issue!)].join(' · ')).join('  /  ')}
          {warning>2 && '…'}
        </button>}
        {cloud && <small>{tx('cloud')}</small>}
      </div>
      {show && <div className="sc-body">
        <p className="sc-note">{tx('snapshot')}</p>
        {apply && !ask && <p className="sc-note">{tx('configure')}</p>}
        {rows.map(({slot,index,pool,assigned,selected,issue,choice,suggestion}) => {
          const expanded = focus===index
          const assign = !slot.readOnly && apply
          const alternatives = pool.filter(({person}) => person.id !== slot.id && person.id !== choice)
          return <div className="st-slot" data-index={index} key={index}>
            <button className="st-inspect" type="button" aria-expanded={expanded}
              onClick={() => inspect(expanded ? undefined : index)}>
              <span className="sc-num">{index+1}</span>
              <span className="sc-label">{slot.name || slot.role || tx('stage')}</span>
              <span className="sc-decision" data-check={!!issue}>
                {assigned && <strong>{assigned.name}</strong>}
                {issue ? tx(issue) : 'Skill ' + (selected?.check.usable.length ?? 0)}
              </span>
              <ChevronDown size={14}/>
            </button>
            {advice?.[index] && <p className="st-advice">
              <strong>{tx('advice')}{!choice && ' · ' + tx('unfilled')}</strong>{advice[index].reason}
            </p>}
            {suggestion && suggestion.id===slot.id && <small className="st-endorsed"><Check size={13}/>{tx('suggestion')} · {tx('selected')}</small>}
            {suggestion && suggestion.id!==slot.id && <div className="st-suggested">
              <small>{tx('suggestion')}</small>
              <CandidateInfo person={suggestion} slot={slot} disabled={disabled}
                select={assign ? () => assign(index,suggestion.id) : undefined}/>
            </div>}
            {choice && !suggestion && <p className="sc-note" data-check="true">{tx('stale')}</p>}
            {expanded && <>
              {assigned && <div className="sc-assigned">
                <small>{tx('selected')}</small>
                <CandidateInfo person={assigned} slot={slot}/>
              </div>}
              {assign && <div className="sc-others">
                <strong>{tx('compare')}</strong>
                <p className="sc-note">{alternatives.length ? tx('ranking') : tx('empty')}</p>
                {alternatives.map(({person}) => <CandidateInfo key={person.id} person={person} slot={slot}
                  disabled={disabled} select={() => assign(index,person.id)}/>)}
              </div>}
            </>}
          </div>
        })}
      </div>}
    </>}
  </section>
}
