import { ArrowRight, BookOpenCheck, Search, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { knowledgeLabel, matchesMention, type Person, type RoomKnowledge } from '../../lib/rooms'
import { employeeCode } from '../../lib/staff'
import { eligible } from '../../lib/team'
import { useI18n, useT } from '../../store/useI18n'
import { audienceText } from './changeAudienceText'
import { Avatar, Sheet, SheetTitle } from './RoomParts'
import './changeAudience.css'

const maxRecipients = 11

export function ChangeAudience({ people, doc, close, confirm }: {
  people: Person[]; doc?: RoomKnowledge; close: () => void; confirm: (participants: Person[]) => void
}) {
  const t = useT()
  const tx = audienceText(useI18n(s => s.lang))
  const title = tx(doc ? 'version' : 'change')
  const members = Array.from(new Map(people.map(p => [p.id, p])).values())
  const available = members.filter(eligible)
  const leads = available.filter(p => p.leads)
  const [speakerId, choose] = useState(() => leads.length === 1 ? leads[0].id : '')
  const speaker = available.find(p => p.id === speakerId)
  // Snapshot the initial audience. People joining the room later must opt in.
  const [initial] = useState(() => members.length <= maxRecipients + 1 ? available.map(p => p.id) : [])
  const [manual, select] = useState<string[]>()
  const [query, search] = useState('')
  const receivers = available.filter(p => p.id !== speakerId && (manual ?? (speaker ? initial : [])).includes(p.id))
  const ids = new Set(receivers.map(p => p.id))
  const valid = !!speaker && receivers.length > 0 && receivers.length <= maxRecipients
  const visible = matchesMention(members.filter(p => p.id !== speaker?.id), query)
  return <Sheet title={title} close={close}>
    <SheetTitle title={title} close={close}/>
    <div className="rca-body rw-scroll">
      {doc && <div className="rca-doc"><BookOpenCheck size={18}/>{knowledgeLabel(doc)}</div>}
      <p className="rw-note"><ShieldCheck size={15}/> {tx('hint')}</p>
      <label className="rca-label">{tx('speaker')}
        <select className="rca-speaker" value={speaker?.id ?? ''} onChange={e => {
          choose(e.target.value)
          select(manual?.filter(id => id !== e.target.value))
          search('')
        }}>
          <option value="" disabled>{tx('choose')}</option>
          {members.map(p => <option key={p.id} value={p.id} disabled={!eligible(p)}>
            {[p.name, employeeCode(p.agent.employeeNo), p.host.name, p.leads && t('room.leader'), !eligible(p) && tx('ineligible')].filter(Boolean).join(' · ')}
          </option>)}
        </select>
      </label>
      <div className="rca-heading">
        <strong>{tx('receivers')}</strong><small>{tx('pick')}</small><b aria-live="polite">{receivers.length} / {maxRecipients}</b>
      </div>
      {available.length < 2 && <p role="alert">{tx('empty')}</p>}
      {members.length > maxRecipients + 1 && <label className="rw-filter">
        <Search size={16}/><input type="search" aria-label={t('room.search')} value={query}
          placeholder={t('room.search')} onChange={e => search(e.target.value)}/>
      </label>}
      <div role="group" aria-label={tx('receivers')}>
        {visible.map(p => {
          const canRun = eligible(p)
          const checked = ids.has(p.id)
          const disabled = !canRun || !speaker || (!checked && ids.size >= maxRecipients)
          const detail = [p.department, p.host.name, p.project.name, p.workspace.name].filter(Boolean).join(' · ')
          return <label className="rca-person" key={p.id} data-disabled={disabled} data-selected={checked}>
            <Avatar person={p} size={34}/>
            <span className="rw-meta"><strong>{p.name} <small>{employeeCode(p.agent.employeeNo)}</small></strong>
              <small title={detail}>{canRun ? detail : tx('ineligible')}</small></span>
            <input className="rca-receiver" type="checkbox" value={p.id} checked={checked} disabled={disabled}
              onChange={() => select(checked ? [...ids].filter(id => id !== p.id) : [...ids, p.id])}/>
          </label>
        })}
        {!!query && !visible.length && <p className="rw-note">{t('room.noResults')}</p>}
      </div>
      {available.length < members.length && <p className="rw-note">{t('control.ineligible')}</p>}
    </div>
    <footer className="rw-actions">
      <button className="rw-btn" onClick={close}>{t('common.cancel')}</button>
      <button className="rw-btn rw-primary rca-confirm" disabled={!valid}
        onClick={() => { if (valid) confirm([speaker, ...receivers]) }}>
        {tx('next')}<ArrowRight/>
      </button>
    </footer>
  </Sheet>
}
