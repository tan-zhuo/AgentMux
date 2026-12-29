import { Workflow as FlowIcon, ArrowUpRight, CalendarClock, Check, CheckCheck, CircleCheck, ChevronDown, ChevronRight, Copy, CornerUpLeft, Reply, RotateCcw, Square } from 'lucide-react'
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { errText, teams } from '../../lib/api'
import { copyText } from '../../lib/clipboard'
import { replyKey, type ConversationItem, type IntakeItem } from '../../lib/conversation'
import { emojiOnly, stickerTitle } from '../../lib/expressions'
import type { RoomMessage, Person } from '../../lib/rooms'
import { attemptExchanges, workflowFailure, type RoomReplyRef, type TeamRun, type TeamTask } from '../../lib/team'
import { confirmStop } from '../../lib/teamControl'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { handoffText } from './handoffText'
import { edgeText } from './edgeText'
import { Artwork } from './Artwork'
import { FileSources } from './FileAccess'
import { Bubble } from './Bubble'
import { Avatar, SelfAvatar } from './RoomParts'
import { DeliveryBubble } from './Delivery'
import { AtSign, Sparkles, Users } from 'lucide-react'
import type { BossControl } from './useBoss'
import { ProjectCard, LinkedProject } from './ProjectCard'
import { useBossText } from './bossText'
import { rolePreset } from '../../lib/itRoles'
import { timelineRows } from './timelineRows'
import { intakeJumpText, intakeMessageText } from './intakeMessageText'
import './intakeMessage.css'

const saved = {
  en: 'Saved to this conversation',
  ja: 'このチャットに保存済み',
  zh: '已保存到群聊',
  'zh-Hant': '已儲存到群組聊天',
}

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
    {!run.chat && <span data-status={run.status}>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2">
        <circle cx="8" cy="8" r="6.25" opacity=".2" />
        <circle cx="8" cy="8" r="6.25" transform="rotate(-90 8 8)" pathLength="1"
          strokeDasharray={done / Math.max(run.tasks.length, 1) + ' 1'} />
      </svg>
      {t(`team.${run.status}`)} · {done}/{run.tasks.length}
    </span>}
    {(!run.chat || run.status === 'failed' || run.status === 'cancelled') &&
      <button className="rw-link" onClick={() => advanced(run)}>{t('room.history')}<ArrowUpRight size={13}/></button>}
    {run.chat && (run.status === 'failed' || run.status === 'cancelled') &&
      <button className="rw-retry" onClick={() => retryChat(run)}><RotateCcw size={13}/>{t('common.retry')}</button>}
    {run.status === 'running' && <button disabled={busy} onClick={() => void confirmStop(run, act)}>
      <Square size={12}/>{t(run.chat ? 'room.stopChat' : 'team.stop')}</button>}
    {run.status === 'review' && <button className="rw-accept" disabled={busy} onClick={() => void act(() => teams.accept(run))}>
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

const Body = memo(function Body({ text }: { text: string }) {
  const t = useT()
  const [expanded, expand] = useState(false)
  const long = text.length > 640 || text.split('\n').length > 9
  return <>
    <p className={!expanded && long ? 'line-clamp-6' : ''} data-emoji-only={emojiOnly(text)}>{formatted(text)}</p>
    {long && <button className="rw-link" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      {t(expanded ? 'desk.collapse' : 'desk.expand')}<ChevronDown size={14}/></button>}
  </>
})

// Render only the short plain-text quote convention used by the composer.
// No HTML, remote media, link targets or hidden metadata.
const OutgoingBody = memo(function OutgoingBody({ text }: { text:string }) {
  const address = text.match(/^([@＠][^\s@＠]{1,40})\s+/u)
  const body = address ? text.slice(address[0].length) : text
  const quote = body.match(/^> ([^\n]{1,280})\n(?=.)/u)
  if (!address && !quote) return <Body text={text}/>
  const message = quote ? body.slice(quote[0].length) : body
  return <>
    {quote && <div className="mx-quoted">{quote[1]}</div>}
    {address && <bdi className="mx-address">{address[1]}</bdi>}
    <Body text={message}/>
  </>
})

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
    if (target) reveal(target)
  }
  return <>
    <button className="rw-chat-quote" onClick={jump} title={t('room.jump')}>
      <CornerUpLeft size={13}/><strong>{quote.author}</strong><span>{quote.text}</span>
    </button>
    {missing && <small role="status">{t('room.historyMore')}</small>}
  </>
}

function reveal(target: HTMLElement) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' })
  target.focus({ preventScroll: true })
  if (!reduced) {
    target.animate([{ backgroundColor: 'var(--am-tint)', offset: .3 }, { backgroundColor: 'transparent' }], { duration: 1400 })
  }
}

function findStage(run: TeamRun, task: TeamTask, attempt?: number) {
  const ref = { agentId: task.agentId, stage: task.stage, runId: run.id, attempt: attempt ?? task.attempt }
  const key = 'rw-answer-' + replyKey(ref)
  const target = (!attempt && document.getElementById(key + '/state')) || document.getElementById(key)
  if (target) reveal(target)
}

function IntakeMessage({ item, people, inspect }: {
  item: IntakeItem; people: People; inspect: (p: Person) => void
}) {
  const t = useT()
  const fmt = useFmt()
  const lang = useI18n(s => s.lang)
  const { title, body } = intakeMessageText(item, lang, fmt)
  const { run, intake, event, message, at } = item
  const advice = event === 'advice'
  const pm = intake.pmId && people.get(intake.pmId)
  const actors = advice ? [pm || { id: intake.pmId!, name: intake.pmName || 'PM' }] :
    event === 'received' ? run.tasks.filter((task, i, all) => all.findIndex(a => a.agentId === task.agentId) === i)
      .map(task => people.get(task.agentId) || { id: task.agentId, name: task.agentName }) : []
  const actor = actors.length === 1 && people.get(actors[0].id)
  const names = actors.map(p => p.name).join(' · ')
  const name = actors.slice(0, 2).map(p => p.name).join(' · ') + (actors.length > 2 ? ' +' + (actors.length - 2) : '')
  const tag = event === 'received' && intake.route === 'pm' && intake.pmName ? '@' + intake.pmName : ''
  const open = () => window.dispatchEvent(new CustomEvent('agentmux:room-intake', { detail: run.id }))
  const show = () => actor ? inspect(actor) : open()
  return <article id={'rw-' + item.key} className="rw-message rw-intake-message" tabIndex={-1}
    data-event={event} data-run-id={run.id}>
    {actors.length ? <button className="rw-headshot" title={names} aria-label={names}
      disabled={!actor && actors.length === 1} onClick={show}>
      {actors.slice(0, 2).map(p => <Avatar person={p} key={p.id} size={actors.length === 1 ? 36 : 24}/>)}
    </button> : <span className="rw-intake-icon"><CalendarClock size={18}/></span>}
    <div className="rw-message-content">
      <div className="rw-sender">
        {name && <button title={names} disabled={!actor && actors.length === 1} onClick={show}>{name}</button>}
        {advice && <span className="rw-agent-mark">AI</span>}
        <span className="rw-intake-kind">{title}</span>
        <time title={fmt.dateTime(at / 1000)}>{fmt.shortTime(at / 1000)}</time>
      </div>
      <div className="rw-balloon-row">
        <div className="rw-balloon">
          {event !== 'received' && <button className="rw-chat-quote" title={t('room.jump')} onClick={() => {
            const post = document.getElementById('rw-post/' + message.id)
            if (post) reveal(post)
          }}><span>{message.text}</span></button>}
          {tag ? <p>{body.slice(0, body.indexOf(tag))}<button className="rw-intake-tag" disabled={!pm}
            onClick={() => pm && inspect(pm)}>{tag}</button>{body.slice(body.indexOf(tag) + tag.length)}</p> :
            advice ? <Body text={body}/> : <p>{body}</p>}
        </div>
        {advice && <div className="rw-message-tools"><CopyButton text={body}/></div>}
      </div>
      {item.openAgenda && <button className="rw-intake-open" onClick={open}>{intakeJumpText(item, lang)}<ChevronRight size={13}/></button>}
    </div>
  </article>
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
        <div className="rw-message-tools"><CopyButton text={text}/></div>
      </div>
    </div>
  </article>
}

type Props = Actions & {
  boss:BossControl; talkTo:(name:string)=>void
  ready: boolean
  items: ConversationItem[]
  merge: (rows: RoomMessage[]) => Promise<void>
  people: Person[]
  reply: (ref: RoomReplyRef) => void
  inspect: (p: Person) => void
  refresh: () => void
}

export function Conversation({ boss,talkTo,ready, items, merge, people, reply, retryChat, inspect, advanced, receive, refresh }: Props) {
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
  const members = useMemo(() => new Map(people.map(p => [p.id, p])), [people])
  const rows = useMemo(() => timelineRows(items, fmt.date), [items, fmt])
  const [quoteWarning, setQuoteWarning] = useState('')
  const currentLang=useI18n(s=>s.lang)
  const bt=useBossText()
  const stored = saved[currentLang]
  const today = fmt.date(Date.now() / 1000)
  // Keep each name navigable while preserving the language's word order.
  const [replyLead, replyTail] = t('room.repliesTo').split('{names}')
  return <div ref={container} className="rw-log" data-long={rows.length>=80}>{rows.map(({ item, day, timeBreak, joined }) => {
    const { run, at, key } = item
    const stamp = <time title={fmt.dateTime(at / 1000)}>{fmt.shortTime(at / 1000)}</time>
    const divider = (day || timeBreak) && <div className="rw-date">
      <span>{day === today ? t('room.today') : day}{timeBreak && stamp}</span>
    </div>
    if (item.kind === 'delivery') {
      return <Fragment key={key}>{divider}<DeliveryBubble run={item.run} event={item.event} latest={item.latest} receive={receive}/></Fragment>
    }
    if (item.kind === 'intake') {
      return <Fragment key={key}>{divider}<IntakeMessage item={item} people={members} inspect={inspect}/></Fragment>
    }
    if (item.kind === 'dialogue') {
      return <Fragment key={key}>{divider}<Dialogue item={item} people={members} inspect={inspect}/></Fragment>
    }
    if (item.kind === 'post') {
      const { message } = item
      if (message.assistant) {
        const a=message.assistant
        const isLead=a.role==='assistant'
        const name=isLead?bt('title'):a.name
        const available = boss.enabled && (isLead || boss.people.some(p=>p.id===a.id))
        function quoteReply() {
          const draft = boss.session.draft()
          if (draft.thread || draft.ids.length || draft.text.trim() || draft.quote) {
            setQuoteWarning(key)
            return
          }
          const snippet = Array.from(message.text.replace(/\s+/gu,' ').trim())
          const excerpt = snippet.slice(0,180).join('') + (snippet.length > 180 ? '…' : '')
          setQuoteWarning('')
          boss.session.edit({ ids:[], text:isLead?'':'@'+name+' ', chatId:isLead?undefined:a.id,
            quote:{target:a.id, by:name, excerpt}, destination:boss.destination })
          requestAnimationFrame(() => container.current?.closest('.rw-main')?.querySelector<HTMLTextAreaElement>('.rw-box textarea')?.focus({preventScroll:true}))
        }
        return <Fragment key={key}>{divider}
          <article id={'rw-'+key} tabIndex={-1} className="rw-message rw-reply-message ba-reply">
            {isLead ? <span className="ba-symbol"><Sparkles size={19}/></span> : <Avatar person={a}/>}
            <div className="rw-message-content">
              <div className="rw-sender"><button onClick={()=>isLead?boss.show(true):talkTo(a.name)}
                disabled={!isLead&&!boss.people.some(p=>p.id===a.id)}>{name}</button>
                <span className="rw-agent-mark">AI</span>
                {a.role!=='assistant' && <small>{rolePreset(a.role,currentLang).title}</small>}{stamp}
              </div>
              <Bubble message={message} merge={merge} copy={<CopyButton text={message.text}/>}
                actions={available && <button className="rw-reply-action" title={bt('followUp')} aria-label={bt('followUp')} onClick={quoteReply}>
                  <Reply size={16}/><span>{bt('followUp')}</span>
                </button>}>
                <div className="rw-balloon"><Body text={message.text}/></div>
              </Bubble>
              {quoteWarning===key && <button role="alert" className="rw-link" onClick={()=>setQuoteWarning('')}>{bt('keepDraft')}</button>}
              {!!a.joined?.length && <div className="ba-joined mx-team">
                <div className="mx-team-head"><Users size={15}/><strong>{bt('joined')} · {a.joined.length}</strong></div>
                <div className="mx-team-grid">
                  {a.joined.map((who,i)=>{
                    const peer=boss.people.find(p=>p.name===who && (!a.joinedIds || a.joinedIds[i]===p.id))
                    return <button key={who} disabled={!peer} aria-label={'@'+who} title={peer?.duty} onClick={()=>talkTo(who)}>
                      {peer && <Avatar person={peer} size={32}/>}
                      <span><strong>{who}</strong>{peer && <small>{rolePreset(peer.role,currentLang).title}</small>}</span>
                      {peer && <AtSign size={14}/>}
                    </button>
                  })}
                </div>
                <button className="mx-team-manage" onClick={()=>boss.show(true)}>{bt('tools')}<ChevronRight size={13}/></button>
              </div>}
              {a.setupId && (a.setupRoom ? <LinkedProject room={boss.room} child={a.setupRoom} id={a.setupId}/> : a.setupId===boss.state?.setup?.id && <ProjectCard state={boss.state.setup}/>)}
            </div>
          </article>
        </Fragment>
      }
      return <Fragment key={key}>{divider}
        <article id={'rw-' + key} tabIndex={-1} className="rw-post rw-message rw-own" data-joined={joined}>
          <SelfAvatar size={36}/>
          <div className="rw-message-content">
            <span className="sr-only">{t('room.me')} {stamp}</span>
            <Bubble message={message} merge={merge} copy={!message.sticker && <CopyButton text={message.text}/>}
              receipt={message.id > 0 && <span className="rw-delivered" title={stored + ' · ' + fmt.dateTime(at / 1000)}>
                <CircleCheck size={14} aria-hidden="true"/><span className="sr-only">{stored}</span>
              </span>}>
              {message.sticker ? <div className="rw-sticker" data-sticker={message.sticker} role="img"
                aria-label={stickerTitle(message.sticker, t)} title={stickerTitle(message.sticker, t)}>
                <Artwork id={message.sticker} size={138}/>
              </div> : <div className="rw-balloon">
                {run?.replyTo && <ChatQuote quote={run.replyTo}/>}
                {run?.workflow && <WorkflowPath run={run} people={members}/>}
                {run && !run.replyTo && <div className="rw-to">{run.tasks.filter((task, index, jobs) => jobs.findIndex(j => j.agentId === task.agentId) === index).map(task => {
                  const recipient = members.get(task.agentId)
                  return <button type="button" key={task.agentId} disabled={!recipient} onClick={() => recipient && inspect(recipient)}>
                    @{run.delivery ? task.agentName : recipient?.name || task.agentName}
                  </button>
                })}</div>}
                {run ? <Body text={message.text}/> : <OutgoingBody text={message.text}/>}
              </div>}
            </Bubble>
            {run && !run.delivery && <RunLine run={run} receive={receive} advanced={advanced} retryChat={retryChat}/>}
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
    const dependencies = !earlier && task.dependsOn.map(n => work.tasks[n - 1]).filter(Boolean)
    const title = task.role || p?.profile?.title
    return <Fragment key={key}>{divider}
      <article className="rw-message rw-reply-message" id={'rw-answer-' + key} tabIndex={-1} data-status={task.status}>
        <button className="rw-headshot" disabled={!p} onClick={() => p && inspect(p)} title={name}>
          <Avatar person={p ?? { id: task.agentId, name }} size={36}/>
        </button>
        <div className="rw-message-content">
          <div className="rw-sender">
            <button disabled={!p} onClick={() => p && inspect(p)} title={[task.cli, task.hostName, task.path].join(' · ')}>{name}</button>
            <span className="rw-agent-mark">AI</span>
            {title && <small>{title}</small>}{stamp}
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
              {dependencies && dependencies.length > 0 && <div className="rw-responds">
                {stage ? t('room.wReceive') : replyLead}
                {dependencies.map((dep, index) => <Fragment key={dep.stage || dep.agentId}>
                  {index > 0 && '·'}
                  <button type="button" onClick={() => findStage(work, dep)} disabled={dep.status === 'pending'} title={t('room.jump')}>
                    {dep.stage ? '#' + dep.stage + ' ' : ''}{members.get(dep.agentId)?.name || dep.agentName}
                  </button>
                </Fragment>)}
                {!stage && replyTail}
              </div>}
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
          {!!task.sources?.length && !running && <FileSources runId={work.id} task={task} person={p}/>}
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
