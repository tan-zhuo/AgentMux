import { BookOpen, ChartNoAxesColumn, ChevronDown, Hash, MessageCircle, Network, Plus, Settings2, Users, Waypoints, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Task } from '../../lib/overview'
import { participants, type Person } from '../../lib/rooms'
import type { TeamRun } from '../../lib/team'
import { useT } from '../../store/useI18n'
import { useAppStore } from '../../store/useAppStore'
import { openTools } from '../desktop/navigation'
import { Arrange, type Proposal } from './Arrange'
import { Composer, type Draft } from './Composer'
import { Directory } from './Directory'
import { Knowledge, MemberList, RoomLinks, Sheet, SheetTitle } from './RoomParts'
import { RoomTimeline } from './RoomTimeline'
import { useRoomFeed, type Channels } from './useChannels'
import './rooms.css'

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
  const [panel, toggle] = useState<'groups' | 'members'>()
  const [notice, warn] = useState('')
  const [hide, hideMembers] = useState(false)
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
  function mention(p: Person) {
    toggle(undefined)
    show('messages')
    if (!draft.ids.includes(p.id)) {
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
    if (!active || proposal || panel || edit || page === 'messages') return
    function back(e: Event) {
      if (e.defaultPrevented) return
      e.preventDefault()
      show('messages')
    }
    window.addEventListener('phone:back', back)
    return () => window.removeEventListener('phone:back', back)
  }, [active, proposal, panel, edit, page])
  const roster = <MemberList people={people} inspect={member} mention={mention} manage={() => settings()} edit={settings}/>
  const overlay = !!(panel || edit || proposal)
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
          <button className="rw-org" aria-label={t('room.people')} title={t('room.people')} onClick={() => settings()}><Network /><span>{t('room.people')}</span></button>
        </nav>
        {(error || feed.error || notice) && <div className="rw-warning" role="alert">
          <span>{error || feed.error || notice}</span>
          {error || feed.error ? <button className="rw-link" onClick={() => { channels.retry(); feed.refresh() }}>{t('common.retry')}</button> :
            <button className="rw-icon" aria-label={t('common.close')} onClick={() => warn('')}><X /></button>}
        </div>}
        {page === 'library' ? <div className="rw-scroll"><Knowledge people={people} manage={settings} library={library}/></div> :
          <RoomTimeline key={page + sent} name={name} topic={topic} create={create} createLabel={createLabel} people={people}
            feed={feed} progress={page === 'progress'} focus={focus} inspect={member} advanced={advanced} active={active}/>}
        {page === 'messages' && <Composer people={people} room={id} draft={draft} change={change} progress={progress}
          review={(recipients, goal) => plan({ people: recipients, revision: directory.revision, room: id, goal })}
          post={message => { void feed.merge([message]); scrollToLatest(n => n + 1) }}
          disabled={!!error || feed.loading} configure={() => id === 'all' ? settings() : group(id)} />}
      </section>
      {!hide && <aside className="rw-side">{roster}
        <button className="rw-link" onClick={create}><Plus size={16} />{createLabel}</button></aside>}
    </div>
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
