import { Staff } from './Staff'
import { BookOpen, ListTree, UserRoundCog, ChartNoAxesColumn, ChevronDown, Hash, MessageCircle, Network, Plus, Settings2, Users, Waypoints, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { errText, teams } from '../../lib/api'
import { confirmAction } from '../../store/useConfirm'
import type { Task } from '../../lib/overview'
import { participants, type RoomKnowledge, type Person } from '../../lib/rooms'
import { executingAgent, type RoomReplyRef, type TeamRun } from '../../lib/team'
import { ChangeAudience } from './ChangeAudience'
import { versionGoal, type Alignment } from '../../lib/changeReview'
import { useI18n, useT } from '../../store/useI18n'
import { useDialogs } from '../../store/useDialogs'
import { useAppStore } from '../../store/useAppStore'
import { openTools } from '../desktop/navigation'
import { Arrange, type Proposal } from './Arrange'
import { Composer, type Draft } from './Composer'
import { Directory } from './Directory'
import { Knowledge, KnowledgeEditor } from './Knowledge'
import { EmployeeCard } from './EmployeeCard'
import { MemberList, RoomLinks, Sheet, SheetTitle } from './RoomParts'
import { RoomTimeline } from './RoomTimeline'
import { useRoomFeed, type Channels } from './useChannels'
import './rooms.css'
import './conversation.css'
import './expressions.css'
import './motion.css'
import './handoff.css'

const Workflow = lazy(() => import('./Workflow').then(module => ({ default: module.Workflow })))

interface Props {
  channels: Channels
  tasks: Task[]
  active: boolean
  inspect: (id: string) => void
  create: () => void
  createLabel: string
  advanced: () => void
}

export function RoomHub(props: Props) {
  const { channels, active } = props
  const t = useT()
  const drafts = useRef(new Map<string, Draft>())
  const { id, directory, loaded, error, edit } = channels
  const group = directory.groups.find(g => g.id === id)
  const missing = !group && id !== 'all'
  const dismiss = () => channels.setEdit(undefined)
  function library(panel: 'skills' | 'memory') {
    dismiss()
    openTools(panel)
  }
  if (!loaded || missing) return <div className="rw-state">
    <p role={missing || error ? 'alert' : 'status'}>{missing ? t('room.missing') : error || t('common.loading')}</p>
    {missing ? <button className="rw-btn" onClick={() => channels.pick('all')}># {t('room.all')}</button> :
      error && <button className="rw-btn" onClick={channels.retry}>{t('common.retry')}</button>}
  </div>
  return <div className="rw-hub">
    <Channel key={id} {...props} name={group?.name || t('room.all')} topic={group?.topic ?? ''}
      drafts={drafts.current} library={library} />
    {active && edit && <Sheet title={t(edit.view === 'group' ? edit.id ? 'room.edit' : 'room.create' : 'room.people')}
      close={dismiss} wide>
      <Directory view={edit.view} id={edit.id} tasks={props.tasks} directory={directory} save={channels.save}
        close={dismiss} library={library}/>
    </Sheet>}
  </div>
}

function Channel({ channels, tasks, active, inspect, create, createLabel, advanced: navigate, name, topic, drafts, library }: Props & {
  drafts: Map<string, Draft>; name: string; topic: string; library: (panel: 'skills' | 'memory') => void
}) {
  const t = useT()
  const { id, directory, error, edit, setEdit } = channels
  const people = useMemo(() => participants(tasks, directory, id), [tasks, directory, id])
  const feed = useRoomFeed(id, active)
  const [page, show] = useState<'messages' | 'progress' | 'library'>('messages')
  const [focus, filter] = useState<string[]>([])
  const [draft, setDraft] = useState<Draft>(() => drafts.get(id) ?? { text: '', ids: [] })
  const [proposal, plan] = useState<Proposal>()
  const [selected, selectPerson] = useState('')
  const employee = people.find(p => p.id === selected)
  const [writing, write] = useState<RoomKnowledge>()
  function profile(p: Person) {
    toggle(undefined)
    selectPerson(p.id)
  }
  const [panel, toggle] = useState<'groups' | 'members'>()
  const [notice, warn] = useState('')
  const [staff, showStaff] = useState<string>()
  const lang = useI18n(s => s.lang)
  const [alignment, align] = useState<Alignment>()
  const project = alignment?.doc?.projectId
  const audience = project ? people.filter(p => p.project.id === project) : people
  const [workflow, showWorkflow] = useState(false)
  const [hide, hideMembers] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sent, scrollToLatest] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const size = t('room.online', { n: people.length, k: new Set(people.map(p => p.host.id)).size })
  function change(value: Draft) {
    drafts.set(id, value)
    setDraft(value)
  }
  function member(p: Person) {
    toggle(undefined)
    plan(undefined)
    inspect(p.id)
  }
  function reply(ref: RoomReplyRef) {
    if (busy) return
    if (draft.text.trim() && draft.ids.some(id => id !== ref.agentId)) return warn(t('room.switch'))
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
        points: [[task.agentName, task.cli, task.hostName, task.path].join(' · '), run.goal, t('room.context')],
        confirmLabel: t('common.retry'), tone: 'info',
      })
      if (!ok) return
      const pending = await teams.retry(run, 1, '')
      feed.receive(pending)
      feed.refresh()
      const latest = drafts.get(id)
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
    if (draft.thread && draft.thread.agentId !== p.id) {
      if (draft.text.trim()) return warn(t('room.switch'))
      change({ text: '', ids: [p.id] })
    } else if (!draft.ids.includes(p.id)) {
      if (draft.ids.length === 12) return warn(t('room.limit'))
      change({ ...draft, ids: [...draft.ids, p.id] })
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
    navigate()
  }
  function progress(ids: string[]) {
    filter(ids)
    show('progress')
    feed.refresh()
    void useAppStore.getState().refreshConnections()
  }
  useEffect(() => {
    if (!active || staff != null || workflow || alignment || proposal || panel || edit || writing || employee || page === 'messages') return
    function back(e: Event) {
      if (e.defaultPrevented) return
      e.preventDefault()
      show('messages')
    }
    window.addEventListener('phone:back', back)
    return () => window.removeEventListener('phone:back', back)
  }, [active, proposal, panel, edit, page, writing, employee, staff, workflow, alignment])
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
  const roster = <MemberList people={people} activity={activity} inspect={profile} mention={mention} manage={() => settings()} edit={settings}/>
  const overlay = staff != null || workflow || !!(alignment || panel || edit || proposal || employee || writing)
  return <>
    <div className="rw-layout" ref={root} inert={overlay}>
      <section className="rw-main">
        <header className="rw-top">
          <div className="rw-heading">
            <button className="rw-name" aria-label={t('room.openRooms')} onClick={() => toggle('groups')}>
              <Hash size={21}/><h1>{name}</h1><ChevronDown size={16}/>
            </button>
            <small title={topic || size}>{topic || size}</small>
          </div>
          <button className="rw-icon" aria-label={t('room.create')} title={t('room.create')} onClick={() => group('')}><Plus /></button>
          {id !== 'all' && <button className="rw-icon" aria-label={t('room.edit')} title={t('room.edit')} onClick={() => group(id)}><Settings2 /></button>}
          <button className="rw-btn rw-advanced" aria-label={t('room.advanced')} title={t('room.advanced')} onClick={() => advanced()}>
            <Waypoints /><span>{t('room.advanced')}</span></button>
          <button className="rw-btn rw-expand" aria-label={t('room.members')} title={t('room.members')}
            onClick={() => {
              if ((root.current?.clientWidth ?? 0) >= 890) hideMembers(!hide)
              else toggle('members')
            }}><Users />{people.length}</button>
        </header>
        <nav className="rw-tabs">
          <button aria-pressed={page === 'messages'} onClick={() => show('messages')}><MessageCircle />{t('room.messages')}</button>
          <button aria-pressed={page === 'progress'} onClick={() => progress([])}><ChartNoAxesColumn />{t('room.progress')}</button>
          <button aria-pressed={page === 'library'} onClick={() => show('library')}><BookOpen />{t('room.library')}</button>
          <button className="rw-workflow" disabled={busy} onClick={() => showWorkflow(true)}><ListTree />{t('room.workflow')}</button>
          <button className="rw-staff" title={t('room.staffCenter')} onClick={() => showStaff('')}><UserRoundCog />{t('room.staff')}</button>
          <button className="rw-org" aria-label={t('room.people')} title={t('room.people')} onClick={() => settings()}><Network /><span>{t('room.people')}</span></button>
        </nav>
        {(error || feed.error || notice) && <div className="rw-warning" role="alert">
          <span>{error || feed.error || notice}</span>
          {error || feed.error ? <button className="rw-link" onClick={() => { channels.retry(); feed.refresh() }}>{t('common.retry')}</button> :
            <button className="rw-icon" aria-label={t('common.close')} onClick={() => warn('')}><X /></button>}
        </div>}
        {page === 'library' ? <Knowledge directory={directory} people={people} manage={settings} library={library} write={write}
          align={doc => align({ doc, goal: versionGoal(lang, doc) })}/> :
          <RoomTimeline key={page} sent={sent} openMessages={() => show('messages')} name={name} topic={topic} create={create} createLabel={createLabel} people={people}
            feed={feed} reply={reply} retryChat={retryChat} progress={page === 'progress'} focus={focus} inspect={page === 'progress' ? member : profile} advanced={advanced} active={active}/>}
        {page === 'messages' && <Composer people={people} room={id} draft={draft} change={change} progress={progress}
          align={goal => align({ goal, sourceDraft: draft.text })}
          revision={directory.revision} runs={feed.runs} busy={busy} setBusy={setBusy}
          chat={run => { feed.receive(run); feed.refresh(); scrollToLatest(n => n + 1) }}
          review={(recipients, goal) => plan({ people: recipients, revision: directory.revision, room: id, goal })}
          post={message => { void feed.merge([message]); scrollToLatest(n => n + 1) }}
          disabled={!!error || feed.loading} configure={() => id === 'all' ? settings() : group(id)} />}
      </section>
      {!hide && <aside className="rw-side">{roster}
        <button className="rw-link rw-hire" onClick={() => showStaff('')}><UserRoundCog size={16} />{t('room.staffCenter')}</button>
        <button className="rw-link" onClick={create}><Plus size={16} />{createLabel}</button></aside>}
    </div>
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
      <Workflow people={audience} alignment={alignment} departments={directory.departments} roomName={directory.groups.find(g => g.id === id)?.name || t('room.all')} room={id} revision={directory.revision} goal={alignment?.goal ?? (draft.thread || draft.ids.length ? '' : draft.text)}
      close={() => { showWorkflow(false); align(undefined) }} saved={(run, message) => {
        feed.receive(run)
        feed.refresh()
        warn(message)
        if (!draft.thread && !draft.ids.length && (alignment ? alignment.sourceDraft === draft.text : draft.text.trim() === run.goal)) {
          change({ ids: [], text: '' })
        }
        align(undefined)
        showWorkflow(false)
        show('messages')
        scrollToLatest(n => n + 1)
      }}/>
    </Suspense>}
    {active && writing && <KnowledgeEditor doc={writing} channels={channels} close={() => write(undefined)}/>}
    {active && employee && <Sheet title={t('room.aiProfile')} close={() => selectPerson('')}>
      <EmployeeCard person={employee} staff={() => { selectPerson(''); showStaff(employee.id) }} activity={activity.get(employee.id)} directory={directory} people={participants(tasks, directory, 'all')}
        close={() => selectPerson('')} inspect={() => { selectPerson(''); member(employee) }}
        mention={() => { selectPerson(''); mention(employee) }} edit={() => { selectPerson(''); settings(employee.id) }}/>
    </Sheet>}
    {active && !edit && panel && <Sheet title={t(panel === 'members' ? 'room.members' : 'room.groups')} close={() => toggle(undefined)}>
      <SheetTitle title={t(panel === 'members' ? 'room.members' : 'room.groups')} close={() => toggle(undefined)}/>
      {panel === 'members' ? roster : <>
        <div className="rw-scroll"><RoomLinks channels={channels} selected open={() => toggle(undefined)} /></div>
        <footer className="rw-actions"><button className="rw-btn" onClick={() => settings()}>{t('room.people')}</button>
          <button className="rw-btn rw-primary" onClick={() => group('')}><Plus />{t('room.create')}</button></footer>
      </>}
    </Sheet>}
    {active && proposal && <Arrange proposal={proposal} close={() => plan(undefined)} inspect={member}
      saved={(run, message) => {
        feed.receive(run)
        feed.refresh()
        warn(message)
        change({ ids: [], text: '' })
        plan(undefined)
        scrollToLatest(n => n + 1)
      }}/>}
  </>
}
