import { ArrowDown, ArrowRight, Check, ChevronRight, Crown, Hash, RefreshCw, Square } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { errText, teams } from '../../lib/api'
import { statusLabel } from '../../lib/agentStatus'
import type { Person } from '../../lib/rooms'
import type { TeamRun } from '../../lib/team'
import { confirmStop } from '../../lib/teamControl'
import { useFmt, useT } from '../../store/useI18n'
import { Avatar } from './RoomParts'
import type { useRoomFeed } from './useChannels'

type Feed = ReturnType<typeof useRoomFeed>
type Actions = {
  people: Person[]
  inspect: (person: Person) => void
  advanced: (run?: TeamRun) => void
}

function RunMessage({ run, people, inspect, advanced, receive, compact }: Actions & {
  run: TeamRun; receive: (run: TeamRun) => void; compact: boolean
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
      const report = task.result || task.error
      return <article key={task.agentId} className="rw-response">
        <button className="rw-who" disabled={!p} onClick={() => p && inspect(p)}>
          <Avatar person={p ?? { id: task.agentId, name }} size={32} />
          <span><strong>{name}</strong><small>{[task.role, task.hostName].filter(Boolean).join(' · ')}</small></span>
        </button>
        <span data-status={task.status}>{t(`team.${task.status}`)}</span>
        {!!task.endedAt && <time>{fmt.time(task.endedAt)}</time>}
        <div className="rw-result">
          {task.dependsOn.length > 0 && <small>{t('team.depends')} {task.dependsOn.map(n => '#' + n).join(', ')}</small>}
          {(compact || !report) && <p>#{i + 1} {task.instruction}</p>}
          {!compact && task.result && <Report text={task.result} />}
          {task.error && <p className="text-danger">{task.error}</p>}
        </div>
      </article>
    })}
    {run.status === 'running' && <button className="rw-link" disabled={busy} onClick={() => void confirmStop(run, act)}>
      <Square size={13}/>{t('team.stop')}</button>}
    {run.status === 'review' && !compact && <button className="rw-btn" disabled={busy} onClick={() => void act(() => teams.accept(run))}>
      <Check />{t('team.accept')}</button>}
    {run.status === 'failed' && <button className="rw-link" onClick={() => advanced(run)}>{t('flow.failed')}</button>}
    {error && <p role="alert">{error}</p>}
  </div>
}

function Report({ text }: { text: string }) {
  const t = useT()
  const [expanded, expand] = useState(false)
  const long = text.length > 640 || text.split('\n').length > 9
  return <>
    <p className={!expanded && long ? 'line-clamp-6' : ''}>{text}</p>
    {long && <button className="rw-link" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      {t(expanded ? 'desk.collapse' : 'desk.expand')}<ChevronRight size={14}/></button>}
  </>
}

function Activity({ people, inspect }: Pick<Actions, 'people' | 'inspect'>) {
  const t = useT()
  return <section className="rw-activity">
    <div className="rw-row"><strong>{t('room.live')}</strong></div>
    <p className="rw-note">{t('room.liveHint')}</p>
    {people.map(p => <button className="rw-activity-row" key={p.id} onClick={() => inspect(p)}>
      <Avatar person={p} />
      <span className="rw-meta">
        <strong>{p.name} {p.leads && <Crown size={13}/>}</strong>
        <small>{[p.project.name, p.host.name, p.cli].filter(Boolean).join(' · ')}</small>
      </span>
      <span data-activity={p.disconnected ? 'offline' : p.state}>{statusLabel(p, t)}</span><ChevronRight size={15}/>
    </button>)}
  </section>
}

export function RoomTimeline({ feed, people, inspect, advanced, name, topic, create, createLabel, focus, progress, active }: Actions & {
  feed: Feed; name: string; topic: string; create: () => void; createLabel: string; focus: string[]; progress: boolean; active: boolean
}) {
  const t = useT()
  const fmt = useFmt()
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const previous = useRef<{ top: number; height: number }>(null)
  const [jump, showJump] = useState(false)
  const { messages, runs, loading } = feed
  const relevant = focus.length ? people.filter(p => focus.includes(p.id)) : people
  const current = progress ? messages.filter(m => m.runId && (!focus.length ||
    runs.get(m.runId)?.tasks.some(a => focus.includes(a.agentId)))).reverse() : messages
  useLayoutEffect(() => {
    const box = scroll.current
    if (!active || !box || progress) return
    const body = box.firstElementChild
    if (!body) return
    const resize = new ResizeObserver(() => {
      if (follow.current) box.scrollTop = box.scrollHeight
    })
    resize.observe(body)
    return () => resize.disconnect()
  }, [progress, active])
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el || !active) return
    if (previous.current && !feed.paging) {
      el.scrollTop = previous.current.top + el.scrollHeight - previous.current.height
      previous.current = null
    } else if (!progress && follow.current) el.scrollTop = el.scrollHeight
  }, [messages, progress, active, runs, feed.paging])
  return <div className="rw-stream">
    <div className="rw-scroll" ref={scroll} onScroll={e => {
      const el = e.currentTarget
      follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 65
      showJump(!follow.current)
    }}>
      <div className="rw-thread" role="log" aria-label={t(progress ? 'room.progress' : 'room.messages')}>
        {progress && <div className="rw-summary-head">
          <div className="rw-row"><h2>{t('room.progress')}</h2><button className="rw-link" onClick={feed.refresh}>
            <RefreshCw size={15}/>{feed.stamp ? t('room.synced', { time: fmt.time(feed.stamp / 1000) }) : t('common.refresh')}</button></div>
          <p className="rw-note">{t('room.state')}</p>
          {!!focus.length && <strong>{relevant.map(p => '@' + p.name).join(' ')}</strong>}
        </div>}
        {!progress && !feed.older && !loading && !current.length && <section className="rw-intro">
          <span><Hash size={26} /></span><h2>{name}</h2>
          <p>{topic || t('room.intro')}</p>
          {!people.length && <div><p>{t('room.empty')}</p>
            <button className="rw-btn rw-primary" onClick={create}>{createLabel}</button></div>}
        </section>}
        {loading && <p className="rw-note">{t('common.loading')}</p>}
        {progress && !loading && !current.length && <p className="rw-note">{t('room.idle')}</p>}
        {!progress && feed.older && <button className="rw-link rw-older" disabled={feed.paging} onClick={() => {
          const el = scroll.current
          if (el) previous.current = { top: el.scrollTop, height: el.scrollHeight }
          void feed.more()
        }}>{t('room.older')}</button>}
        {!progress && !loading && !current.length && !!people.length &&
          <Activity people={people.slice(0, 5)} inspect={inspect} />}
        {current.map((message, i) => {
          const run = runs.get(message.runId)
          const date = fmt.date(message.createdAt / 1000)
          return <div key={message.id}>
            {!progress && (!i || fmt.date(current[i - 1].createdAt / 1000) !== date) && <div className="rw-date"><span>{date}</span></div>}
            <article className="rw-post">
              <Avatar person={{ id: 'me', name: t('room.me') }} size={38} />
              <div className="rw-body">
                <div className="rw-author"><strong>{t('room.me')}</strong><time>{progress ? fmt.dateTime(message.createdAt / 1000) : fmt.time(message.createdAt / 1000)}</time></div>
                {run && <div className="rw-address">{run.tasks.map(a => <span key={a.agentId}>@{people.find(p => p.id === a.agentId)?.name ?? a.agentName}</span>)}</div>}
                <p>{message.text}</p>
                {run && <RunMessage run={run} people={people} inspect={inspect} advanced={advanced} compact={progress} receive={feed.receive} />}
                {message.runId && !run && <button className="rw-link" onClick={feed.refresh}>{t('room.history')}<RefreshCw size={14}/></button>}
              </div>
            </article>
          </div>
        })}
        {progress && feed.older && <button className="rw-link" onClick={() => void feed.more()} disabled={feed.paging}>{t('room.older')}</button>}
        {progress && <Activity people={relevant} inspect={inspect}/>}
      </div>
    </div>
    {!progress && jump && <button className="rw-btn rw-latest" onClick={() => {
      const el = scroll.current
      if (el) el.scrollTop = el.scrollHeight
    }}><ArrowDown/>{t('room.newer')}</button>}
  </div>
}
