import { ArrowRight, CheckCheck, ChevronDown, ChevronRight, CircleAlert, Clock3, Inbox, MessagesSquare } from 'lucide-react'
import { useState } from 'react'
import { handoffInbox, type InboxRow, type InboxState } from '../../lib/conversation'
import type { Person, RoomMessage } from '../../lib/rooms'
import type { TeamRun, TeamTask } from '../../lib/team'
import { useI18n, useT } from '../../store/useI18n'
import { handoffText } from './handoffText'
import { Avatar } from './RoomParts'
import { ProfileButton } from './MemberProfile'

const icons = { pending: Clock3, confirmed: CheckCheck, attention: CircleAlert, other: MessagesSquare }
const filters = ['all', 'pending', 'attention', 'confirmed', 'other'] as const
const batchSize = 4

function InboxLink({ entry, people, open }: {
  entry: InboxRow; people: Map<string, Person>; open: (target: string) => void
}) {
  const tx = handoffText(useI18n(s => s.lang))
  const { source, receiver, state, run, latest, detail, target } = entry
  const Icon = icons[state]
  const person = (task: TeamTask) => people.get(task.agentId) || { id: task.agentId, name: task.agentName }
  const sender = person(source), recipient = person(receiver)
  const speaker = latest && person(run.tasks[latest.from - 1])
  return <div className="rw-inbox-entry">
    <span className="rw-inbox-pair">
      <ProfileButton person={sender}><Avatar person={sender} size={26}/></ProfileButton>
      <ProfileButton person={recipient}><Avatar person={recipient} size={26}/></ProfileButton>
    </span>
    <button className="rw-inbox-row" data-state={state} type="button" title={tx('jump') + ' · ' + run.goal}
      onClick={() => open(target)}>
      <span className="rw-inbox-summary">
        <span className="rw-inbox-path">
          <strong>#{source.stage} {sender.name}</strong><ArrowRight size={13}/><strong>#{receiver.stage} {recipient.name}</strong>
        </span>
        <small>{run.workflow?.name} · {speaker ? speaker.name + ' · ' + latest!.text : run.goal}</small>
      </span>
      <span className="rw-inbox-status"><Icon size={14}/>{tx(detail)}</span><ChevronRight size={15}/>
    </button>
  </div>
}

type Props = { messages: RoomMessage[]; runs: Map<string, TeamRun>; people: Person[]; focus: string[]; open: (target: string) => void }

export function HandoffInbox({ messages, runs, people, focus, open }: Props) {
  const tx = handoffText(useI18n(s => s.lang))
  const t = useT()
  const [person, select] = useState('')
  const [state, filter] = useState<InboxState | 'all'>('all')
  const [limit, show] = useState(batchSize)
  const entries = handoffInbox(messages, runs, focus)
  if (!entries.length) return null
  const roster = new Map(people.map(p => [p.id, p]))
  const names = new Map<string, string>()
  for (const { run, source, receiver, reviewerId } of entries) {
    const reviewer = reviewerId && run.tasks.find(task => task.agentId === reviewerId)
    for (const task of [source, receiver, reviewer]) {
      if (task) names.set(task.agentId, roster.get(task.agentId)?.name || task.agentName)
    }
  }
  const selected = names.has(person) ? person : ''
  const linked = selected ? entries.filter(e => [e.source.agentId, e.receiver.agentId, e.reviewerId].includes(selected)) : entries
  const visible = state === 'all' ? linked : linked.filter(e => e.state === state)
  return <section className="rw-inbox" aria-label={tx('inbox')}>
    <header>
      <h3><Inbox size={17}/>{tx('inbox')}<span>{visible.length}</span></h3>
      <div className="rw-inbox-actions">
        <select className="rw-inbox-person" value={selected} aria-label={tx('person')}
          onChange={e => { select(e.target.value); show(batchSize) }}>
          <option value="">{tx('team')}</option>
          {[...names].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select className="rw-inbox-filter" value={state} aria-label={tx('state')}
          onChange={e => { filter(e.target.value as typeof state); show(batchSize) }}>
          {filters.map(s => <option key={s} value={s}>{tx(s)} · {s === 'all' ? linked.length : linked.filter(e => e.state === s).length}</option>)}
        </select>
      </div>
    </header>
    {!visible.length && <p className="rw-note">{tx('empty')}</p>}
    {visible.slice(0, limit).map(entry => <InboxLink key={entry.key} entry={entry} people={roster} open={open}/>)}
    {visible.length > limit && <button className="rw-link" onClick={() => show(limit + batchSize)}>
      <ChevronDown size={14}/>{tx('show', Math.min(visible.length - limit, batchSize))}</button>}
    {visible.length > batchSize && limit >= visible.length && <button className="rw-link" onClick={() => show(batchSize)}>{t('desk.collapse')}</button>}
  </section>
}
