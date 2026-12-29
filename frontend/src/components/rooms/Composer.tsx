import { Sparkles, SquareCode, Paperclip } from 'lucide-react'
import { setupRequest } from '../../lib/setupRequest'
import { ProjectNotice } from './ProjectCard'
import type { Draft } from './chatSession'
import type { BossControl } from './useBoss'
import { useBossText } from './bossText'
import { rolePreset } from '../../lib/itRoles'
import type { CloudAccount } from '../../lib/cloudAccounts'
import { useDeliveryText } from './deliveryText'
import { CloudUpload, ArrowUp, AtSign, Bold, CaseSensitive, ChartNoAxesColumn, Check, ChevronDown, Code, CornerDownLeft, Crown, Italic,
  ListChecks, LoaderCircle, Maximize2, Minimize2, Reply, Search, Send, Smile, Sticker, Strikethrough, UserPlus, Users, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyEvent } from 'react'
import { Tooltip } from '../Tooltip'
import { BrandIcon } from '../BrandIcon'
import { employeeCode } from '../../lib/staff'
import { errText, orch, rooms } from '../../lib/api'
import { LookupChoice } from './FileAccess'
import { fileApproval, knowledgeLabel, matchesMention, parseMentions, projectDocumentVersions, type Person, type RoomMessage } from '../../lib/rooms'
import { changeRequest } from '../../lib/changeReview'
import { audienceText } from './changeAudienceText'
import { replyState } from '../../lib/conversation'
import { eligible, workflowFailure, type TeamRun } from '../../lib/team'
import { changeOrchestration } from '../../lib/teamControl'
import { confirmAction } from '../../store/useConfirm'
import { useI18n, useT } from '../../store/useI18n'
import { Avatar } from './RoomParts'
import { ExpressionPanel } from './ExpressionPanel'
import { codeAt, codeSpans, wrapCodeBlock } from '../../lib/chatCode'
import { DraftCode } from './DraftCode'
import { ChatFileTray } from './ChatFileTray'
import { useChatFileText } from './chatFileText'
import { useChatDraftFiles } from './useChatDraftFiles'
import { insertRange } from '../../lib/expressions'

const formats = [
  ['bold', '**', Bold], ['italic', '*', Italic], ['strike', '~~', Strikethrough], ['code', '\x60', Code],
] as const
type Picker = 'all' | 'leads' | 'inline' | 'emoji' | 'fox' | 'keys'
const sendKeys = 'agentmux.room.sendKeys'

export function Composer({ simple,boss,deliver, cloudStaff, room, people, revision, runs, chat, change, review, align, post, progress, disabled, configure, busy: channelBusy, setBusy }: {
  deliver: (goal: string, account?: string) => void
  simple:boolean
  boss:BossControl
  cloudStaff: CloudAccount[]
  align: (goal: string) => void
  busy: boolean; setBusy: (value: boolean) => void
  revision: number; runs: Map<string, TeamRun>; chat: (run: TeamRun) => void
  room: string; people: Person[]; change: (next: Draft) => void; review: (p: Person[], text: string) => void
  post: (message: RoomMessage) => void; progress: (ids: string[]) => void; disabled: boolean; configure: () => void
}) {
  const draft = useSyncExternalStore(boss.session.subscribe, boss.session.draft)
  const busy = channelBusy || !!draft.uploading
  const attached = !!draft.files?.length
  const ft = useChatFileText()
  const t = useT()
  const [error, warn] = useState('')
  const [picker, setPicker] = useState<Picker>()
  const mentions = picker === 'all' || picker === 'leads' || picker === 'inline'
  const expressions = picker === 'emoji' || picker === 'fox'
  const [lookupFor, setLookupFor] = useState('')
  const [expanded, expand] = useState(false)
  const [formatting, format] = useState(false)
  const [ctrl, requireCtrl] = useState(() => {
    try { return localStorage.getItem(sendKeys) === 'ctrl' } catch { return false }
  })
  const [query, find] = useState('')
  const [index, highlight] = useState(0)
  const [cursor, at] = useState(0)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const shell = useRef<HTMLDivElement>(null)
  const approval = useRef('')
  const { ids, text, thread } = draft
  const hasBlock = /\x60{3}/.test(text)
  const source = thread && replyState(thread, runs.get(thread.runId))
  const match = text.slice(0, cursor).match(/(?:^|\s)[@＠]([^\s@＠\x60，。！？、,!?;]*)$/u)
  const byId = new Map(people.map(p => [p.id, p]))
  const search = picker === 'inline' ? match?.[1] ?? '' : query
  const pool = picker === 'leads' ? people.filter(p => p.leads) : people
  const list = mentions ? matchesMention(pool, search).filter(p => !ids.includes(p.id)) : []
  const dl = useDeliveryText()
  const canDeliver = !attached && !thread && !ids.length
  const clouds = canDeliver && mentions && picker !== 'leads'
    ? cloudStaff.filter(a => a.name.toLowerCase().includes(search.trim().toLowerCase())) : []
  const lang=useI18n(s=>s.lang)
  const bt=useBossText()
  const bots = canDeliver && mentions && picker !== 'leads' ? boss.people.filter(p=>
    (p.name+' '+rolePreset(p.role,lang).title).toLowerCase().includes(search.trim().toLowerCase())) : []
  const optionCount = clouds.length + list.length + bots.length
  function botPick(name:string) {
    if (disabled || busy) return
    const goal=match&&picker==='inline'?text.slice(0,cursor-match[1].length-1)+text.slice(cursor):text
    setPicker(undefined)
    boss.local(false)
    change({ids:[],chatId:boss.people.find(p=>p.name===name)?.id,text:'@'+name+' '+goal.trim()})
    requestAnimationFrame(()=>textarea.current?.focus())
  }
  function cloudPick(account: CloudAccount) {
    if (disabled || busy) return
    setPicker(undefined)
    const goal = match && picker === 'inline' ? text.slice(0,cursor-match[1].length-1)+text.slice(cursor) : text
    deliver(goal.trim(),account.id)
  }
  const reports = people.filter(p => p.profile?.managerId && ids.includes(p.profile.managerId) && !ids.includes(p.id))
  const label = audienceText(useI18n(s => s.lang))('change')
  const request = canDeliver ? changeRequest(text, people) : undefined
  const parsed = parseMentions(text, people)
  const chosen = [...new Set([...ids, ...parsed.ids])]
  const target = chosen.length === 1 ? byId.get(chosen[0]) : undefined
  const address=text.trim().match(/^[@＠]([^\s，,:：]+)(?:[\s，,:：]+|$)/u)
  const peer=canDeliver && address ? boss.people.find(p=>p.name.toLowerCase()===address[1].toLowerCase()):undefined
  const ambiguous=peer && (chosen.length>0 || cloudStaff.some(a=>a.name.toLowerCase()===peer.name.toLowerCase()))
  const targeted = !attached && !peer && !!(chosen.length || parsed.unresolved.length)
  const speak=canDeliver && !targeted && !ambiguous && boss.enabled && request===undefined
  const first=!people.length && !cloudStaff.length && !boss.state?.enabled && !boss.note
  const question=peer&&address?text.trim().slice(address[0].length).trim():text.trim()
  const botText = draft.quote ? '> ' + draft.quote.by + ' · ' + draft.quote.excerpt + '\n' + question : question
  const plan=speak && !peer && !draft.quote && !draft.chatId ? boss.armed : undefined
  const matches=!!plan && setupRequest(botText)
  const willStart=matches && plan?.id===draft.setupId && !draft.discussOnly
  const asking = !attached && (/^\/(?:status|进度|進度)[?？!！。]?$/i.test(parsed.body)
    || !speak && !thread && /^(?:进度|進度|进度如何|進度如何|汇报进度|回報進度|進捗)[?？!！。]?$/.test(parsed.body))
  const direct = !attached && request === undefined && target && eligible(target) && !parsed.unresolved.length && !asking
  const blocked = !!boss.pending || !!boss.failed && !boss.failed.restored
  const addressed = !!(thread || draft.quote || draft.chatId || address || chosen.length || parsed.unresolved.length)
  const files = useChatDraftFiles({
    room, revision, session:boss.session, draft, disabled:disabled || busy || blocked, addressed, textarea,
    close:() => setPicker(undefined), warn, post:message => { post(message); expand(false) },
    replace:(next, remaining) => applyEdit(next, true, remaining),
  })
  const canSend = !blocked && !disabled && !busy && (attached ? !addressed : !!text.trim()) && (!source || asking || source.state === 'ready')
  const shortcut = t(ctrl || codeAt(text,cursor) === 'block' ? 'room.ctrlSend' : 'room.enterSend')
  const placeholder = attached ? ft('caption') : thread && target ? t('room.followup', { name: target.name }) : speak||first ? bt('placeholder') : t('room.compose')
  useLayoutEffect(() => {
    const box = textarea.current!
    if (expanded) { box.style.removeProperty('height'); return }
    // Modern WebViews can measure wrapping in the normal layout pass. The
    // old reset/read/write sequence forced two layouts for every keystroke.
    if (CSS.supports('field-sizing','content')) return
    const size = () => {
      // Older WebKit: leave short, already fitting messages alone.
      if (!box.style.height && box.scrollHeight <= box.clientHeight) return
      box.style.removeProperty('height')
      if (box.scrollHeight > box.clientHeight) box.style.height = box.scrollHeight + 'px'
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
    return applyEdit(next, !!close)
  }
  function block() {
    const box = textarea.current
    if (!box || disabled || busy) return
    setPicker(undefined)
    const next = wrapCodeBlock(text, box.selectionStart, box.selectionEnd)
    if (!next) return warn(t('room.tooLong'))
    applyEdit(next, true)
  }
  function applyEdit(next: {text: string; start: number; end: number}, focus: boolean, remaining = draft.files) {
    const box = textarea.current
    if (!box || disabled || busy) return false
    change({...edited(next.text), files:remaining})
    warn('')
    at(next.end)
    requestAnimationFrame(() => {
      if (!box.isConnected) return
      box.setSelectionRange(next.start, next.end)
      if (focus || !matchMedia('(pointer:coarse)').matches) box.focus({ preventScroll: true })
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
  function navigateMembers(e: ReactKeyEvent) {
    if (!mentions || !optionCount || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return false
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      highlight(i => (i + (e.key === 'ArrowUp' ? -1 : 1) + optionCount) % optionCount)
      return true
    }
    if (index < optionCount && (e.key === 'Enter' || (picker === 'inline' && e.key === 'Tab')) && !e.shiftKey) {
      e.preventDefault()
      if (picker === 'inline' && optionCount > 1 && !index && e.key === 'Enter' && parsed.unresolved.length) {
        warn(t('room.unresolved'))
      } else if (list[index]) add([list[index]])
      else if(clouds[index-list.length]) cloudPick(clouds[index-list.length])
      else botPick(bots[index-list.length-clouds.length].name)
      return true
    }
    return false
  }
  function clearThread() {
    approval.current = ''
    warn('')
    change({ ids: [], text })
    textarea.current?.focus()
  }
  function edited(next:string):Draft {
    const mention=(value:string)=>value.trim().match(/^[@＠]([^\s，,:：]+)/u)?.[1]?.toLowerCase()
    const who = mention(next)
    const person = who && boss.people.find(p=>p.name.toLowerCase()===who)
    const destination = draft.text.trim() ? draft.destination : undefined
    return {...draft,text:next,uploadError:undefined,
      setupId:!next.trim() ? undefined : draft.text.trim() ? draft.setupId : boss.armed?.id,
      discussOnly:!!next.trim() && draft.discussOnly,
      destination:next.trim() ? (destination ?? (boss.state ? boss.destination : undefined)) : undefined,
      chatId:who===mention(text) && draft.chatId ? draft.chatId : person ? person.id : undefined}
  }
  function type(next: string, position: number) {
    // A fresh leading mention starts a new conversation. Never forward the
    // quoted member's history to the new recipient, even on paste.
    const switching = thread && /^\s*[@＠]/u.test(next)
    if (switching) approval.current = ''
    change(switching ? { ids: [], text: next } : edited(next))
    warn('')
    at(position)
    highlight(0)
    setPicker(!attached && (!thread || switching) && !codeAt(next,position) && /(?:^|\s)[@＠][^\s@＠\x60，。！？、,!?;]*$/u.test(next.slice(0, position)) ? 'inline' : undefined)
  }
  function add(next: Person[]) {
    const selected = [...new Set([...ids, ...next.map(p => p.id)])]
    if (selected.length > 12) { warn(t('room.limit')); setPicker(undefined); return }
    const start = match && mentions ? cursor - match[1].length - 1 : cursor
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
    find('')
    expand(false)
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
      cli: p.agent.command.trim(), member: { agentId: p.id, ...fileApproval(p, p.id === lookupFor), projectId: p.project.id, workspaceId: p.workspace.id,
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
          t('room.resources', { n: (p.profile?.skillIds?.length ?? 0) + Number(!!p.roleSkill), k: p.profile?.memoryIds?.length ?? 0 }),
          ...(p.files.length ? [t('room.fileAccess', { n: p.files.length }) + ' · ' + p.files.map(f => f.name + ' · v' + f.version).join('、'),
            ...(request.member.lookup ? [t('room.lookupCost', { n: 1 })] : [t('room.autoFind')])] : []),
          ...(p.roleSkill ? ['Skill · ' + p.roleSkill] : []),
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
    if (busy || blocked || disabled || !attached && !text.trim()) return
    setPicker(undefined)
    warn('')
    if (attached) return files.send()
    if(ambiguous || draft.chatId && draft.chatId!==peer?.id)return warn(bt('conflict'))
    if(draft.quote && (!speak || draft.quote.target!==(peer?.id??'assistant')))return warn(bt('conflict'))
    if(peer && !question)return warn(t('room.goal'))
    if(speak && botText.length>4000)return warn(t('room.tooLong'))
    if(speak && !asTask && !asking) {
      if (draft.destination && draft.destination !== boss.destination) {
        const ok = await confirmAction({ title:bt('routeChanged'), message:bt('confirmRoute'),
          points:[[peer?.name || bt('title'),boss.source?.name,boss.state?.model].filter(Boolean).join(' · ')],
          confirmLabel:t('room.send'), tone:'info' })
        if (!ok || draft !== boss.session.draft() || !textarea.current?.isConnected) return
      }
      if (boss.failed?.restored) boss.session.clear()
      void boss.speak(peer,botText,willStart?plan?.id:undefined)
      expand(false)
      if (!matchMedia('(pointer:coarse)').matches) textarea.current?.focus({ preventScroll:true })
      return
    }
    if (canDeliver && !chosen.length && /^[@＠]/u.test(text.trim())) {
      const line = text.trim().slice(1)
      const found = cloudStaff.filter(a => line.toLowerCase().startsWith(a.name.toLowerCase()) &&
        (!line[a.name.length] || /[\s，,:：]/u.test(line[a.name.length])))
      if (found.length === 1) {
        const account = found[0]
        return deliver(line.slice(account.name.length).replace(/^[\s，,:：]+/u, ''), account.id)
      }
    }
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
      if (!boss.note && (boss.state?.unavailable || !boss.state || first && !codeSpans(text).some(code => code.closed))) {
        boss.show(true);return
      }
      const message = await rooms.post(room, text.trim())
      post(message)
      change({ ids: [], text: '' })
      expand(false)
    } catch (e) {
      const reason = errText(e)
      if (reason.includes('another team is active')) warn(t('room.busy'))
      else if (reason.includes('the quoted reply is unavailable')) warn(t('room.unavailableReply'))
      else warn(workflowFailure(reason, t))
    } finally {
      setBusy(false)
      requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true }))
    }
  }
  return <div className="rw-compose" data-panel={expressions} ref={shell}>
    {canDeliver && !targeted && !asking && !request && (boss.state?.enabled || boss.state?.unavailable) && <div className="ba-flag">
      <button className="ba-toggle" disabled={busy} onClick={()=>boss.show(true)}>
        {boss.enabled && boss.source ? <BrandIcon brand={boss.source.provider} size={15} fallback={Sparkles}/> : <Sparkles size={14}/>}
        <span>{boss.enabled ? [peer?.name||bt('title'),boss.source?.name].filter(Boolean).join(' · ') : boss.note?bt('note'):bt('connect')}</span>
      </button>

      {boss.state?.enabled && (!peer || boss.note) && !boss.pending && <button className="ba-note" disabled={busy} title={bt('local')} onClick={()=>{ boss.local(!boss.note); change({...draft,destination:undefined}) }}>
        {boss.note ? bt('title') : bt('note')}
      </button>}
    </div>}
    {plan && (!text.trim() || matches) && !boss.pending && <ProjectNotice state={plan} matches={matches} willStart={willStart}
      toggle={()=>change({...draft,setupId:plan.id,discussOnly:willStart})}/>}
    {boss.failed && <div className="mx-send-error" role="alert">
      <div><strong>{boss.failed.error}</strong>
        {!boss.failed.restored && <p>{boss.failed.draft.text}</p>}
      </div>
      {!boss.failed.restored && <button className="rw-link" onClick={()=>{
        if (attached || draft.text || draft.ids.length || draft.thread) return warn(bt('keepDraft'))
        change(boss.failed!.draft)
        boss.session.clear()
        textarea.current?.focus()
      }}>{bt('restore')}</button>}
      <button className="rw-icon" aria-label={t('common.close')} onClick={boss.session.clear}><X size={16}/></button>
    </div>}
    {draft.quote && <div className="mx-quote-preview">
      <Reply size={15}/><strong>{draft.quote.by}</strong>
      <span title={draft.quote.excerpt}>{draft.quote.excerpt}</span>
      <button className="rw-icon" aria-label={t('common.close')} onClick={()=>change({...draft,quote:undefined})}><X size={16}/></button>
    </div>}
    {(error || draft.uploadError || attached && addressed) && <p role="alert">{error || draft.uploadError || ft('conflict')}</p>}
    {target && !attached && !asking && !request && <LookupChoice people={[target]} selected={lookupFor === target.id} compact
      change={yes => setLookupFor(yes ? target.id : '')} disabled={disabled || busy}/>}
    <div className="rw-box" {...files.events} aria-busy={busy} data-expanded={expanded}>
      {files.dragging && <div className="rw-file-drop"><Paperclip size={20}/>{ft('drop')}</div>}
      {mentions && <section className="rw-picker">
        <div className="rw-row">
          <small>{t(picker === 'leads' ? 'room.leadPick' : 'room.mention')}</small>
          {picker === 'all' && !query && people.length > 1 && people.length <= 12 &&
            <button className="rw-link" onClick={() => add(people)}><Users size={14}/>{t('room.allMembers')}</button>}
          <button className="rw-icon" aria-label={t('common.close')} onClick={() => setPicker(undefined)}><X /></button>
        </div>
        {picker !== 'inline' && <label className="rw-search-field">
          <Search size={15}/>
          <input role="combobox" aria-expanded="true" aria-controls="room-picks" aria-autocomplete="list"
            autoFocus={!matchMedia('(pointer:coarse)').matches} value={query} placeholder={t('room.search')}
            aria-label={t('room.search')} aria-activedescendant={index < optionCount ? 'room-option-' + index : undefined}
            onChange={e => { find(e.target.value); highlight(0) }} onKeyDown={navigateMembers}/>
          {query && <button onClick={() => { find(''); highlight(0) }} aria-label={t('overview.clear')}><X size={15}/></button>}
        </label>}
        <div className="rw-member-options">
          {picker !== 'leads' && !thread && !ids.length && people.length > 1 &&
            (picker === 'all' ? !query : text.trim() === '@' || request !== undefined) &&
            <button className="rw-option rw-align" onClick={() => {
              setPicker(undefined)
              align(request ?? text.trim().replace(/^[@＠]$/, ''))
            }}><span><Users size={17}/></span><strong>{label}</strong></button>}
          <div role="listbox" id="room-picks" aria-label={t('room.mention')}>
            {list.map((p, i) => <button role="option" key={p.id} id={'room-option-' + i} aria-selected={index === i}
              className="rw-option" onClick={() => add([p])}>
              <Avatar person={p} size={34}/>
              <span className="rw-meta">
                <span className="rw-suggest-name">
                  <strong>{p.name}</strong>
                  {p.leads && <Crown size={14}/>}
                  <small>{employeeCode(p.agent.employeeNo)}</small>
                </span>
                <small>{[p.profile?.title, p.department, p.cli, p.host.name, p.project.name].filter(Boolean).join(' · ')}</small>
              </span>
              {index === i && <CornerDownLeft size={15}/>}
            </button>)}
            {clouds.map((a, offset) => <button role="option" key={a.id} id={'room-option-' + (list.length+offset)}
              aria-selected={index === list.length+offset} className="rw-option rw-cloud-option" onClick={() => cloudPick(a)}>
              <span className="ba-cloud-mark"><BrandIcon brand={a.provider} size={21} fallback={CloudUpload}/></span>
              <span className="rw-meta"><strong>{a.name}</strong>
                <small>{dl('title')} · {a.provider} · {a.repository || a.label}</small></span>
              {index === list.length+offset && <CornerDownLeft size={15}/>}
            </button>)}
            {bots.map((p,n)=>{
              const pos=list.length+clouds.length+n
              return <button key={p.id} role="option" id={'room-option-'+pos} className="rw-option ba-option" aria-selected={index===pos} onClick={()=>botPick(p.name)}>
                <Avatar person={p} size={34}/><span className="rw-meta"><strong>{p.name}</strong><small>{rolePreset(p.role,lang).title} · {bt('staff')}</small></span>
                {index===pos && <CornerDownLeft size={15}/>}
              </button>
            })}
          </div>
          {!optionCount && <p className="rw-note">{t(picker === 'leads' && !query ? 'room.noLead' : 'room.noMatch')}
            {picker === 'leads' && !query && <button className="rw-link" onClick={() => { setPicker(undefined); configure() }}>{t('room.settings')}</button>}</p>}
        </div>
      </section>}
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
        {ids.map(id => {
          const p = byId.get(id)
          return <button key={id} disabled={busy} title={t('room.remove')} onClick={() => { change({ text, ids: ids.filter(i => i !== id) }); warn('') }}>
            {p && <Avatar person={p} size={21}/>}<span>@{p?.name || t('room.missing')}</span><X size={13} />
          </button>
        })}
        {reports.length > 0 && <button disabled={busy} onClick={() => add(reports)}><UserPlus size={14} />{t('room.invite')} · {reports.length}</button>}
      </div>}
      {formatting && <div className="rw-format-bar">
        {formats.map(([key, marker, Icon]) => <button className="rw-icon" key={key} disabled={disabled || busy}
          aria-label={t(`room.${key}`)} title={t(`room.${key}`)} onMouseDown={e => e.preventDefault()}
          onClick={() => insert(marker, marker)}><Icon/></button>)}
        <button className="rw-icon rw-format-block" aria-label={ft('block')} title={ft('block')} disabled={disabled || busy}
          onMouseDown={e => e.preventDefault()} onClick={block}><SquareCode/></button>
        <button className="rw-icon" aria-label={t('common.close')} onClick={() => format(false)}><X/></button>
      </div>}
      {attached && <ChatFileTray files={files.files} disabled={busy || disabled} sending={!!draft.uploading}
        remove={files.remove} convert={files.convert}/>}
      <div className="rw-entry" data-block={hasBlock}>
      {hasBlock && <DraftCode textarea={textarea} text={text}/>}
      <textarea ref={textarea} spellCheck={hasBlock ? false : undefined} autoCapitalize={hasBlock ? 'off' : undefined}
        autoCorrect={hasBlock ? 'off' : undefined} rows={1} disabled={disabled || busy} placeholder={placeholder} aria-label={placeholder}
        aria-autocomplete="list" aria-controls={picker === 'inline' ? 'room-picks' : undefined}
        aria-activedescendant={picker === 'inline' && index < optionCount ? 'room-option-' + index : undefined}
        onPointerDown={() => setPicker(undefined)} onSelect={e => at(e.currentTarget.selectionStart)}
        value={text} maxLength={4000} onChange={e => type(e.target.value, e.target.selectionStart)}
        onKeyDown={e => {
          // WebKit can clear isComposing on the Enter that accepts an IME candidate.
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          if (picker && e.key === 'Escape') { e.preventDefault(); setPicker(undefined); return }
          if (expanded && e.key === 'Escape') { e.preventDefault(); expand(false); return }
          if (draft.quote && e.key === 'Escape') { e.preventDefault(); change({...draft,quote:undefined}); return }
          if (thread && e.key === 'Escape') { e.preventDefault(); clearThread(); return }
          if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'e') {
            e.preventDefault()
            block()
            return
          }
          if (!e.ctrlKey && !e.metaKey && !e.altKey && codeAt(text,e.currentTarget.selectionStart) === 'block') {
            if (e.key === 'Enter') return
            if (e.key === 'Tab' && !e.shiftKey && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
              e.preventDefault()
              insert('  ')
              return
            }
          }
          if (e.ctrlKey || e.metaKey) {
            const marker = ({ b: '**', i: '*', e: '\x60' } as Record<string, string>)[e.key.toLowerCase()]
            if (marker && !e.shiftKey) { e.preventDefault(); setPicker(undefined); insert(marker, marker); return }
          }
          if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return }
          if (navigateMembers(e)) return
          if (e.key === 'Enter' && !e.shiftKey && (e.ctrlKey || e.metaKey || (!ctrl && !matchMedia('(pointer:coarse)').matches))) {
            e.preventDefault()
            void submit()
          }
        }} />
        <Tooltip label={t(expanded ? 'room.shrinkInput' : 'room.expandInput')}>
          <button className="rw-icon rw-expand-input" aria-label={t(expanded ? 'room.shrinkInput' : 'room.expandInput')}
            aria-expanded={expanded} onClick={() => { expand(!expanded); setPicker(undefined); textarea.current?.focus({ preventScroll: true }) }}>
            {expanded ? <Minimize2/> : <Maximize2/>}
          </button>
        </Tooltip>
      </div>
      <input hidden type="file" className="rw-file-picker" multiple ref={files.picker} onChange={e => {
        const selected = Array.from(e.currentTarget.files ?? [])
        e.currentTarget.value = ''
        if (selected.length) files.add(selected)
      }}/>
      <div className="rw-compose-bar">
        <Tooltip label={t('room.style')}>
          <button className="rw-icon rw-style-toggle" aria-label={t('room.style')}
            aria-pressed={formatting} onClick={() => { format(!formatting); setPicker(undefined) }}><CaseSensitive/></button>
        </Tooltip>
        <Tooltip label={ft('block') + '  ·  Ctrl/⌘ ⇧ E'}>
          <button className="rw-icon rw-code-toggle" aria-label={ft('block')} disabled={disabled || busy}
            onMouseDown={e => e.preventDefault()} onClick={block}><SquareCode/></button>
        </Tooltip>
        <Tooltip label={ft('attach')}>
          <button className="rw-icon rw-file-toggle" aria-label={ft('attach')} disabled={disabled || busy || blocked}
            onClick={() => { setPicker(undefined); if (addressed) warn(ft('conflict')); else files.picker.current?.click() }}><Paperclip/></button>
        </Tooltip>
        <Tooltip label={t('room.expressions')}>
          <button className="rw-icon rw-emoji-toggle" aria-label={t('room.expressions')}
            aria-expanded={picker === 'emoji'} aria-controls={expressions ? 'room-expressions' : undefined}
            disabled={busy || disabled} onClick={() => popup('emoji')}><Smile/></button>
        </Tooltip>
        {!attached && !thread && <Tooltip label={t('room.mention')}>
          <button disabled={busy} className="rw-icon rw-mention-toggle" aria-label={t('room.mention')}
            aria-expanded={picker === 'all' || picker === 'inline'} onClick={() => toggle('all')}><AtSign/></button>
        </Tooltip>}
        <Tooltip label={t('room.sticker')}>
          <button className="rw-icon rw-sticker-toggle" aria-label={t('room.sticker')}
            aria-expanded={picker === 'fox'} disabled={busy || disabled} onClick={() => popup('fox')}><Sticker/></button>
        </Tooltip>
        {canDeliver && (!simple || !!cloudStaff.length) && <Tooltip label={dl('title')}>
          <button disabled={disabled || busy} className="rw-link rw-cloud-assign" aria-label={dl('title')}
            onClick={() => { setPicker(undefined); deliver(text.trim()) }}><CloudUpload/><span>{dl('title')}</span></button>
        </Tooltip>}
        {!first && <i className="rw-compose-divider"/>}
        {!attached && !thread && !!people.length && <Tooltip label={t('room.leadPick')}>
          <button disabled={busy} className="rw-link rw-lead" onClick={() => toggle('leads')} aria-expanded={picker === 'leads'}
            aria-label={t('room.leadPick')}><Crown/><span>@{t('room.leader')}</span><ChevronDown/></button>
        </Tooltip>}
        {!first && <Tooltip label={t('room.summary')}>
          <button disabled={busy} className="rw-link rw-summary-toggle" aria-label={t('room.summary')}
            onClick={() => { setPicker(undefined); progress(chosen) }}><ChartNoAxesColumn/><span>{t('room.summary')}</span></button>
        </Tooltip>}
        {direct && !thread && <button className="rw-link rw-as-task" title={t('room.plan')} aria-label={t('room.plan')}
          disabled={disabled || busy || !parsed.body} onClick={() => void submit(true)}><ListChecks/><span>{t('room.plan')}</span></button>}
        <div className="rw-send-as">
          {attached ? null : !text && !thread && !ids.length ? <small className="rw-shortcut">{shortcut}</small> :
            text.length >= 3600 ? <small>{text.length}/4000</small> :
            speak ? <small>{peer?'@'+peer.name:bt('title')}</small> :
            request !== undefined ? <small title={label}>{label}</small> :
            !thread && !!text.trim() && <small title={t(direct ? 'room.talk' : !targeted ? 'room.note' : 'room.readonly')}>
              {direct ? t('room.talk') : !targeted ? t('room.local') : ''}
            </small>}
        </div>
        <div className="rw-send-group" data-ready={canSend}>
          <button className="rw-btn rw-primary"
            title={shortcut}
            aria-label={t(asking ? 'room.summary' : targeted && !direct ? 'room.next' : 'room.send')}
            disabled={!canSend} onClick={() => void submit()}>
            <span>{t(asking ? 'room.summary' : targeted && !direct ? 'room.next' : 'room.send')}</span>
            {busy || boss.pending ? <LoaderCircle className="rw-sending"/> : <><Send className="rw-send-plane"/><ArrowUp className="rw-send-up"/></>}
          </button>
          <button className="rw-send-keys" onClick={() => popup('keys')} aria-expanded={picker === 'keys'}
            title={t('room.sendKeys')} aria-label={t('room.sendKeys')}><ChevronDown size={14}/></button>
        </div>
        {picker === 'keys' && <div className="rw-key-menu" role="group" aria-label={t('room.sendKeys')}>
          <small>{t('room.sendKeys')}</small>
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
