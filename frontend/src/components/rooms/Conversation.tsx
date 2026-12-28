import { Workflow as FlowIcon, ArrowUpRight, Check, CheckCheck, ChevronDown, Copy, CornerUpLeft, Reply, RotateCcw, Square } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { errText, teams } from '../../lib/api'
import { copyText } from '../../lib/clipboard'
import { replyKey, type ConversationItem } from '../../lib/conversation'
import { emojiOnly, stickerTitle } from '../../lib/expressions'
import type { RoomMessage, Person } from '../../lib/rooms'
import { attemptExchanges, workflowFailure, type RoomReplyRef, type TeamRun, type TeamTask } from '../../lib/team'
import { confirmStop } from '../../lib/teamControl'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { handoffText } from './handoffText'
import { edgeText } from './edgeText'
import { Artwork } from './Artwork'
import { Bubble } from './Bubble'
import { Avatar } from './RoomParts'

type Actions = {
  retryChat: (run: TeamRun) => void
  advanced: (run: TeamRun) => void
  receive: (run: TeamRun) => void
}
type People = Map<string, Person>

function RunLine({ run, advanced, receive, retryChat }: Actions & { run: TeamRun }) {
  const t = useT()
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  async function act(job: () => Promise<TeamRun>) {
    if (busy) return
    wait(true)
    warn('')
    try { receive(await job()) }
    catch (e) { warn(errText(e)) }
    finally { wait(false) }
  }
  if (run.chat && run.status === 'accepted') return null
  const done = run.tasks.filter(task => task.status === 'done').length
  return <div className="rw-run-top rw-receipt">
    {!run.chat && <span data-status={run.status}>{t(`team.${run.status}`)} · {done}/{run.tasks.length}</span>}
    {(!run.chat || run.status === 'failed' || run.status === 'cancelled') &&
      <button className="rw-link" onClick={() => advanced(run)}>{t('room.history')}<ArrowUpRight size={13}/></button>}
    {run.chat && (run.status === 'failed' || run.status === 'cancelled') &&
      <button className="rw-retry" onClick={() => retryChat(run)}><RotateCcw size={13}/>{t('common.retry')}</button>}
    {run.status === 'running' && <button disabled={busy} onClick={() => void confirmStop(run, act)}>
      <Square size={12}/>{t(run.chat ? 'room.stopChat' : 'team.stop')}</button>}
    {run.status === 'review' && <button disabled={busy} onClick={() => void act(() => teams.accept(run))}>
      <Check size={14}/>{t('team.accept')}</button>}
    {error && <span role="alert">{error}</span>}
  </div>
}

// No HTML, external images or executable links. Keep the original text for
// copying and for the CLI, render only the four formats offered by the editor.
function formatted(text: string) {
  const parts = text.split(/(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*)/g)
  return parts.map((part, i) => {
    if (i % 2 === 0) return part
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
    if (part.startsWith('~~')) return <s key={i}>{part.slice(2, -2)}</s>
    if (part.startsWith('*')) return <em key={i}>{part.slice(1, -1)}</em>
    return <code key={i}>{part.slice(1, -1)}</code>
  })
}

function Body({ text }: { text: string }) {
  const t = useT()
  const [expanded, expand] = useState(false)
  const long = text.length > 640 || text.split('\n').length > 9
  return <>
    <p className={!expanded && long ? 'line-clamp-6' : ''} data-emoji-only={emojiOnly(text)}>{formatted(text)}</p>
    {long && <button className="rw-link" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      {t(expanded ? 'desk.collapse' : 'desk.expand')}<ChevronDown size={14}/></button>}
  </>
}

function CopyButton({ text }: { text: string }) {
  const t = useT()
  const [state, set] = useState<'copied' | 'failed'>()
  useEffect(() => {
    if (!state) return
    const timer = window.setTimeout(() => set(undefined), 1800)
    return () => window.clearTimeout(timer)
  }, [state])
  return <button className="rw-copy-message" title={t('common.copy')} aria-label={t('common.copy')}
    onClick={async () => set(await copyText(text) ? 'copied' : 'failed')}>
    {state === 'copied' ? <Check size={14}/> : <Copy size={14}/>}
    <b>{t('common.copy')}</b>
    {state && <span role="status">{t(state === 'copied' ? 'room.copyDone' : 'term.copyFailed')}</span>}
  </button>
}

function ChatQuote({ quote }: { quote: NonNullable<TeamRun['replyTo']> }) {
  const t = useT()
  const [missing, setMissing] = useState(false)
  function jump() {
    const target = document.getElementById('rw-answer-' + replyKey(quote))
    setMissing(!target)
    if (!target) return
    target.scrollIntoView({ block: 'center' })
    target.focus({ preventScroll: true })
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      target.animate([{ backgroundColor: 'var(--am-tint)' }, { backgroundColor: 'transparent' }], { duration: 1400 })
    }
  }
  return <>
    <button className="rw-chat-quote" onClick={jump} title={t('room.jump')}>
      <CornerUpLeft size={13}/><strong>{quote.author}</strong><span>{quote.text}</span>
    </button>
    {missing && <small role="status">{t('room.historyMore')}</small>}
  </>
}

function dependencyNames(task: TeamTask, run: TeamRun, people: People) {
  return task.dependsOn.map(n => {
    const other = run.tasks[n - 1]
    return (other.stage ? '#' + other.stage + ' ' : '') + (people.get(other.agentId)?.name || other.agentName)
  }).join(' · ')
}

function findStage(run: TeamRun, task: TeamTask, attempt?: number) {
  const ref = { agentId: task.agentId, stage: task.stage, runId: run.id, attempt: attempt ?? task.attempt }
  const key = 'rw-answer-' + replyKey(ref)
  const target = (!attempt && document.getElementById(key + '/state')) || document.getElementById(key)
  if (!target) return
  target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  target.focus({ preventScroll: true })
}

function WorkflowPath({ run, people }: { run: TeamRun; people: People }) {
  const t = useT()
  const spec = run.workflow
  const edge = edgeText(useI18n(s => s.lang))
  if (!spec) return null
  const rounds = run.tasks.reduce((n, task) => n + (task.previous?.filter(a => a.repair).length || 0), 0)
  return <details className="rw-route">
    <summary title={t('room.wRoute')}><FlowIcon size={15}/>{spec.name}<ChevronDown size={14}/></summary>
    {spec.rules && <p>{spec.rules}</p>}
    {spec.clarify && <small>{edge('current')} · {t('room.wQuestionCount', { n: spec.maxQuestions || 1 })}</small>}
    {!!spec.maxRepairs && <small>{t('room.wRepairCount', { n: rounds, max: spec.maxRepairs })}</small>}
    {run.tasks.map((task, i) => <div key={i}>
      <button type="button" disabled={task.status === 'pending'} onClick={() => findStage(run, task)}>
        #{i + 1} {spec.steps[i].name} · {people.get(task.agentId)?.name || task.agentName}
      </button>
      <span data-status={task.status}>{t(`team.${task.status}`)}</span>
    </div>)}
    {spec.steps.map((step, i) => <Fragment key={i}>
      {step.handoffs?.map(rule => {
        const reviewer = rule.reviewerId && run.tasks.find(task => task.agentId === rule.reviewerId)
        return <section key={rule.from} className="rw-route-rule">
          <strong>#{rule.from} → #{i + 1} · {edge(rule.mode)}</strong>
          {rule.rounds && <small>{edge(rule.mode === 'clarify' ? 'questions' : 'rounds')} · {rule.rounds}</small>}
          {reviewer && <small>{edge('approver')} · {people.get(reviewer.agentId)?.name || reviewer.agentName}</small>}
          {rule.criteria && <p>{rule.criteria}</p>}
        </section>
      })}
      {step.returnRules?.map(rule => <section key={'return-' + rule.to} className="rw-route-rule">
        <strong>#{i + 1} ↩ #{rule.to} · {edge('returns')} {rule.limit}</strong>
        {rule.criteria && <p>{rule.criteria}</p>}
      </section>)}
    </Fragment>)}
  </details>
}

function Dialogue({ item, people, inspect }: {
  item: Extract<ConversationItem, { kind: 'dialogue' }>
  people: People
  inspect: (p: Person) => void
}) {
  const tx = handoffText(useI18n(s => s.lang))
  const t = useT()
  const fmt = useFmt()
  const { task, run, turn, earlier } = item
  const { kind, from, to, round, text, source, sourceAttempt, atMs } = turn
  const sender = run.tasks[from - 1], recipient = run.tasks[to - 1]
  const author = people.get(sender.agentId), peer = people.get(recipient.agentId)
  const name = author?.name || sender.agentName
  const origin = run.tasks[source - 1]
  const stage = run.workflow!.steps[source - 1]
  const rule = run.workflow!.steps[task.stage! - 1].handoffs?.find(h => h.from === source)
  const missing = kind === 'question' && task.status !== 'running' &&
    !attemptExchanges(task).filter(q => q.step === source)[round - 1]?.answer
  return <article id={'rw-' + item.key} className={'rw-message rw-dialogue' + (kind === 'answer' ? ' rw-exchange' : '')}
    data-kind={kind} data-from={from} data-to={to} data-round={round} data-attempt={task.attempt} data-source={source}
    tabIndex={-1}>
    <button className="rw-headshot" disabled={!author} onClick={() => author && inspect(author)} title={name}>
      <Avatar person={author || { id: sender.agentId, name }} size={36}/>
    </button>
    <div className="rw-message-content">
      <div className="rw-sender">
        <button disabled={!author} onClick={() => author && inspect(author)}
          title={[sender.cli, sender.hostName, sender.path].join(' · ')}>{name}</button>
        <span className="rw-turn-kind">{(kind === 'approve' || kind === 'confirm') && <CheckCheck size={13}/>}{tx(kind)}</span>
        <span>{tx('round', round)}</span>
        {(earlier || task.attempt > 1) && <small>{tx('attempt', task.attempt)}{earlier && ' · ' + t('room.sentBefore')}</small>}
        {atMs > 0 && <time title={fmt.dateTime(atMs / 1000)}>{fmt.time(atMs / 1000)}</time>}
      </div>
      <div className="rw-balloon-row">
        <div className="rw-balloon">
          <div className="rw-turn-line">
            <button className="rw-turn-peer" disabled={!peer} onClick={() => peer && inspect(peer)}
              title={[recipient.cli, recipient.hostName, recipient.path].join(' · ')}>@{peer?.name || recipient.agentName}</button>
            {stage && <button className="rw-turn-context" title={rule?.criteria || tx('report')}
              disabled={!sourceAttempt && (earlier || origin.attempt > 1)}
              onClick={() => findStage(run, origin, sourceAttempt || origin.attempt)}>
              <CornerUpLeft size={12}/>#{source} {stage.name} → #{task.stage}
            </button>}
          </div>
          <Body text={text}/>
          {missing && <small>{t('room.wNoReply')}</small>}
        </div>
        <CopyButton text={text}/>
      </div>
    </div>
  </article>
}

type Props = Actions & {
  ready: boolean
  items: ConversationItem[]
  merge: (rows: RoomMessage[]) => Promise<void>
  people: Person[]
  reply: (ref: RoomReplyRef) => void
  inspect: (p: Person) => void
  refresh: () => void
}

export function Conversation({ ready, items, merge, people, reply, retryChat, inspect, advanced, receive, refresh }: Props) {
  const t = useT()
  const fmt = useFmt()
  const tx = handoffText(useI18n(s => s.lang))
  // Only animate arrivals after hydration. Page loads, edits, reactions and
  // moving to an earlier page must not replay an entire room.
  const previous = useRef<Map<string, string> | null>(null)
  const container = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const log = container.current
    if (!log) return
    const before = previous.current
    const next = new Map(items.map(item => [item.key, item.kind === 'answer' ? item.task.status : item.kind]))
    previous.current = ready ? next : null
    if (!ready || !before || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const first = before.size ? items.findIndex(item => before.has(item.key)) : 0
    if (first < 0) return
    const arrivals = items.slice(first).filter(item => !before.has(item.key) ||
      (before.get(item.key) === 'running' && next.get(item.key) !== 'running'))
    for (const item of arrivals.slice(-4)) {
      const el = document.getElementById((item.kind === 'answer' ? 'rw-answer-' : 'rw-') + item.key)
      if (!el || !log.contains(el)) continue
      const sticker = el.querySelector('.rw-sticker')
      const node = sticker ?? el.querySelector('.rw-balloon')
      if (!node) continue
      const frames = sticker ? [
        { opacity: 0, transform: 'translateY(14px) scale(.73) rotate(-5deg)' },
        { opacity: 1, transform: 'translateY(-3px) scale(1.045) rotate(1deg)', offset: .68 },
        { opacity: 1, transform: 'none' },
      ] : [
        { opacity: .24, transform: 'translate(' + (item.kind === 'post' ? '5' : '-5') + 'px, 9px) scale(.98)' },
        { opacity: 1, transform: 'none' },
      ]
      node.animate(frames, { duration: sticker ? 340 : 220, easing: 'cubic-bezier(.22,.72,.24,1)' })
    }
  }, [items, ready])
  const members = new Map(people.map(p => [p.id, p]))
  const me = { id: 'me', name: t('room.me') }
  return <div ref={container} className="rw-log">{items.map((item, i) => {
    const { run, at, key } = item
    const date = fmt.date(at / 1000)
    const stamp = <time title={fmt.dateTime(at / 1000)}>{fmt.shortTime(at / 1000)}</time>
    const divider = (!i || fmt.date(items[i - 1].at / 1000) !== date) &&
      <div className="rw-date"><span>{date === fmt.date(Date.now() / 1000) ? t('room.today') : date}</span></div>
    if (item.kind === 'dialogue') {
      return <Fragment key={key}>{divider}<Dialogue item={item} people={members} inspect={inspect}/></Fragment>
    }
    if (item.kind === 'post') {
      const { message } = item
      return <Fragment key={key}>{divider}
        <article id={'rw-' + key} tabIndex={-1} className="rw-post rw-message rw-own">
          <Avatar person={me} size={36}/>
          <div className="rw-message-content">
            <div className="rw-sender">{stamp}<strong>{me.name}</strong></div>
            <Bubble message={message} merge={merge} copy={!message.sticker && <CopyButton text={message.text}/>}>
              {message.sticker ? <div className="rw-sticker" data-sticker={message.sticker} role="img"
                aria-label={stickerTitle(message.sticker, t)} title={stickerTitle(message.sticker, t)}>
                <Artwork id={message.sticker} size={138}/>
              </div> : <div className="rw-balloon">
                {run?.replyTo && <ChatQuote quote={run.replyTo}/>}
                {run?.workflow && <WorkflowPath run={run} people={members}/>}
                {run && !run.replyTo && <div className="rw-to">{run.tasks.filter((task, index, jobs) => jobs.findIndex(j => j.agentId === task.agentId) === index).map(task =>
                  <span key={task.agentId}>@{members.get(task.agentId)?.name || task.agentName}</span>)}</div>}
                <Body text={message.text}/>
              </div>}
            </Bubble>
            {run && <RunLine run={run} receive={receive} advanced={advanced} retryChat={retryChat}/>}
            {message.runId && !run && <button className="rw-link" onClick={refresh}>{t('common.refresh')}</button>}
          </div>
        </article>
      </Fragment>
    }
    const { task, earlier, run: work } = item
    const p = members.get(task.agentId)
    const name = p?.name || task.agentName
    const stage = task.stage ? work.workflow?.steps[task.stage - 1] : undefined
    const exchange = task.exchange
    const speaking = task.activeStep && work.tasks[task.activeStep - 1]
    const checking = speaking && (speaking === task ? tx('checking') : tx('waiting', members.get(speaking.agentId)?.name || speaking.agentName))
    const repair = task.repair
    const target = repair && work.tasks[repair.step - 1]
    const source = !stage || !item.isAttempt ? undefined : work.tasks.find(other =>
      other.previous?.some(a => a.repair?.step === task.stage && a.repair?.attempt === task.attempt))
    const rejection = source && source.previous?.find(a => a.repair?.step === task.stage && a.repair?.attempt === task.attempt)
    const next = stage && !earlier && task.status === 'done' ? work.tasks.filter(t => t.dependsOn.includes(task.stage!)) : []
    const passed = stage?.gate && task.status === 'done'
    const rechecked = passed && task.previous?.some(a => a.repair && (a.attempt ?? 0) < task.attempt)
    const report = passed ? task.result.replace(/\s*\[PASS\]\s*$/, '') :
      repair ? task.result.replace(/\s*\[REVISE(?: #\d+)?\]\s*$/, '') : task.result
    const failure = workflowFailure(task.error, t)
    const running = task.status === 'running'
    const canReply = !earlier && p && task.status === 'done' && !!task.result
    const dependencies = !earlier && dependencyNames(task, work, members)
    return <Fragment key={key}>{divider}
      <article className="rw-message rw-reply-message" id={'rw-answer-' + key} tabIndex={-1} data-status={task.status}>
        <button className="rw-headshot" disabled={!p} onClick={() => p && inspect(p)} title={name}>
          <Avatar person={p ?? { id: task.agentId, name }} size={36}/>
        </button>
        <div className="rw-message-content">
          <div className="rw-sender">
            <button disabled={!p} onClick={() => p && inspect(p)} title={[task.cli, task.hostName, task.path].join(' · ')}>{name}</button>
            {task.role && <small>{task.role}</small>}{stamp}
            {earlier && <small>{t('room.sentBefore')}</small>}
          </div>
          {!!stage && <div className="rw-stage" data-stage={task.stage}>
            <strong>#{task.stage} {stage.name}</strong>
            {stage.gate && <span data-passed={passed} data-returned={!!repair} title={t('room.wGateHint')}>
              {t(repair ? 'room.wReturned' : rechecked ? 'room.wChecked' : passed ? 'room.wPassed' : 'room.wGate')}
            </span>}
          </div>}
          {source && rejection?.repair && <button className="rw-fix-source" onClick={() => findStage(work, source, rejection.attempt)}>
            <CornerUpLeft size={13}/>{t('room.wRepairFrom', { n: rejection.repair.round, name: members.get(source.agentId)?.name || source.agentName })}
          </button>}
          <Bubble stage={task.stage} message={item.message} merge={merge} agent={task.agentId} attempt={task.attempt}
            enabled={item.isAttempt && !running && task.attempt > 0} copy={task.result && <CopyButton text={task.result}/>}
            actions={canReply && <button className="rw-reply-action" title={t('room.followLabel', { name })}
                aria-label={t('room.followLabel', { name })} onClick={() => reply({ runId: work.id, agentId: task.agentId, attempt: task.attempt, stage: task.stage })}>
                <Reply size={15}/><span>{t('room.reply')}</span>
              </button>}>
            <div className="rw-balloon rw-result">
              {dependencies && <div className="rw-responds"><CornerUpLeft size={12}/>{stage ? t('room.wReceive') + ' ' + dependencies : t('room.repliesTo', { names: dependencies })}</div>}
              {running && <span className="rw-typing" role="status">
                {exchange && !exchange.answer ? t('room.wWait') : checking || t(work.chat ? 'room.replying' : 'room.responding')}<i/><i/><i/></span>}
              {report && <Body text={report}/>}
              {!running && !repair && task.status !== 'done' && <div className="rw-outcome" data-status={task.status}>
                {t(`team.${task.status}`)}{task.status === 'blocked' && ' · ' + t('room.wBlocked')}
                {failure && ' · ' + failure}
                {task.error?.startsWith('handoff failed') && <p>{tx('recovery')}</p>}
              </div>}
            </div>
          </Bubble>
          {target && repair && <div className="rw-handoff rw-repair">
            <RotateCcw size={13}/>{t('room.wRepairTo', { n: repair.round })}
            <button type="button" disabled={target.attempt < repair.attempt}
              onClick={() => findStage(work, target, repair.attempt)}>
              #{repair.step} {members.get(target.agentId)?.name || target.agentName}
            </button>
          </div>}
          {next.length > 0 && <div className="rw-handoff"><ArrowUpRight size={14}/>{t('room.wHandoff')}
            {next.map(to => <button type="button" key={to.stage} title={t(`team.${to.status}`)}
              disabled={to.status === 'pending'} onClick={() => findStage(work, to)}>
              #{to.stage} {members.get(to.agentId)?.name || to.agentName}
              {['pending', 'blocked', 'cancelled'].includes(to.status) && ' · ' + t(`team.${to.status}`)}
            </button>)}
          </div>}
        </div>
      </article>
    </Fragment>
  })}</div>
}
