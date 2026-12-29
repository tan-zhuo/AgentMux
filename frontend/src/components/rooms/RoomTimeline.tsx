import { BrandIcon } from '../BrandIcon'
import { PendingTurn } from './PendingTurn'
import { ProfileButton } from './MemberProfile'
import { BossWelcome } from './Boss'
import type { BossControl } from './useBoss'
import type { CloudAccount } from '../../lib/cloudAccounts'
import { PMLoadPanel } from './PMLoadPanel'
import { DeliveryCard } from './Delivery'
import { ArrowDown, ArrowRight, ChevronRight, Crown, MessagesSquare, RefreshCw, Square } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { errText } from '../../lib/api'
import { statusLabel } from '../../lib/agentStatus'
import type { Person } from '../../lib/rooms'
import { awaitingWork, workflowFailure, type RoomReplyRef, type TeamRun } from '../../lib/team'
import { confirmStop } from '../../lib/teamControl'
import { useFmt, useT } from '../../store/useI18n'
import { Conversation } from './Conversation'
import { MessageBody } from './MessageBody'
import { ChatAttachments } from './ChatAttachments'
import { Agenda } from './Agenda'
import { HandoffInbox } from './HandoffInbox'
import { conversationItems } from '../../lib/conversation'
import { Avatar, SelfAvatar } from './RoomParts'
import './messageThread.css'
import type { useRoomFeed } from './useChannels'

type Feed = ReturnType<typeof useRoomFeed>
type Actions = {
  people: Person[]
  inspect: (person: Person) => void
  advanced: (run?: TeamRun) => void
}

function RunProgress({ run, people, advanced, receive }: Omit<Actions, 'inspect'> & {
  run: TeamRun; receive: (run: TeamRun) => void
}) {
  const t = useT()
  const fmt = useFmt()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function act(job: () => Promise<TeamRun>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { receive(await job()) }
    catch (e) { setError(errText(e)) }
    finally { setBusy(false) }
  }
  if (run.delivery) return <DeliveryCard run={run} receive={receive}/>
  const done = run.tasks.filter(task => task.status === 'done').length
  return <div className="rw-run">
    <div className="rw-run-top">
      <strong data-status={run.status}>{t(`team.${run.status}`)}</strong>
      <span>{t('team.progress', { done, total: run.tasks.length })}</span>
      <button className="rw-link" onClick={() => advanced(run)}>{t('room.history')}<ArrowRight size={15}/></button>
    </div>
    {run.tasks.map((task, i) => {
      const p = people.find(person => person.id === task.agentId)
      const name = p?.name || task.agentName
      return <article key={task.stage ?? task.agentId} className="rw-response">
        <ProfileButton className="rw-who" person={{ id: task.agentId, name }}>
          <Avatar person={p ?? { id: task.agentId, name }} size={32} />
          <span><strong>{name}</strong><small>{[task.role, task.hostName].filter(Boolean).join(' · ')}</small></span>
        </ProfileButton>
        <span data-status={task.status}>{t(`team.${task.status}`)}</span>
        {!!task.endedAt && <time>{fmt.time(task.endedAt)}</time>}
        <div className="rw-result">
          {task.dependsOn.length > 0 && <small>{t('team.depends')} {task.dependsOn.map(n => '#' + n).join(', ')}</small>}
          <p>#{i + 1} {run.workflow && <strong>{run.workflow.steps[i].name} · </strong>}{task.instruction}</p>
          {task.status === 'failed' && task.result?.trim().startsWith('TEAM_BLOCKED') &&
            <p className="pm-blocker">{task.result.trim().replace(/^TEAM_BLOCKED\s*[:：]?\s*/, '')}</p>}
          {task.error && <p className="text-danger">{workflowFailure(task.error, t)}</p>}
        </div>
      </article>
    })}
    {run.status === 'running' && <button className="rw-link" disabled={busy} onClick={() => void confirmStop(run, act)}>
      <Square size={13}/>{t('team.stop')}</button>}
    {run.status === 'failed' && <button className="rw-link" onClick={() => advanced(run)}>{t('flow.failed')}</button>}
    {error && <p role="alert">{error}</p>}
  </div>
}

function Activity({ people, inspect }: Pick<Actions, 'people' | 'inspect'>) {
  const t = useT()
  return <section className="rw-activity">
    <div className="rw-row"><strong>{t('room.live')}</strong></div>
    <p className="rw-note">{t('room.liveHint')}</p>
    {people.map(p => <div className="rw-activity-entry" key={p.id}>
      <ProfileButton person={p}><Avatar person={p}/></ProfileButton>
      <button className="rw-activity-row" onClick={() => inspect(p)}>
        <span className="rw-meta">
          <strong>{p.name} {p.leads && <Crown size={13}/>}</strong>
          <small><BrandIcon brand={p.cli} size={13} className="mr-1" fallback={null}/>{[p.project.name, p.host.name, p.cli].filter(Boolean).join(' · ')}</small>
        </span>
        <span data-activity={p.disconnected ? 'offline' : p.state}>{statusLabel(p, t)}</span><ChevronRight size={15}/>
      </button>
    </div>)}
  </section>
}

export function RoomTimeline({ setup,boss,talkTo,writeIdea,followWork, cloudStaff, feed, room, intakeId, sent, people, openMessages, reply, retryChat, inspect, advanced, name, topic, create, createLabel, focus, progress, active }: Actions & {
  setup:()=>void; boss:BossControl; talkTo:(name:string,id:string)=>void; writeIdea:(text:string)=>void
  followWork:(id:string,runId?:string)=>void
  cloudStaff: CloudAccount[]; openMessages: () => void
  reply: (ref: RoomReplyRef) => void
  retryChat: (run: TeamRun) => void
  room: string; intakeId: string; feed: Feed; sent: number; name: string; topic: string; create: () => void; createLabel: string; focus: string[]; progress: boolean; active: boolean
}) {
  const t = useT()
  const fmt = useFmt()
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const previous = useRef<{ top: number; height: number }>(null)
  const [jump, showJump] = useState(false)
  const [unread, setUnread] = useState(false)
  const { messages, runs, loading } = feed
  const items = useMemo(() => progress ? [] : conversationItems(messages, runs), [progress, messages, runs])
  const position = feed.position
  const outside = !progress && position && !messages.some(row => row.id === position.id)
  const latest = items.at(-1)
  const lastKey = latest && latest.key + (latest.kind === 'answer'
    ? [latest.task.status, latest.task.dialogue?.length, latest.task.exchanges?.length, latest.task.exchange?.answer ? 1 : 0].join('/')
    : '')
  const started = boss.pending?.started
  // Follow our own sends without remounting the log, collapsing expanded
  // replies, or asking screen readers to announce the whole room again.
  useLayoutEffect(() => {
    if (!sent || progress) return
    follow.current = true
    previous.current = null
    setUnread(false)
    showJump(false)
    const box = scroll.current
    if (box) box.scrollTop = box.scrollHeight
  }, [sent, progress])
  useLayoutEffect(() => {
    if (!started || progress || !active) return
    follow.current = true
    previous.current = null
    setUnread(false)
    showJump(false)
    const box = scroll.current
    if (box) box.scrollTop = box.scrollHeight
  }, [started, progress, active])
  const seen = useRef('')
  useLayoutEffect(() => {
    if (!lastKey) return
    if (seen.current && !follow.current && !previous.current && seen.current !== lastKey) setUnread(true)
    seen.current = lastKey
  }, [lastKey])
  const roster = [...people,...cloudStaff.filter(a=>!a.agentId || !people.some(p=>p.id===a.agentId))]
  const welcome = (!roster.length || boss.state?.enabled) && !boss.note

  const relevant = focus.length ? people.filter(p => focus.includes(p.id)) : people
  const selected = progress && intakeId ? runs.get(intakeId) : undefined
  const focused = roster.filter(p=>focus.includes(p.id))
  const current = progress ? messages.filter(m => {
    if (!m.runId || m.runId===selected?.id) return false
    const run = runs.get(m.runId)
    if (run?.chat) return false
    return !focus.length || run?.tasks.some(a => focus.includes(a.agentId))
  }).reverse() : messages
  useLayoutEffect(() => {
    const box = scroll.current
    if (!active || !box || progress) return
    const body = box.firstElementChild
    if (!body) return
    const resize = new ResizeObserver(() => {
      if (follow.current) box.scrollTop = box.scrollHeight
    })
    resize.observe(body)
    resize.observe(box)
    return () => resize.disconnect()
  }, [progress, active])
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el || !active) return
    if (!progress && feed.jumpTarget.current) {
      const target = document.getElementById(feed.jumpTarget.current)
      feed.jumpTarget.current = ''
      if (target && el.contains(target)) {
        follow.current = false
        target.scrollIntoView({ block: 'center', behavior: 'instant' })
        target.focus({ preventScroll: true })
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          target.animate([{ backgroundColor: 'var(--am-tint)' }, { backgroundColor: 'transparent' }], { duration: 1600 })
        }
        return
      }
    }
    if (previous.current && !feed.paging) {
      el.scrollTop = previous.current.top + el.scrollHeight - previous.current.height
      previous.current = null
    } else if (!progress && follow.current) el.scrollTop = el.scrollHeight
  }, [messages, position, progress, active, runs, feed.paging, feed.jumpTarget])
  const focusedRun = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (active && selected?.id) focusedRun.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
  }, [active, selected?.id])
  const renderConversation = (rows: typeof items) => <Conversation boss={boss} cloudStaff={cloudStaff} talkTo={talkTo}
    ready={active && !loading && !feed.paging} items={rows} people={people} inspect={inspect} reply={reply} retryChat={retryChat}
    advanced={advanced} receive={feed.receive} refresh={feed.refresh} merge={feed.merge}/>
  return <div className="rw-stream">
    <div className="rw-scroll" ref={scroll} onScroll={e => {
      const el = e.currentTarget
      follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 65
      showJump(!follow.current)
      if (follow.current) setUnread(false)
    }}>
      <div className="rw-thread" role="log" aria-label={t(progress ? 'room.progress' : 'room.messages')}>
        {progress && <div className="rw-summary-head">
          <div className="rw-row"><h2>{t('room.progress')}</h2><button className="rw-link" onClick={feed.refresh}>
            <RefreshCw size={15}/>{feed.stamp ? t('room.synced', { time: fmt.time(feed.stamp / 1000) }) : t('common.refresh')}</button></div>
          <p className="rw-note">{t('room.state')}</p>
          {!!focus.length && <div className="rw-row">
            <strong>{focused.map(p => '@' + p.name).join(' ')}</strong>
            <button className="rw-link" onClick={()=>followWork('')}>{t('room.allMembers')}</button>
          </div>}
        </div>}
        {progress && <PMLoadPanel key={focus.join(',')+':'+intakeId} room={room} people={people} progress={followWork}/>}
        {selected && !awaitingWork(selected) && <article ref={focusedRun} className="rw-post pm-focused" data-run={selected.id}>
          <SelfAvatar size={38}/>
          <div className="rw-body"><MessageBody text={selected.goal}/>
            <RunProgress run={selected} people={people} advanced={advanced} receive={feed.receive}/>
          </div>
        </article>}
        {progress && <Agenda key={intakeId} room={room} selected={intakeId} people={people} focus={focus} receive={feed.receive}
          runs={runs} stamp={feed.stamp} active={active} />}
        {progress && <HandoffInbox messages={current} runs={runs} people={people} focus={focus}
          open={key => { feed.jumpTarget.current = key; openMessages() }}/>}
        {!progress && !boss.pending && welcome && !feed.older && !loading && !current.length && <BossWelcome setup={setup} boss={boss} write={writeIdea}/>}
        {!progress && !welcome && !feed.older && !loading && !current.length && <section className="rw-intro">
          <span className="rw-intro-mark">{roster.length ?
            roster.slice(0, 3).map(person => <ProfileButton key={person.id} kind={'provider' in person ? 'cloud' : 'workspace'} person={person}>
              <Avatar person={person} size={46}/></ProfileButton>) :
            <MessagesSquare size={28} />}</span><h2>{name}</h2>
          <p>{topic || t('room.intro')}</p>
          {!roster.length && <div>
            <button className="rw-btn rw-primary" onClick={create}>{createLabel}</button></div>}
        </section>}
        {loading && <p className="rw-note">{t('common.loading')}</p>}
        {progress && !loading && !current.length && !selected && <p className="rw-note">{t('room.idle')}</p>}
        {outside && <div className="rw-search-result">{renderConversation(conversationItems([position], runs))}</div>}
        {!progress && feed.older && <button className="rw-link rw-older" disabled={feed.paging} onClick={() => {
          const el = scroll.current
          if (el) previous.current = { top: el.scrollTop, height: el.scrollHeight }
          void feed.more()
        }}>{t('room.older')}</button>}
        {!progress && !loading && !current.length && !welcome && !!people.length &&
          <Activity people={people.slice(0, 5)} inspect={inspect} />}
        {!progress ? renderConversation(items) : current.map(message => {
          const run = runs.get(message.runId)
          if (run && awaitingWork(run)) return null
          return <div key={message.id}>
            <article className="rw-post">
              <SelfAvatar size={38} />
              <div className="rw-body">
                <div className="rw-author"><strong>{t('room.me')}</strong><time>{fmt.dateTime(message.createdAt / 1000)}</time></div>
                {run && <div className="rw-address">{run.tasks.filter((task, index, jobs) => jobs.findIndex(j => j.agentId === task.agentId) === index).map(a => <span key={a.agentId}>@{run.delivery ? a.agentName : people.find(p => p.id === a.agentId)?.name ?? a.agentName}</span>)}</div>}
                {!!message.text && <MessageBody text={message.text}/>}
                {!!message.attachments?.length && <ChatAttachments message={message}/>}
                {run && <RunProgress run={run} people={people} advanced={advanced} receive={feed.receive} />}
                {message.runId && !run && <button className="rw-link" onClick={feed.refresh}>{t('room.history')}<RefreshCw size={14}/></button>}
              </div>
            </article>
          </div>
        })}
        {!progress && boss.pending && <PendingTurn boss={boss} turn={boss.pending}/>}
        {progress && feed.older && <button className="rw-link" onClick={() => void feed.more()} disabled={feed.paging}>{t('room.older')}</button>}
        {progress && <Activity people={relevant} inspect={inspect}/>}
      </div>
    </div>
    {!progress && jump && <button className="rw-btn rw-latest" data-unread={unread} onClick={() => {
      const el = scroll.current
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    }}><ArrowDown/>{t(unread ? 'room.newReply' : 'room.newer')}</button>}
  </div>
}
