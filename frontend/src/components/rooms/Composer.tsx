import { ArrowUp, Bold, Check, Code, Italic, Maximize2, Minimize2, Smile, Sticker, Strikethrough, Type, AtSign, ChartNoAxesColumn, ChevronDown, CornerDownLeft, Crown, ListChecks, Reply, SendHorizontal, UserPlus, Users, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { employeeCode } from '../../lib/staff'
import { errText, orch, rooms } from '../../lib/api'
import { knowledgeLabel, matchesMention, parseMentions, projectDocumentVersions, type Person, type RoomMessage } from '../../lib/rooms'
import { changeRequest } from '../../lib/changeReview'
import { audienceText } from './changeAudienceText'
import { replyState } from '../../lib/conversation'
import { eligible, type RoomReplyRef, type TeamRun } from '../../lib/team'
import { changeOrchestration } from '../../lib/teamControl'
import { confirmAction } from '../../store/useConfirm'
import { useI18n, useT } from '../../store/useI18n'
import { Avatar } from './RoomParts'
import { ExpressionPanel } from './ExpressionPanel'
import { insertRange } from '../../lib/expressions'

const formats = [
  ['bold', '**', Bold], ['italic', '*', Italic], ['strike', '~~', Strikethrough], ['code', '\x60', Code],
] as const
type Picker = 'all' | 'leads' | 'inline' | 'emoji' | 'fox' | 'keys'
const sendKeys = 'agentmux.room.sendKeys'

export interface Draft { ids: string[]; text: string; thread?: RoomReplyRef }

export function Composer({ room, people, revision, runs, chat, draft, change, review, align, post, progress, disabled, configure, busy, setBusy }: {
  align: (goal: string) => void
  busy: boolean; setBusy: (value: boolean) => void
  revision: number; runs: Map<string, TeamRun>; chat: (run: TeamRun) => void
  room: string; people: Person[]; draft: Draft; change: (next: Draft) => void; review: (p: Person[], text: string) => void
  post: (message: RoomMessage) => void; progress: (ids: string[]) => void; disabled: boolean; configure: () => void
}) {
  const t = useT()
  const [error, warn] = useState('')
  const [picker, setPicker] = useState<Picker>()
  const mentions = picker === 'all' || picker === 'leads' || picker === 'inline'
  const expressions = picker === 'emoji' || picker === 'fox'
  const [expanded, expand] = useState(false)
  const [formatting, format] = useState(false)
  const [ctrl, requireCtrl] = useState(() => {
    try { return localStorage.getItem(sendKeys) === 'ctrl' } catch { return false }
  })
  const [index, highlight] = useState(0)
  const [cursor, at] = useState(0)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const shell = useRef<HTMLDivElement>(null)
  const approval = useRef('')
  const { ids, text, thread } = draft
  const source = thread && replyState(thread, runs.get(thread.runId))
  const match = text.slice(0, cursor).match(/(?:^|\s)[@＠]([^\s@＠，。！？、,!?;]*)$/u)
  const byId = new Map(people.map(p => [p.id, p]))
  const search = picker === 'inline' ? match?.[1] ?? '' : ''
  const list = (picker === 'leads' ? people.filter(p => p.leads) : matchesMention(people, search))
    .filter(p => !ids.includes(p.id))
  const reports = people.filter(p => p.profile?.managerId && ids.includes(p.profile.managerId) && !ids.includes(p.id))
  const label = audienceText(useI18n(s => s.lang))('change')
  const request = !thread && !ids.length ? changeRequest(text, people) : undefined
  const parsed = parseMentions(text, people)
  const chosen = [...new Set([...ids, ...parsed.ids])]
  const target = chosen.length === 1 ? byId.get(chosen[0]) : undefined
  const targeted = !!(chosen.length || parsed.unresolved.length)
  const asking = /^\/(?:status|进度|進度)[?？!！。]?$/i.test(parsed.body)
    || !thread && /^(?:进度|進度|进度如何|進度如何|汇报进度|回報進度|進捗)[?？!！。]?$/.test(parsed.body)
  const direct = request === undefined && target && eligible(target) && !parsed.unresolved.length && !asking
  const placeholder = thread && target ? t('room.followup', { name: target.name }) : t('room.compose')
  useLayoutEffect(() => {
    const box = textarea.current!
    if (expanded) { box.style.removeProperty('height'); return }
    // Size to the actual wrapped lines on embedded WebKit as well as Chromium.
    const size = () => {
      box.style.height = '0'
      box.style.height = box.scrollHeight + 'px'
    }
    size()
    let width = box.clientWidth
    const observer = new ResizeObserver(() => {
      if (width !== box.clientWidth) { width = box.clientWidth; size() }
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [text, expanded])
  function insert(value: string, close = '') {
    const box = textarea.current
    if (!box || disabled || busy) return false
    const next = insertRange(text, box.selectionStart, box.selectionEnd, value, close)
    if (!next) { warn(t('room.tooLong')); setPicker(undefined); return false }
    change({ ...draft, text: next.text })
    warn('')
    at(next.end)
    requestAnimationFrame(() => {
      if (!box.isConnected) return
      box.setSelectionRange(next.start, next.end)
      if (close || !matchMedia('(pointer:coarse)').matches) box.focus({ preventScroll: true })
      if (next.end === next.text.length) box.scrollTop = box.scrollHeight
    })
    return true
  }
  async function sendSticker(id: string) {
    if (disabled || busy) return false
    setBusy(true)
    warn('')
    try {
      post(await rooms.sticker(room, id))
      return true
    } catch (e) {
      warn(errText(e))
      setPicker(undefined)
      return false
    } finally { setBusy(false) }
  }
  function popup(kind: 'emoji' | 'fox' | 'keys') {
    expand(false)
    if (matchMedia('(pointer:coarse)').matches) textarea.current?.blur()
    setPicker(picker === kind ? undefined : kind)
  }
  function clearThread() {
    approval.current = ''
    warn('')
    change({ ids: [], text })
    textarea.current?.focus()
  }
  function type(next: string, position: number) {
    // A fresh leading mention starts a new conversation. Never forward the
    // quoted member's history to the new recipient, even on paste.
    const switching = thread && /^\s*[@＠]/u.test(next)
    if (switching) approval.current = ''
    change(switching ? { ids: [], text: next } : { ...draft, text: next })
    warn('')
    at(position)
    highlight(0)
    setPicker((!thread || switching) && /(?:^|\s)[@＠][^\s@＠，。！？、,!?;]*$/u.test(next.slice(0, position)) ? 'inline' : undefined)
  }
  function add(next: Person[]) {
    const selected = [...new Set([...ids, ...next.map(p => p.id)])]
    if (selected.length > 12) { warn(t('room.limit')); setPicker(undefined); return }
    const start = match && picker ? cursor - match[1].length - 1 : cursor
    at(start)
    change({ ids: selected, text: text.slice(0, start) + text.slice(cursor) })
    setPicker(undefined)
    warn('')
    requestAnimationFrame(() => {
      textarea.current?.focus()
      textarea.current?.setSelectionRange(start, start)
    })
  }
  function toggle(kind: 'leads' | 'all') {
    highlight(0)
    const heads = people.filter(p => p.leads)
    if (kind === 'leads' && heads.length === 1) return add(heads)
    setPicker(picker === kind ? undefined : kind)
  }
  useEffect(() => {
    if (!picker) return
    const outside = (e: PointerEvent) => {
      if (document.querySelector('.am-confirm')) return
      if (e.target instanceof Node && !shell.current?.contains(e.target)) setPicker(undefined)
    }
    const back = (e: Event) => { if (!e.defaultPrevented) { e.preventDefault(); setPicker(undefined) } }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      back(e)
      textarea.current?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('pointerdown', outside)
    window.addEventListener('phone:back', back)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('phone:back', back)
    }
  }, [picker])
  useEffect(() => {
    shell.current?.querySelector('[role=option][aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index, search, picker])
  async function ask(p: Person) {
    const request = {
      roomId: room, directoryRevision: revision, hostName: p.host.name, path: p.workspace.remotePath,
      cli: p.agent.command.trim(), member: { agentId: p.id, projectId: p.project.id, workspaceId: p.workspace.id,
        serverId: p.host.id, projectDocs: projectDocumentVersions(p), role: p.profile?.title ?? '' },
    }
    const fingerprint = JSON.stringify(request)
    if (!(await orch.config()).enabled) {
      if ((await changeOrchestration(true)).enabled) warn(t('room.enabled'))
      return
    }
    // The approval covers only uninterrupted follow-ups to the last sent
    // question, for this room and unchanged member, profile and destination.
    if (!thread || approval.current !== fingerprint + thread.runId) {
      const ok = await confirmAction({
        title: t('room.firstChat', { name: p.name }), message: t('room.firstDetail'),
        points: [
          [p.cli, p.host.name, p.project.name, p.workspace.name, p.workspace.remotePath].join(' · '),
          t('room.resources', { n: p.profile?.skillIds?.length ?? 0, k: p.profile?.memoryIds?.length ?? 0 }),
          ...(p.knowledge.length ? [t('room.included') + ' · ' + p.knowledge.map(knowledgeLabel).join('、')] : []),
          t('room.context'), t('room.approved'),
        ],
        confirmLabel: t('room.send'), tone: 'info',
      })
      if (!ok) return
    }
    const run = await rooms.chat({ ...request, goal: parsed.body, replyTo: thread })
    approval.current = fingerprint + run.id
    change({ text: '', ids: [p.id], thread: { agentId: p.id, runId: run.id, attempt: 1 } })
    expand(false)
    chat(run)
  }
  async function submit(asTask = false) {
    if (busy || disabled || !text.trim()) return
    setPicker(undefined)
    warn('')
    if (request !== undefined) return align(request)
    if (parsed.unresolved.length) return warn(t('room.unresolved') + ' · @' + parsed.unresolved.join(' @'))
    if (thread && (!target || target.id !== thread.agentId || asTask)) return warn(t('room.switch'))
    if (!asking && source && source.state !== 'ready') return
    if (chosen.some(id => !byId.has(id))) return warn(t('room.missing'))
    if (asking && !asTask) {
      progress(chosen)
      change(thread ? { ...draft, text: '' } : { ids: [], text: '' })
      return
    }
    if (chosen.length > 12) return warn(t('room.limit'))
    if (!parsed.body) return warn(t('room.goal'))
    if (thread && !direct) return warn(t('room.unavailableReply'))
    if (chosen.length && (asTask || !direct)) return review(chosen.map(id => byId.get(id)!), parsed.body)
    setBusy(true)
    try {
      if (direct && target) {
        await ask(target)
        return
      }
      const message = await rooms.post(room, text.trim())
      post(message)
      change({ ids: [], text: '' })
      expand(false)
    } catch (e) {
      const reason = errText(e)
      if (reason.includes('another team is active')) warn(t('room.busy'))
      else if (reason.includes('the quoted reply is unavailable')) warn(t('room.unavailableReply'))
      else warn(reason)
    } finally {
      setBusy(false)
      requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true }))
    }
  }
  return <div className="rw-compose" data-panel={expressions} ref={shell}>
    {error && <p role="alert">{error}</p>}
    <div className="rw-box" aria-busy={busy} data-expanded={expanded}>
       {mentions && <div className="rw-picker" role="listbox" id="room-picks" aria-label={t('room.mention')}>
        <div className="rw-row"><small>{t(picker === 'leads' ? 'room.leadPick' : 'room.mention')}</small>
          {picker === 'all' && people.length > 1 && people.length <= 12 &&
            <button className="rw-link" onClick={() => add(people)}><Users size={14}/>{t('room.allMembers')}</button>}
          <button className="rw-icon" aria-label={t('common.close')} onClick={() => setPicker(undefined)}><X /></button>
        </div>
        {picker !== 'leads' && !thread && !ids.length && people.length > 1 &&
          (picker === 'all' || text.trim() === '@' || request !== undefined) &&
          <button className="rw-option rw-align" onClick={() => {
            setPicker(undefined)
            align(request ?? text.trim().replace(/^[@＠]$/, ''))
          }}><Users size={18}/><strong>{label}</strong></button>}
        {list.map((p, i) => <button role="option" key={p.id} id={'room-option-' + i} aria-selected={index === i}
          className="rw-option" onClick={() => add([p])}>
          <Avatar person={p} size={30}/><span className="rw-meta"><strong>{p.name}</strong>
            <small>{[employeeCode(p.agent.employeeNo), p.profile?.title, p.department, p.project.name, p.host.name, p.cli].filter(Boolean).join(' · ')}</small></span>
          {p.leads && <Crown size={15}/>} {index === i && <CornerDownLeft size={15}/>}
        </button>)}
        {!list.length && <p className="rw-note">{t(picker === 'leads' ? 'room.noLead' : 'room.noMatch')}
          {picker === 'leads' && <button className="rw-link" onClick={() => { setPicker(undefined); configure() }}>{t('room.settings')}</button>}</p>}
      </div>}
      {thread && source && <div className="rw-continuation">
        <Reply size={15} />
        <div className="rw-meta">
          <strong>{t('room.followLabel', { name: byId.get(thread.agentId)?.name || t('room.missing') })} · {t('room.talk')}</strong>
          <small>{source.state === 'ready' ? source.text : t(source.state === 'waiting' ? 'room.replying' : 'room.unavailableReply')}</small>
        </div>
        <button className="rw-icon rw-clear-reply" disabled={busy} title={t('room.endChat')} aria-label={t('room.endChat')}
          onClick={clearThread}><X /></button>
      </div>}
      {!thread && ids.length > 0 && <div className="rw-picks">
        {ids.map(id => <button key={id} disabled={busy} title={t('room.remove')} onClick={() => { change({ text, ids: ids.filter(i => i !== id) }); warn('') }}>
          @{byId.get(id)?.name || t('room.missing')} <X size={13} />
        </button>)}
        {reports.length > 0 && <button disabled={busy} onClick={() => add(reports)}><UserPlus size={14} />{t('room.invite')} · {reports.length}</button>}
      </div>}
      {formatting && <div className="rw-format-bar">
        {formats.map(([key, marker, Icon]) => <button className="rw-icon" key={key} disabled={disabled || busy}
          aria-label={t(`room.${key}`)} title={t(`room.${key}`)} onMouseDown={e => e.preventDefault()}
          onClick={() => insert(marker, marker)}><Icon/></button>)}
        <button className="rw-icon" aria-label={t('common.close')} onClick={() => format(false)}><X/></button>
      </div>}
      <div className="rw-entry">
      <textarea ref={textarea} rows={1} disabled={disabled || busy} placeholder={placeholder} aria-label={placeholder}
        aria-autocomplete="list" aria-controls={mentions ? 'room-picks' : undefined}
        aria-activedescendant={mentions && list[index] ? 'room-option-' + index : undefined}
        onPointerDown={() => setPicker(undefined)} onSelect={e => at(e.currentTarget.selectionStart)}
        value={text} maxLength={4000} onChange={e => type(e.target.value, e.target.selectionStart)}
        onKeyDown={e => {
          // WebKit can clear isComposing on the Enter that accepts an IME candidate.
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          if (picker && e.key === 'Escape') { e.preventDefault(); setPicker(undefined); return }
          if (expanded && e.key === 'Escape') { e.preventDefault(); expand(false); return }
          if (thread && e.key === 'Escape') { e.preventDefault(); clearThread(); return }
          if (e.ctrlKey || e.metaKey) {
            const marker = ({ b: '**', i: '*', e: '\x60' } as Record<string, string>)[e.key.toLowerCase()]
            if (marker && !e.shiftKey) { e.preventDefault(); setPicker(undefined); insert(marker, marker); return }
          }
          if (mentions && list.length && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault()
            highlight(i => (i + (e.key === 'ArrowUp' ? -1 : 1) + list.length) % list.length)
            return
          }
          if (mentions && list[index] && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
            if (picker === 'inline' && list.length > 1 && !index && e.key === 'Enter' && parsed.unresolved.length) {
              e.preventDefault()
              warn(t('room.unresolved'))
              return
            }
            e.preventDefault(); add([list[index]]); return
          }
          if (e.key === 'Enter' && !e.shiftKey && (e.ctrlKey || e.metaKey || (!ctrl && !matchMedia('(pointer:coarse)').matches))) {
            e.preventDefault()
            void submit()
          }
        }} />
        <button className="rw-icon rw-expand-input" title={t(expanded ? 'room.shrinkInput' : 'room.expandInput')}
          aria-label={t(expanded ? 'room.shrinkInput' : 'room.expandInput')} aria-expanded={expanded}
          onClick={() => { expand(!expanded); setPicker(undefined); textarea.current?.focus({ preventScroll: true }) }}>
          {expanded ? <Minimize2/> : <Maximize2/>}
        </button>
      </div>
      <div className="rw-compose-bar">
        <button className="rw-icon rw-emoji-toggle" title={t('room.expressions')} aria-label={t('room.expressions')}
          aria-expanded={picker === 'emoji'} aria-controls={expressions ? 'room-expressions' : undefined}
          disabled={busy || disabled} onClick={() => popup('emoji')}><Smile/></button>
        <button className="rw-icon rw-sticker-toggle" title={t('room.sticker')} aria-label={t('room.sticker')}
          aria-expanded={picker === 'fox'} disabled={busy || disabled} onClick={() => popup('fox')}><Sticker/></button>
        <button className="rw-icon rw-style-toggle" title={t('room.style')} aria-label={t('room.style')}
          aria-pressed={formatting} onClick={() => { format(!formatting); setPicker(undefined) }}><Type/></button>
        {!thread && <>
          <button disabled={busy} className="rw-icon" aria-label={t('room.mention')} title={t('room.mention')} onClick={() => toggle('all')}><AtSign/></button>
          <button disabled={busy} className="rw-link rw-lead" onClick={() => toggle('leads')} title={t('room.leadPick')}
            aria-label={t('room.leadPick')}><Crown/><span>@{t('room.leader')}</span><ChevronDown/></button>
        </>}
        <i className="rw-compose-divider"/>
        <button disabled={busy} className="rw-link rw-summary-toggle" title={t('room.summary')} aria-label={t('room.summary')}
          onClick={() => { setPicker(undefined); progress(chosen) }}><ChartNoAxesColumn/><span>{t('room.summary')}</span></button>
        {direct && !thread && <button className="rw-link rw-as-task" title={t('room.plan')} aria-label={t('room.plan')}
          disabled={disabled || busy || !parsed.body} onClick={() => void submit(true)}><ListChecks/><span>{t('room.plan')}</span></button>}
        <div className="rw-send-as">
          {text.length >= 3600 ? <small>{text.length}/4000</small> :
            request !== undefined ? <small title={label}>{label}</small> :
            !thread && <small title={t(direct ? 'room.talk' : !targeted ? 'room.note' : 'room.readonly')}>
              {direct ? t('room.talk') : !targeted ? t('room.local') : ''}
            </small>}
        </div>
        <div className="rw-send-group">
          <button className="rw-btn rw-primary"
            title={t(ctrl ? 'room.ctrlSend' : 'room.enterSend')}
            aria-label={t(asking ? 'room.summary' : targeted && !direct ? 'room.next' : 'room.send')}
            disabled={disabled || busy || !text.trim() || !!(!asking && source && source.state !== 'ready')} onClick={() => void submit()}>
            <span>{t(asking ? 'room.summary' : targeted && !direct ? 'room.next' : 'room.send')}</span>
            <SendHorizontal className="rw-send-plane"/><ArrowUp className="rw-send-up"/>
          </button>
          <button className="rw-send-keys" onClick={() => popup('keys')} aria-expanded={picker === 'keys'}
            title={t('room.sendKeys')} aria-label={t('room.sendKeys')}><ChevronDown size={14}/></button>
        </div>
        {picker === 'keys' && <div className="rw-key-menu" role="group" aria-label={t('room.sendKeys')}>
          {[false, true].map(v => <button key={String(v)} aria-pressed={ctrl === v} onClick={() => {
            requireCtrl(v)
            try { localStorage.setItem(sendKeys, v ? 'ctrl' : 'enter') } catch { /* session only */ }
            setPicker(undefined)
            textarea.current?.focus()
          }}><span>{t(v ? 'room.ctrlSend' : 'room.enterSend')}</span>{ctrl === v && <Check size={15}/>}</button>)}
        </div>}
      </div>
    </div>
    {expressions && <ExpressionPanel key={picker} initial={picker} insert={value => insert(value)}
      send={sendSticker} close={() => setPicker(undefined)}/>}
  </div>
}
