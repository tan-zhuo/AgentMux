import { BrandIcon } from '../BrandIcon'
import { FolderGit2, Sparkles } from 'lucide-react'
import { useBoss } from './useBoss'
import { BossSettings } from './Boss'
import { useBossText } from './bossText'
import type { Delivery } from '../../lib/delivery'
import { EnterProject, OpenSetup, ReviewLaunch } from './reviewLaunch'
import { DeliveryForm, type DeliveryDraft } from './Delivery'
import { cloudAccounts, type CloudAccount } from '../../lib/cloudAccounts'
import { Staff } from './Staff'
import { CloudAccounts } from './CloudAccounts'
import { useCloudText } from './cloudText'
import { Cloud, BriefcaseBusiness, BookOpen, ListTree, UserRoundCog, ChartNoAxesColumn, ChevronDown, ChevronLeft, Ellipsis, Search, MessageCircle, Network, Plus, Settings2, Users, Waypoints, X } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { errText, teams } from '../../lib/api'
import { confirmAction } from '../../store/useConfirm'
import type { Task } from '../../lib/overview'
import { participants, workflowBindings, type RoomKnowledge, type Person } from '../../lib/rooms'
import { executingAgent, type RoomReplyRef, type TeamRun } from '../../lib/team'
import { ChangeAudience } from './ChangeAudience'
import { versionGoal, type Alignment } from '../../lib/changeReview'
import { useI18n, useT } from '../../store/useI18n'
import { useDialogs } from '../../store/useDialogs'
import { useAppStore } from '../../store/useAppStore'
import { openTools } from '../desktop/navigation'
import { Arrange, type Proposal } from './Arrange'
import { Composer } from './Composer'
import { ChatSession } from './chatSession'
import { Directory } from './Directory'
import { Knowledge, KnowledgeEditor } from './Knowledge'
import { EmployeeCard } from './EmployeeCard'
import { ContactCard } from './ContactCard'
import { MemberProfile, type MemberRef } from './memberContext'
import { GroupBadge } from './GroupBadge'
import { Splitter } from '../Splitter'
import type { NavigationPanes } from '../../lib/panes'
import { useMessageLabels } from './messageLabels'
import { RoomDetails } from './RoomDetails'
import { RoomLinks } from './RoomLinks'
import { MessageFinder } from './MessageFinder'
import { useViewport } from '../../lib/useCompact'
import { ProjectTeam } from './ProjectTeam'
import { useProjectText } from './projectTeamText'
import { useLibraryText } from './libraryText'
import { MemberList, Sheet, SheetTitle } from './RoomParts'
import { RoomTimeline } from './RoomTimeline'
import { useRoomFeed, type Channels } from './useChannels'
import { missingResult, searchRoom, type RoomDestination } from './roomSearch'
import './rooms.css'
import './conversation.css'
import './expressions.css'
import './motion.css'
import './handoff.css'
import './messenger.css'
import './chat.css'
import './roomDetails.css'

const Launch = lazy(() => import('./Launch').then(module => ({ default: module.Launch })))
const Workflow = lazy(() => import('./Workflow').then(module => ({ default: module.Workflow })))

interface Props {
  mobile?: { chat: boolean; open: () => void; back: () => void }
  inbox?: NavigationPanes['inbox']
  channels: Channels
  tasks: Task[]
  active: boolean
  inspect: (id: string) => void
  create: () => void
  createLabel: string
  advanced: (run?: TeamRun) => void
}

export function RoomHub(props: Props) {
  const { channels, active, mobile } = props
  const t = useT()
  const [jump, setJump] = useState<{room: string; person: string}>()
  useEffect(() => { if (jump) setJump(undefined) }, [jump])
  const drafts = useRef(new Map<string, ChatSession>())
  const { id, directory, loaded, error, edit, cancelSearch } = channels
  useEffect(() => { if (active) return cancelSearch }, [active, cancelSearch])
  useEffect(() => {
    if (!loaded || error) return
    const keep = new Set(['all', ...directory.groups.map(g => g.id)])
    for (const key of drafts.current.keys()) if (!keep.has(key)) drafts.current.delete(key)
  }, [directory.groups, error, loaded])
  const group = directory.groups.find(g => g.id === id)
  const missing = !group && id !== 'all' && (!mobile || mobile.chat)
  const dismiss = () => channels.setEdit(undefined)
  function library(panel: 'skills' | 'memory') {
    dismiss()
    openTools(panel)
  }
  if (!loaded || missing) return <div className="rw-state">
    <p role={missing || error ? 'alert' : 'status'}>{missing ? t('room.missing') : error || t('common.loading')}</p>
    {missing ? <button className="rw-btn" onClick={mobile?.back ?? (() => channels.pick('all'))}>
      {mobile ? t('room.groups') : '# ' + t('room.all')}</button> :
      error && <button className="rw-btn" onClick={channels.retry}>{t('common.retry')}</button>}
  </div>
  return <div className="rw-hub" data-chat={mobile?.chat}>
    {mobile && <div className="mx-phone-inbox" hidden={mobile.chat} inert={!!edit}>
      <RoomLinks channels={channels} drafts={drafts.current} mobile open={mobile.open}
        create={() => channels.setEdit({view:'group',id:''})}/>
    </div>}
    {(!mobile || mobile.chat) && <Channel key={id} {...props} initialPerson={jump?.room === id ? jump.person : undefined}
      jumpTo={(room, person) => { setJump({ room, person }); channels.pick(room) }} name={group?.name || t('room.all')} topic={group?.topic ?? ''}
      drafts={drafts.current} library={library} />}
    {active && edit && <Sheet title={t(edit.view === 'group' ? edit.id ? 'room.edit' : 'room.create' : 'room.people')}
      close={dismiss} wide>
      <Directory view={edit.view} id={edit.id} tasks={props.tasks} directory={directory} save={async (next,roomId) => {
          await channels.save(next,roomId)
          if (mobile && !mobile.chat && roomId) mobile.open()
        }}
        close={dismiss} library={library}/>
    </Sheet>}
  </div>
}

function Channel({ jumpTo, initialPerson, inbox, mobile, channels, tasks, active, inspect, create, createLabel, advanced: navigate, name, topic, drafts, library }: Props & {
  jumpTo: (room: string, person: string) => void
  initialPerson?: string
  drafts: Map<string, ChatSession>; name: string; topic: string; library: (panel: 'skills' | 'memory') => void
}) {
  const t = useT()
  const tx = useMessageLabels()
  const { id, directory, error, edit, setEdit } = channels
  const people = useMemo(() => participants(tasks, directory, id), [tasks, directory, id])
  const feed = useRoomFeed(id, active)
  const [page, show] = useState<'messages' | 'progress' | 'library'>(initialPerson ? 'progress' : 'messages')
  const [intakeId, selectIntake] = useState('')
  const [focus, filter] = useState<string[]>(initialPerson ? [initialPerson] : [])
  const [session] = useState(() => {
    const existing = drafts.get(id)
    if (existing) return existing
    const next = new ChatSession()
    drafts.set(id, next)
    return next
  })
  const change = session.edit
  const [proposal, plan] = useState<Proposal>()
  const [selected, selectPerson] = useState<MemberRef>()
  const employee = selected?.kind === 'workspace' ? people.find(p => p.id === selected.id && !p.agent.archived) : undefined
  const [writing, write] = useState<RoomKnowledge>()
  const openProfile = useCallback((target: MemberRef) => {
    toggle(undefined)
    selectPerson(target)
  }, [])
  function profile(p: Person) {
    openProfile({kind: 'workspace', id: p.id, name: p.name})
  }
  function closeProfile() { selectPerson(undefined) }
  const [panel, toggle] = useState<'groups' | 'members'>()
  const [notice, warn] = useState('')
  const [staff, showStaff] = useState<string>()
  const lang = useI18n(s => s.lang)
  const [alignment, align] = useState<Alignment>()
  const project = alignment?.doc?.projectId
  const audience = project ? people.filter(p => p.project.id === project) : people
  const [workflow, showWorkflow] = useState<boolean | 'enterprise' | { id: string }>(false)
  const [knowledge, openKnowledge] = useState<RoomDestination>()
  const [projectPanel, openProject] = useState<boolean | 'cloud'>(false)
  const [order, deliver] = useState<{goal:string; account?:string; draft?:DeliveryDraft}>()
  const [linked,linkProject]=useState<{id:string;name:string}>()
  const [launching,launch] = useState<boolean | Delivery | 'setup' | 'test' | 'production'>(false)
  function closeLaunch(){launch(false);linkProject(undefined)}
  const setup = () => { toggle(undefined); manage(false); launch(true) }
  const [managing,manage]=useState(false)
  const bt=useBossText()
  const boss=useBoss(id,active && !launching && !projectPanel && !order,directory.revision,session)
  const { outgoing } = boss
  const merge = feed.merge
  useEffect(() => {
    if (outgoing?.status !== 'received') return
    void merge(outgoing.messages)
    session.clear()
  }, [outgoing, session, merge])
  const [cloudStaff, setCloudStaff] = useState<CloudAccount[]>([])
  useEffect(() => {
    if (!active || projectPanel || order) return
    let current = true
    const refresh = () => {
      void cloudAccounts.list(id).then(s => {
        if (current) setCloudStaff(s.accounts.filter(a => !a.projectMismatch))
      }).catch(() => { if (current) setCloudStaff([]) })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { current = false; window.removeEventListener('focus', refresh) }
  }, [active, id, projectPanel, order, directory.revision, boss.open])
  const pt = useProjectText()
  const cloud = useCloudText()
  const groupConfig = directory.groups.find(g => g.id === id)
  const groupProject = groupConfig?.projectId
  const scoped = groupProject ? audience.filter(p => p.project.id === groupProject) : audience
  const projectName = groupProject && tasks.find(task => task.project.id === groupProject)?.project.name
  const bindings = workflowBindings(groupConfig)
  const libraryText = useLibraryText()
  const wide = useViewport(w => w >= 900)
  const [finding, find] = useState(false)
  const closeFind = useCallback(() => {
    find(false)
    root.current?.querySelector<HTMLButtonElement>('.mx-history')?.focus({ preventScroll: true })
  }, [])
  const [busy, setBusy] = useState(false)
  const [sent, scrollToLatest] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLElement>(null)
  const lastTab = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const next = tabs.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')
    if (!next) return
    const previous = lastTab.current
    lastTab.current = next
    if (!previous?.isConnected || previous===next || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const from = previous.getBoundingClientRect()
    const to = next.getBoundingClientRect()
    if (!to.width || !from.width) return
    next.style.setProperty('--mx-offset', (from.left - to.left) + 'px')
    next.style.setProperty('--mx-ratio', String(from.width / to.width))
  }, [page])
  const headcount = boss.people.length + new Set([...people.map(p=>p.id),...cloudStaff.map(a=>a.agentId||a.id)]).size
  const hasMachines = useAppStore(s=>s.snapshot.servers.length>0)
  const simple = !!boss.state?.enabled || !hasMachines && !headcount
  const compactAssistant = !simple && !wide && !mobile
  const size = simple && !people.length ? (boss.enabled ? [bt('title'), boss.source?.name].join(' · ') : boss.note ? bt('note') : bt('intro')) : t('room.online', { n: headcount, k: new Set(people.map(p => p.host.id)).size })
  function writeIdea(text:string, chatId?:string) {
    if (busy) return
    const before = session.draft()
    if (before.files?.length || !chatId && (before.thread || before.ids.length || before.text.trim())) {
      warn(bt('keepDraft'))
      root.current?.querySelector<HTMLTextAreaElement>('.rw-box textarea')?.focus()
      return
    }
    toggle(undefined)
    show('messages')
    change({text,ids:[],chatId,setupId:boss.armed?.id,destination:boss.enabled?boss.destination:undefined})
    requestAnimationFrame(()=>root.current?.querySelector<HTMLTextAreaElement>('.rw-box textarea')?.focus())
  }
  function talkTo(name:string, expected?:string) {
    const draft = session.draft()
    if (busy || draft.quote || draft.thread || draft.ids.length){warn(t('room.switch'));return}
    const person=boss.people.find(p=>p.name===name && (!expected || p.id===expected))
    if(!person)return warn(bt('conflict'))
    boss.local(false)
    writeIdea('@'+name+' '+draft.text.replace(/^[@＠][^\s]+\s*/u,''),person.id)
  }
  function member(p: Person) {
    toggle(undefined)
    plan(undefined)
    inspect(p.id)
  }
  function reply(ref: RoomReplyRef) {
    if (busy) return
    const draft = session.draft()
    if (draft.files?.length || draft.quote || draft.text.trim() && draft.ids.some(id => id !== ref.agentId)) return warn(t('room.switch'))
    warn('')
    change({ text: draft.text, ids: [ref.agentId], thread: ref })
    requestAnimationFrame(() => root.current?.querySelector('textarea')?.focus({ preventScroll: true }))
  }
  async function retryChat(run: TeamRun) {
    if (busy || !run.chat || run.tasks.length !== 1) return
    const task = run.tasks[0]
    setBusy(true)
    warn('')
    try {
      const ok = await confirmAction({
        title: t('room.retryChat'), message: t('room.firstDetail'),
        points: [[task.agentName, task.cli, task.hostName, task.path].join(' · '), run.goal, t('room.context'),
          ...(task.lookup ? [t('room.lookupCost', { n: 1 })] : [])],
        confirmLabel: t('common.retry'), tone: 'info',
      })
      if (!ok) return
      const pending = await teams.retry(run, 1, '')
      feed.receive(pending)
      feed.refresh()
      const latest = session.draft()
      if (latest?.thread?.runId === run.id) {
        change({ ...latest, thread: { ...latest.thread, attempt: task.attempt + 1 } })
      }
    } catch (e) { warn(errText(e)) }
    finally { setBusy(false) }
  }
  function mention(p: Person) {
    toggle(undefined)
    show('messages')
    if (busy) return
    const current = session.draft()
    if (current.files?.length || current.quote) return warn(t('room.switch'))
    if (current.thread && current.thread.agentId !== p.id) {
      if (current.text.trim()) return warn(t('room.switch'))
      change({ text: '', ids: [p.id] })
    } else if (!current.ids.includes(p.id)) {
      if (current.ids.length === 12) return warn(t('room.limit'))
      change({ ...current, ids: [...current.ids, p.id] })
    }
    requestAnimationFrame(() => root.current?.querySelector('textarea')?.focus())
  }
  function settings(target = '') {
    toggle(undefined)
    setEdit({ view: target ? 'member' : 'people', id: target })
  }
  function group(key: string) {
    toggle(undefined)
    setEdit({ view: 'group', id: key })
  }
  function advanced(run?: TeamRun) {
    toggle(undefined)
    channels.link(run ? { ...run } : undefined)
    navigate(run)
  }
  useEffect(() => {
    if (!active || page !== 'messages') return
    function openIntake(event: Event) {
      const key = (event as CustomEvent<string>).detail
      if (feed.runs.get(key)?.roomId !== id) return
      selectIntake(key)
      filter([])
      show('progress')
    }
    window.addEventListener('agentmux:room-intake', openIntake)
    return () => window.removeEventListener('agentmux:room-intake', openIntake)
  }, [feed.runs, active, id, page])
  function progress(ids: string[], runId='') {
    selectIntake(runId)
    if (runId) void teams.get(runId).then(run=>{
      if (run.roomId===id) feed.receive(run)
    },e=>warn(errText(e)))
    filter(ids)
    show('progress')
    feed.refresh()
    void useAppStore.getState().refreshConnections()
  }
  useEffect(() => {
    if (!active || staff != null || !!order || !!projectPanel || workflow || alignment || proposal || panel || edit || writing || selected || page === 'messages') return
    function back(e: Event) {
      if (e.defaultPrevented) return
      e.preventDefault()
      show('messages')
    }
    window.addEventListener('phone:back', back)
    return () => window.removeEventListener('phone:back', back)
  }, [active, proposal, panel, edit, page, writing, selected, staff, workflow, projectPanel, alignment, order])
  // A one-shot room job runs independently of the interactive tmux pane.
  const activity = new Map<string, string>()
  for (const run of feed.runs.values()) {
    if (run.status !== 'running') continue
    for (const task of run.tasks) {
      if (task.status === 'running') {
        const who = executingAgent(run, task)
        activity.set(who, t(run.chat || who !== task.agentId ? 'room.replying' : 'room.responding'))
      }
    }
  }
  function planDelivery(account: string) {
    toggle(undefined)
    const draft = session.draft()
    if (draft.files?.length || draft.thread || draft.ids.length || draft.quote) return warn(t('room.switch'))
    deliver({account, goal:draft.text.trim()})
  }
  const roster = () => <MemberProfile.Provider value={openProfile}>
    <MemberList boss={boss} talkTo={talkTo} people={people} cloudStaff={cloudStaff}
      headcount={headcount} deliver={planDelivery} activity={activity}
      mention={mention} manage={() => settings()} edit={settings}/>
  </MemberProfile.Provider>
  const { destination, cancelSearch } = channels
  const { seek, receive } = feed
  useLayoutEffect(() => {
    if (!active || !destination || destination.room !== id) return
    cancelSearch()
    const { target, message, run } = destination
    if (searchRoom(target, directory) !== id) {
      warn(missingResult(lang))
      return
    }
    toggle(undefined)
    find(false)
    selectPerson(undefined)
    warn('')
    showWorkflow(false)
    selectIntake('')
    filter([])
    if (message) {
      seek(message)
      show('messages')
    } else if (run) {
      receive(run)
      selectIntake(run.id)
      show('progress')
    } else if (target.kind === 'knowledge' || target.kind === 'file') {
      openKnowledge(destination)
      show('library')
    } else {
      show('messages')
      if (target.kind === 'employee') {
        const employee = people.find(p => p.id === target.id && !p.agent.archived)
        if (employee) openProfile({ kind: 'workspace', id: employee.id, name: employee.name })
        else warn(missingResult(lang))
      } else if (target.kind === 'workflow') showWorkflow({ id: target.id })
    }
  }, [active, destination, cancelSearch, id, directory, lang, people, openProfile, receive, seek])
  // Reserve room for global navigation, the inbox, a readable chat and the member pane.
  const side = useViewport(w => !mobile && w >= (inbox?.value ?? 0) + 955)
  const showingDetails = panel === 'members'
  const openDetails = () => toggle(showingDetails ? undefined : 'members')
  const overlay = !!launching || boss.open || managing || staff != null || !!order || !!projectPanel || !!workflow || !!(alignment || (panel && !(showingDetails && side)) || edit || proposal || selected || writing)
  const docked = wide && inbox
  const pinned = channels.pins.includes(id)
  useEffect(() => {
    if (!active || overlay || page !== 'messages') return
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f' ||
        event.shiftKey || event.altKey || root.current?.closest('[inert]')) return
      event.preventDefault()
      find(true)
      root.current?.querySelector<HTMLInputElement>('.mx-find input')?.select()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [active, overlay, page])
  const tools = <>
          <button className="rw-staff" title={t('room.staffCenter')} onClick={() => showStaff('')}><UserRoundCog />{t('room.staff')}</button>
          {id==='all' && <button className="rw-cloud" onClick={() => openProject(true)}><Cloud/>{cloud('tab')}</button>}
          {groupConfig && <button className="rw-project-team" onClick={() => openProject(true)}><BriefcaseBusiness/>{pt('team')}</button>}
          <button className="rw-org" aria-label={t('room.people')} title={t('room.people')} onClick={() => settings()}><Network /><span>{t('room.people')}</span></button>
  </>
  const links = <RoomLinks channels={channels} drafts={drafts} open={() => toggle(undefined)}
    create={() => group('')}/>
  return <>
    {docked && <aside className="mx-inbox" style={{width: docked.value}} inert={overlay} aria-label={t('room.groups')}>
      {links}
      <button className="mx-hire" onClick={() => showStaff('')}><UserRoundCog size={16}/>{t('room.staffCenter')}</button>
      <Splitter {...docked} overlay label={t('room.groups')} />
    </aside>}
    <div className="rw-layout" ref={root} inert={overlay}>
      <section className="rw-main">
        <header className="rw-top">
          {!docked && <button className="mx-back" aria-label={t('room.groups')} onClick={mobile?.back ?? (() => toggle('groups'))}><ChevronLeft size={23}/></button>}
          <div className="mx-room-icon"><GroupBadge id={id} name={name}/></div>
          <div className="rw-heading">
            <button className="rw-name" aria-label={t(mobile ? 'room.edit' : 'room.openRooms')} onClick={mobile ? openDetails : () => toggle('groups')}>
              <h1>{name}</h1>{!!headcount && <span className="mx-count">({headcount})</span>}<ChevronDown size={14}/>
            </button>
            <small title={topic || size}>
              {!topic && !people.length && boss.enabled && <BrandIcon brand={boss.source?.provider} size={13} className="mr-1" fallback={null}/>}
              {[projectName, topic || size].filter(Boolean).join(' · ')}</small>
          </div>
          {compactAssistant && <button className="rw-icon ba-tab" aria-label={bt('title')} title={bt('title')} onClick={()=>boss.show(true)}><Sparkles size={19}/></button>}
          <button className="mx-history" aria-label={tx('history')} title={tx('history') + ' (Ctrl+F)'} aria-pressed={finding && page === 'messages'}
            onClick={() => { find(page !== 'messages' || !finding); show('messages') }}><Search /></button>
          <button className="rw-icon rw-launch" aria-label={bt('setup')} title={bt('setup')} onClick={setup}><FolderGit2 /></button>
          <button className="rw-icon mx-create" aria-label={t('room.create')} title={t('room.create')} onClick={() => group('')}><Plus /></button>

          <button className="rw-btn rw-advanced" aria-label={libraryText('library')} title={libraryText('library')} onClick={() => advanced()}>
            <Waypoints /></button>
          <button className="rw-btn rw-expand" aria-label={t('room.members')} title={t('room.members')}
            aria-expanded={showingDetails} onClick={openDetails}><Users/></button>
          <button className="rw-icon mx-settings" aria-label={t('room.edit')} title={t('room.edit')} aria-expanded={showingDetails} onClick={openDetails}><Settings2/></button>
          <button className="mx-more" aria-label={t('room.edit')} title={t('room.edit')} aria-expanded={showingDetails} onClick={openDetails}><Ellipsis size={22}/></button>
        </header>
        <nav className="rw-tabs" ref={tabs}>
          <button aria-pressed={page === 'messages'} onClick={() => show('messages')}><MessageCircle />{mobile ? tx('chatTab') : t('room.messages')}</button>
          <button aria-pressed={page === 'progress'} onClick={() => progress([])}><ChartNoAxesColumn />{mobile ? tx('progressTab') : t('room.progress')}</button>
          <button aria-pressed={page === 'library'} onClick={() => { openKnowledge(undefined); show('library') }}><BookOpen />{mobile ? tx('libraryTab') : t('room.library')}</button>
          <button className="rw-workflow" disabled={busy} onClick={() => showWorkflow(true)}><ListTree />{mobile ? tx('workflowTab') : t('room.workflow')}</button>
          {!compactAssistant && <button className="ba-tab" aria-label={bt('title')} title={bt('title')} onClick={()=>boss.show(true)}><Sparkles/>{!mobile && bt('title')}{boss.state?.enabled && <i title={bt('ready')}/>}</button>}
          {simple || mobile ? <button className="ba-tools" title={bt('tools')} aria-label={bt('tools')} onClick={() => manage(true)}><Settings2/>{!mobile && bt('tools')}</button> : tools}
        </nav>
        {finding && page === 'messages' && <MessageFinder feed={feed} close={closeFind}/>}
        {(error || feed.error || notice) && <div className="rw-warning" role="alert">
          <span>{error || feed.error || notice}</span>
          {error || feed.error ? <button className="rw-link" onClick={() => { channels.retry(); feed.refresh() }}>{t('common.retry')}</button> :
            <button className="rw-icon" aria-label={t('common.close')} onClick={() => warn('')}><X /></button>}
        </div>}
        <EnterProject.Provider value={next=>channels.pick(next)}>
        <OpenSetup.Provider value={(stage,group)=>{linkProject(group);launch(stage??'setup')}}>
        <MemberProfile.Provider value={openProfile}>
        {page === 'library' ? <Knowledge key={knowledge?.serial} initial={knowledge?.target} openLLM={() => window.dispatchEvent(new Event('agentmux:model-settings'))} directory={directory} people={people} manage={settings} library={library} write={write}
          align={doc => align({ doc, goal: versionGoal(lang, doc) })}/> :
          <ReviewLaunch.Provider value={launch}><RoomTimeline setup={setup} boss={boss} writeIdea={writeIdea} talkTo={talkTo} followWork={(key,runId)=>progress(key?[key]:[],runId)} cloudStaff={cloudStaff} room={id} intakeId={intakeId} key={page} sent={sent} openMessages={() => show('messages')} name={name} topic={topic} create={create} createLabel={createLabel} people={people}
            feed={feed} reply={reply} retryChat={retryChat} progress={page === 'progress'} focus={focus} inspect={page === 'progress' ? member : profile} advanced={advanced} active={active}/></ReviewLaunch.Provider>}
        </MemberProfile.Provider>
        {page === 'messages' && <Composer simple={simple} boss={boss} cloudStaff={cloudStaff} deliver={(goal, account) => deliver({goal, account})} people={people} room={id} change={change} progress={progress}
          align={goal => align({ goal, sourceDraft: session.draft().text })}
          revision={directory.revision} runs={feed.runs} busy={busy} setBusy={setBusy}
          chat={run => { feed.receive(run); feed.refresh(); scrollToLatest(n => n + 1) }}
          review={(recipients, goal) => plan({ people: recipients, revision: directory.revision, room: id, goal })}
          post={message => { void feed.merge([message]); scrollToLatest(n => n + 1) }}
          disabled={!!error || feed.loading} configure={() => id === 'all' ? settings() : group(id)} />}
        </OpenSetup.Provider>
        </EnterProject.Provider>
      </section>
    </div>
    {active && launching && <Suspense fallback={<Sheet title={bt('setup')} close={closeLaunch}><SheetTitle title={t('common.loading')} close={closeLaunch}/></Sheet>}>
      <Launch key={linked?.id??id} connectAssistant={!linked && boss.state && !boss.state.enabled?()=>boss.show(true):undefined} initialSection={typeof launching==='string'?launching:undefined} reviewed={typeof launching==='object'?launching:undefined} room={linked?.id??id} name={linked?.name??name} close={closeLaunch}/>
    </Suspense>}
    {active && managing && <Sheet title={bt('tools')} close={()=>manage(false)}>
      <SheetTitle title={bt('tools')} close={()=>manage(false)}/>
      <div className="ba-tools-list" onClick={e=>{if((e.target as Element).closest('button'))manage(false)}}><button className="rw-setup" onClick={setup}><FolderGit2/>{bt('setup')}</button>{tools}</div>
    </Sheet>}
    {active && boss.open && <BossSettings key={boss.state?"loaded":"loading"} boss={boss} project={groupProject} mention={talkTo}/>}
    {active && order && !projectPanel && <DeliveryForm room={id} initialGoal={order.goal} initialAccount={order.account}
      close={() => deliver(undefined)} draft={order.draft} accounts={value => { deliver({...order, draft:value}); openProject('cloud') }} started={run => {
        feed.receive(run)
        feed.refresh()
        if (!session.draft().files?.length) change({ ids: [], text: '' })
        deliver(undefined)
        show('messages')
        scrollToLatest(n => n + 1)
      }}/>}
    {active && projectPanel && id==='all' && <CloudDirectory name={name} tasks={tasks} channels={channels} close={() => openProject(false)}/>}
    {active && projectPanel && groupConfig && <ProjectTeam initialCloud={projectPanel === 'cloud'} group={groupConfig} people={people} channels={channels}
      insert={text => {
        const next = [session.draft().text, text].filter(Boolean).join('\n')
        if (next.length > 4000) throw new Error(pt('tooLong'))
        change({ ...session.draft(), text: next })
        openProject(false)
        show('messages')
      }}
      close={() => openProject(false)} progress={(key,runId) => { openProject(false); progress([key],runId) }}
      delivery={() => { openProject(false); showWorkflow('enterprise') }}/>}
    {active && staff != null && <Staff room={id} directory={directory} initialAgent={staff} close={() => showStaff(undefined)}
      inspect={key => { showStaff(undefined); inspect(key) }} create={serverId => {
        showStaff(undefined)
        if (!serverId) return create()
        const projectId = useAppStore.getState().snapshot.projects[0]?.id
        useDialogs.getState().open(projectId ? { kind: 'workspace', serverId, projectId } : { kind: 'project' })
      }} />}
    {active && alignment && !workflow && <ChangeAudience people={audience} doc={alignment.doc}
      close={() => align(undefined)} confirm={participants => {
        align({ ...alignment, participants })
        showWorkflow(true)
      }}/>}
    {active && workflow && <Suspense fallback={<div className="rw-shade" role="status">{t('common.loading')}</div>}>
      <Workflow initialTemplateId={typeof workflow === 'object' ? workflow.id : undefined} people={scoped} enterprise={workflow === 'enterprise'} roleBindings={bindings} alignment={alignment} departments={directory.departments} roomName={directory.groups.find(g => g.id === id)?.name || t('room.all')} room={id} revision={directory.revision} goal={alignment?.goal ?? (session.draft().files?.length || session.draft().thread || session.draft().ids.length ? '' : session.draft().text)}
      close={() => { showWorkflow(false); align(undefined) }} saved={(run, message) => {
        feed.receive(run)
        feed.refresh()
        warn(message)
        if (!session.draft().files?.length && !session.draft().thread && !session.draft().ids.length && (alignment ? alignment.sourceDraft === session.draft().text : session.draft().text.trim() === run.goal)) {
          if (!session.draft().files?.length) change({ ids: [], text: '' })
        }
        align(undefined)
        showWorkflow(false)
        show('messages')
        scrollToLatest(n => n + 1)
      }}/>
    </Suspense>}
    {active && writing && <KnowledgeEditor doc={writing} channels={channels} close={() => write(undefined)}/>}
    {active && selected && <Sheet title={t('room.aiProfile')} close={closeProfile} profileAnchor={selected.origin ?? null}>
      {employee ? <EmployeeCard person={employee} agenda={room => {
          closeProfile()
          if (room === id) progress([employee.id])
          else jumpTo(room, employee.id)
        }} staff={() => { closeProfile(); showStaff(employee.id) }} activity={activity.get(employee.id)} directory={directory} people={participants(tasks, directory, 'all')}
        close={closeProfile} inspect={() => { closeProfile(); member(employee) }}
        mention={() => { closeProfile(); mention(employee) }} edit={() => { closeProfile(); settings(employee.id) }}/> :
        <ContactCard target={selected} boss={boss} accounts={cloudStaff} people={people} close={closeProfile}
          profile={profile} chat={talkTo} manageCloud={() => openProject('cloud')} deliver={planDelivery}/>}
    </Sheet>}
    {active && !edit && showingDetails && <RoomDetails id={id} name={name} side={side} mobile={!!mobile}
      description={[projectName,topic || size].filter(Boolean).join(' · ')} pinned={pinned}
      close={() => toggle(undefined)} pin={() => channels.pin(id)} edit={() => group(id)}
      setup={setup} create={() => group('')} library={() => advanced()}
      hireLabel={createLabel} hire={() => { toggle(undefined); create() }}>
      {roster()}
    </RoomDetails>}
    {active && !edit && panel === 'groups' && <Sheet title={t('room.groups')} close={() => toggle(undefined)}>
      <SheetTitle title={t('room.groups')} close={() => toggle(undefined)}/>
      {links}
    </Sheet>}
    {active && proposal && <Arrange roster={people} proposal={proposal} close={() => plan(undefined)} inspect={member}
      saved={(run, message) => {
        feed.receive(run)
        feed.refresh()
        warn(message)
        if (!session.draft().files?.length) change({ ids: [], text: '' })
        plan(undefined)
        scrollToLatest(n => n + 1)
      }}/>}
  </>
}

// The all-hands room is also the entry point on a new installation without hosts.
// Switching a project's scope remounts its editor and discards no form silently.
function CloudDirectory({name, tasks, channels, close}: {
  name: string; tasks: Task[]; channels: Channels; close: () => void
}) {
  const tx = useCloudText()
  const [busy, wait] = useState(false)
  const [dirty, mark] = useState(false)
  const [id, select] = useState('all')
  const { directory } = channels
  const [revision, stamp] = useState(directory.revision)
  const groups = [{id:'all', name, leaderId:'', topic:'', memberIds:[]}, ...directory.groups]
  const group = groups.find(g => g.id===id)
  async function leave(action: () => void) {
    if (busy || dirty && !await confirmAction({ title:tx('tab'), message:tx('discard'), tone:'warning' })) return
    mark(false)
    action()
  }
  return <Sheet wide title={tx('tab')} busy={busy} close={() => void leave(close)}>
    <SheetTitle title={tx('tab')} busy={busy} close={() => void leave(close)}/>
    <div className="rw-row" style={{padding:'8px 18px',borderBottom:'1px solid var(--am-line)'}}>
      <select className="rw-cloud-room" style={{maxWidth:'100%'}} aria-label={tx('tab')} disabled={busy} value={id}
        onChange={e => { const next=e.target.value; void leave(() => { select(next); stamp(directory.revision) }) }}>
        {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
    </div>
    {group && <CloudAccounts key={id} group={group} people={participants(tasks,directory,id)} busy={busy} wait={wait}
      changed={directory.revision!==revision} mark={mark} leave={next => void leave(next)}/>}
  </Sheet>
}
