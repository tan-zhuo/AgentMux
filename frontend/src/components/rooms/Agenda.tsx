import { BrandIcon } from '../BrandIcon'
import { CalendarClock, CalendarCheck, Inbox, ListTodo, LoaderCircle, MessageCircleQuestion, Play } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, on, teams } from '../../lib/api'
import type { Person } from '../../lib/rooms'
import { awaitingWork, workflowFailure, type TeamRun } from '../../lib/team'
import { confirmExecution } from '../../lib/teamControl'
import { useFmt, useT } from '../../store/useI18n'
import { confirmAction } from '../../store/useConfirm'
import { useAgendaText } from './agendaText'
import { Avatar } from './RoomParts'
import { ProfileButton } from './MemberProfile'
import './agenda.css'

function localInput(time: number) {
  const d = new Date(time)
  return new Date(time - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
type Receive = (run: TeamRun) => void

function AgendaItem({ run, people, selected, receive }: {
  run: TeamRun; people: Person[]; selected: boolean; receive: Receive
}) {
  const tx = useAgendaText()
  const t = useT()
  const fmt = useFmt()
  const displayTime = (ms: number) => fmt.dateTime(ms / 1000) + ' · ' + fmt.zone
  const [busy, wait] = useState('')
  const [error, warn] = useState('')
  const [when, edit] = useState<string>()
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const i = run.intake!
  const names = new Map(people.map(p => [p.id, p]))
  const owners = new Map(run.tasks.map(task => [task.agentId, names.get(task.agentId)?.name || task.agentName]))
  const primary = run.tasks[0]
  const assigned = run.status === 'scheduled'
  const chosen = i.dueAtMs && assigned ? i.dueAtMs : Date.now() + 3600000
  const pm = [i.pmName, i.pmCli, i.pmHost, i.pmPath].filter(Boolean).join(' · ')
  async function act(kind: string, job: () => Promise<TeamRun>) {
    if (busy) return
    wait(kind)
    warn('')
    try {
      receive(await job())
      edit(undefined)
    } catch (e) {
      const reason = errText(e)
      warn(reason.includes('another team is active') ? tx('busy') :
        reason.includes('intake: invalid time') ? tx('invalid') :
        reason.includes('enable orchestration') ? tx('disabled') :
        reason.includes('target changed') ? tx('changed') : workflowFailure(reason, t))
    } finally { wait('') }
  }
  async function ask() {
    if (await confirmAction({ title: tx('advice'), message: tx('ask'), points: [pm, run.goal, ...run.tasks.map(a => a.instruction)],
      confirmLabel: tx('advice'), tone: 'info' })) void act('ask', () => teams.advice(run))
  }
  async function withdraw() {
    if (await confirmAction({ title: tx('cancel'), message: tx('cancelHint'), points: [run.goal],
      confirmLabel: tx('cancel'), tone: 'warning' })) void act('cancel', () => teams.schedule(run, 'cancel'))
  }
  function approve(date?: string) {
    const due = date ? new Date(date).getTime() : 0
    if (date !== undefined && (!Number.isFinite(due) || localInput(due) !== date || due <= Date.now() || due - Date.now() > 366 * 86400000)) {
      warn(tx('invalid'))
      return
    }
    void confirmExecution(run, run.tasks, job => void act('approve', job), undefined, {
      due, label: tx(due ? 'scheduled' : 'queue'),
      details: (due ? tx('earliest') + ' · ' + displayTime(due) + ' · ' : '') + tx('details'),
    })
  }
  return <article className="rw-agenda-item" ref={ref} data-highlight={selected} data-run={run.id}>
    <header>
      <ProfileButton person={{id:primary.agentId, name:names.get(primary.agentId)?.name || primary.agentName}}>
        <Avatar size={30} person={names.get(primary.agentId) ?? { id: primary.agentId, name: primary.agentName }}/>
      </ProfileButton>
      <strong>{[...owners.values()].join('、')}</strong>
      <span data-status={run.status}>{t(`team.${run.status}`)}</span>
      <time title={displayTime(i.atMs)}>{fmt.shortDate(i.atMs / 1000)} · {fmt.shortTime(i.atMs / 1000)}</time>
    </header>
    <p>{run.goal}</p>
    {i.pmId && <small>PM · {i.pmName}</small>}
    {i.advice && <blockquote><b>{tx('proposal')} · {i.pmName}</b>{i.advice}</blockquote>}
    {i.problem ? <p className="text-warn">{tx(i.problem)}</p> :
      assigned && i.dueAtMs ? <p className="rw-agenda-date"><CalendarClock size={15}/>{tx('earliest')} · {displayTime(i.dueAtMs)}</p> :
      run.status === 'queued' && <small>{tx('loading')}</small>}
    <details><summary>{tx('steps')}</summary>
      {run.tasks.map((a, index) => <div key={index}><strong>#{index + 1} {owners.get(a.agentId)}</strong>
        <small><BrandIcon brand={a.cli} size={13} className="mr-1" fallback={null}/>{[a.cli, a.hostName, a.path, t(a.readOnly ? 'team.readOnly' : 'team.write')].join(' · ')}</small>
        <p>{a.instruction}</p></div>)}
      <small>{t(run.git ? 'flow.git' : 'flow.direct')}</small>
    </details>
    <fieldset disabled={!!busy}>
      {i.problem !== 'changed' && <>
        {run.status === 'scheduling' && !i.advice &&
          <button className="rw-btn rw-agenda-advice" onClick={() => void ask()}>
            {busy === 'ask' ? <LoaderCircle className="animate-spin"/> : <MessageCircleQuestion/>}{tx(busy === 'ask' ? 'advising' : 'advice')}
          </button>}
        {run.status !== 'queued' && when === undefined && <button className="rw-btn rw-agenda-queue" onClick={() => approve()}><Play/>{tx('queue')}</button>}
        <button className="rw-btn rw-agenda-time" aria-expanded={when !== undefined} onClick={() => { edit(when !== undefined ? undefined : localInput(chosen)); warn('') }}>
          <CalendarClock/>{tx(assigned ? 'adjust' : 'time')}</button>
      </>}
      <button className="rw-link rw-agenda-cancel" onClick={() => void withdraw()}>{tx('cancel')}</button>
      {when !== undefined && <div className="rw-agenda-edit">
        <label>{tx('earliest')} · {Intl.DateTimeFormat().resolvedOptions().timeZone}
          <input type="datetime-local" value={when} onChange={e => { edit(e.target.value); warn('') }}/></label>
        <button className="rw-btn rw-primary" onClick={() => approve(when)}><CalendarCheck/>{tx('scheduled')}</button>
        <small>{tx('details')}</small>
      </div>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </article>
}

export function Agenda({ room, selected, focus, people, runs, receive, stamp, active }: {
  room: string; selected: string; focus: string[]; people: Person[]; runs: Map<string, TeamRun>; receive: Receive; stamp: number; active: boolean
}) {
  const t = useT()
  const tx = useAgendaText()
  const [mode, filter] = useState<'all' | 'pm' | 'owners'>('all')
  const [person, choose] = useState('')
  const [rows, setRows] = useState<TeamRun[]>([])
  const [error, warn] = useState('')
  const [retry, request] = useState(0)
  const refresh = useCallback(() => request(old => old + 1), [])
  useEffect(() => {
    if (!active) return
    let live = true
    const timer = window.setTimeout(() => {
      void teams.inbox(room).then(results => {
        if (!live) return
        setRows(results.filter(run => run.roomId === room))
        warn('')
      }, e => { if (live) warn(errText(e)) })
    }, 80)
    const stop = on('team:changed', refresh)
    return () => { live = false; clearTimeout(timer); stop() }
  }, [room, active, stamp, retry, refresh])
  const combined = new Map(rows.map(r => [r.id, r]))
  for (const run of runs.values()) {
    if (run.roomId === room && run.revision >= (combined.get(run.id)?.revision ?? 0)) combined.set(run.id, run)
  }
  const all = [...combined.values()].filter(r => awaitingWork(r) && (!focus.length ||
    r.tasks.some(a => focus.includes(a.agentId)) || (r.status === 'scheduling' && focus.includes(r.intake?.pmId ?? ''))))
  if (!all.length && !error) return null
  const entries = all.filter(r => {
    const assignee = !person || r.tasks.some(a => a.agentId === person)
    const pm = r.status === 'scheduling' && (!person || r.intake?.pmId === person)
    return mode === 'pm' ? pm : mode === 'owners' ? assignee && r.status !== 'scheduling' : assignee || pm
  })
  const visible = entries.sort((a, b) => Number(b.id === selected) - Number(a.id === selected)
    || (a.intake?.dueAtMs || a.intake!.atMs) - (b.intake?.dueAtMs || b.intake!.atMs))
  return <section className="rw-agenda">
    <header><ListTodo size={18}/><h2>{tx('title')} · {all.length}</h2>
      <select aria-label={tx('all')} value={person} onChange={e => choose(e.target.value)}>
        <option value="">{tx('all')}</option>
        {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></header>
    <nav>
      <button aria-pressed={mode === 'all'} onClick={() => filter('all')}>{tx('everything')}</button>
      <button aria-pressed={mode === 'owners'} onClick={() => filter('owners')}>{tx('owners')}</button>
      <button aria-pressed={mode === 'pm'} onClick={() => filter('pm')}><Inbox size={14}/>{tx('pm')}</button>
    </nav>
    {error && <p role="alert">{error} <button className="rw-link" onClick={refresh}>{t('common.retry')}</button></p>}
    <div className="rw-agenda-list">
      {!visible.length && <p className="rw-note">{tx('empty')}</p>}
      {visible.map(run => <AgendaItem key={run.id} run={run} people={people} selected={selected === run.id} receive={update => {
        receive(update)
        refresh()
      }}/>)}
    </div>
  </section>
}
