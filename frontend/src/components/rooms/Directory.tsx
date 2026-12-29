import { ArrowLeft, Building2, ChevronRight, Hash, Network, Pencil, Plus, Search, Star, Trash2, X } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errText } from '../../lib/api'
import type { Task } from '../../lib/overview'
import { newRoomId, type RoomDepartment, type RoomDirectory } from '../../lib/rooms'
import { confirmAction } from '../../store/useConfirm'
import { useI18n, useT } from '../../store/useI18n'
import { Button, Field, inputClass, textareaClass } from '../ui'
import { descendants, hierarchy, removeDepartment, roster, saveDepartment, type Person } from './directoryData'
import { directoryText } from './directoryText'
import { Avatar } from './RoomParts'
import { MemberSettings } from './MemberSettings'
import './directory.css'

type Page = 'people' | 'department' | 'group' | 'member'
type Editor = { view: Exclude<Page, 'people'>; id: string }
type Tab = 'departments' | 'reports' | 'groups'
type Props = {
  directory: RoomDirectory
  tasks: Task[]
  view: Page
  id: string
  save: (next: RoomDirectory, roomId?: string) => Promise<void>
  close: () => void
  library: (panel: 'skills' | 'memory') => void
}

function useText() {
  return directoryText(useI18n(s => s.lang))
}

function Header({ children, close, back }: { children: ReactNode; close: () => void; back?: () => void }) {
  const t = useT()
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    // Switching between the list and editor unmounts the focused button.
    if (document.activeElement === document.body) title.current?.focus({ preventScroll: true })
  }, [])
  return <header className="rd-head">
    {back && <button className="am-icon-btn" onClick={back} aria-label={t('team.back')}><ArrowLeft size={19} /></button>}
    <h2 ref={title} tabIndex={-1}>{children}</h2>
    <button className="am-icon-btn rd-close" onClick={close} aria-label={t('common.close')}><X size={19} /></button>
  </header>
}

function SearchBox({ value, change }: { value: string; change: (value: string) => void }) {
  const tx = useText()
  return <label className="rd-search">
    <Search size={16} />
    <input className={inputClass} type="search" value={value} placeholder={tx('search')} aria-label={tx('search')}
      onChange={e => change(e.target.value)} />
  </label>
}

function match(person: Person, query: string) {
  const q = query.toLowerCase().trim()
  return [person.name, person.agent.name, person.host.name, person.project.name, person.workspace.name,
    person.workspace.remotePath, person.profile.title, person.department].some(value => value?.toLowerCase().includes(q))
}

function Identity({ person, detail }: { person: Person; detail?: string }) {
  const { name, profile, cli, host, project, workspace } = person
  const context = [detail, cli, host.name, project.name].filter(Boolean).join(' · ')
  return <>
    <Avatar person={person} />
    <span className="rd-description">
      <strong title={name}>{name}{profile.title && <small>{profile.title}</small>}</strong>
      <span title={context + ' · ' + workspace.remotePath}>{context}</span>
    </span>
  </>
}

function TeamList({ directory, tasks, close, tab, choose, open }: Pick<Props, 'directory' | 'tasks' | 'close'> & {
  tab: Tab; choose: (next: Tab) => void; open: (editor: Editor) => void
}) {
  const tx = useText()
  const [query, search] = useState('')
  const people = useMemo(() => roster(tasks, directory), [tasks, directory])
  const shown = new Set(people.filter(p => match(p, query)))
  const membersByDepartment = new Map<string, Person[]>()
  for (const p of shown) {
    const members = membersByDepartment.get(p.profile.departmentId) ?? []
    members.push(p)
    membersByDepartment.set(p.profile.departmentId, members)
  }
  const byId = new Map(people.map(p => [p.id, p]))
  const row = (p: Person, depth: number) => {
    const manager = byId.get(p.parentId)
    const detail = tab === 'reports' ? p.department : manager ? '↑ ' + manager.name : undefined
    return <button key={p.id} className="rd-row" onClick={() => open({ view: 'member', id: p.id })}
      style={{ paddingInlineStart: 10 + Math.min(depth, 5) * 14 }}>
      {depth > 0 && <span className="rd-branch" aria-hidden />}
      <Identity person={p} detail={detail} /><ChevronRight size={16} />
    </button>
  }

  return <>
    <Header close={close}>{tx('organization')} <small>{people.length}</small></Header>
    <nav className="rd-tabs">
      {([['departments', Building2], ['reports', Network], ['groups', Hash]] as const).map(([key, Icon]) =>
        <button key={key} aria-pressed={tab === key} onClick={() => choose(key)}><Icon size={15} />{tx(key)}</button>)}
    </nav>
    {tab !== 'groups' && <div className="rd-filter"><SearchBox value={query} change={search} /></div>}
    <div key={tab} className="rd-body">
      {tab === 'groups' ? <>
        {directory.groups.map(g => <button key={g.id} className="rd-row" onClick={() => open({ view: 'group', id: g.id })}>
          <span className="rd-avatar"><Hash size={18} /></span>
          <span className="rd-description">
            <strong>{g.name}</strong>
            <span>{[byId.get(g.leaderId)?.name, g.topic].filter(Boolean).join(' · ')}</span>
          </span>
          <small>{g.memberIds.length}</small><ChevronRight size={16} />
        </button>)}
        {!directory.groups.length && <p className="rd-blank">{tx('noGroups')}</p>}
      </> : tab === 'reports' ?
        hierarchy(people).filter(({ item }) => shown.has(item)).map(({ item, depth }) => row(item, query ? 0 : depth)) :
        [...hierarchy(directory.departments), { item: { id: '', name: tx('unassigned') }, depth: 0 }].map(({ item, depth }) => {
          const members = membersByDepartment.get(item.id) ?? []
          if (!members.length && (query || !item.id)) return null
          const label = <><Building2 size={15} /><strong>{item.name}</strong><small>{members.length}</small></>
          return <section key={item.id} className="rd-section" style={{ marginInlineStart: Math.min(depth, 5) * 12 }}>
            {item.id ? <button className="rd-dept" onClick={() => open({ view: 'department', id: item.id })}
              title={tx('editDepartment')}>{label}<Pencil size={14} /></button> : <div className="rd-dept">{label}</div>}
            {members.map(p => row(p, 0))}
          </section>
        })}
      {tab !== 'groups' && !shown.size && <p className="rd-blank">{tx(people.length ? 'noMatch' : 'noMembers')}</p>}
    </div>
    {tab !== 'reports' && <footer className="rd-footer">
      <Button variant="primary" onClick={() => open({ view: tab === 'groups' ? 'group' : 'department', id: '' })}>
        <Plus size={16} />{tx(tab === 'groups' ? 'create' : 'addDepartment')}
      </Button>
    </footer>}
  </>
}

function Membership({ people, departments, selected, update, lead, makeLead }: {
  people: Person[]; departments: RoomDepartment[]; selected: string[]
  update: (ids: string[]) => void; lead: string; makeLead?: (id: string) => void
}) {
  const tx = useText()
  const [query, search] = useState('')
  const [scope, setScope] = useState('')
  const include = descendants(departments, scope)
  const shown = people.filter(p => (!scope || include.has(p.profile.departmentId)) && match(p, query))
  const ids = new Set(selected)
  const full = shown.every(p => ids.has(p.id))
  const filteredIds = new Set(shown.map(p => p.id))
  return <>
    <div className="rd-line">
      <strong>{tx('members')} · {ids.size}</strong>
      {!!shown.length && <button className="rd-action"
        onClick={() => update(full ? selected.filter(id => !filteredIds.has(id)) : [...new Set([...selected, ...filteredIds])])}>
        {tx(full ? 'clear' : 'selectAll')} ({shown.length})
      </button>}
    </div>
    <p className="rd-note">{tx(makeLead ? 'groupHint' : 'selectionHint')}</p>
    <div className="rd-toolbar">
      <SearchBox value={query} change={search} />
      {departments.length > 0 && <select className={inputClass} value={scope} onChange={e => setScope(e.target.value)}
        aria-label={tx('departments')}>
        <option value="">{tx('allDepartments')}</option>
        {hierarchy(departments).map(({item, depth}) => <option key={item.id} value={item.id}>{'— '.repeat(depth)}{item.name}</option>)}
      </select>}
    </div>
    {shown.map(p => <div className="rd-choice" key={p.id} data-selected={ids.has(p.id)}>
      <label className="rd-row">
        <input type="checkbox" checked={ids.has(p.id)}
          onChange={e => update(e.target.checked ? [...selected, p.id] : selected.filter(id => id !== p.id))} />
        <Identity person={p} detail={p.department} />
      </label>
      {makeLead && <button aria-pressed={lead === p.id} className="rd-star"
        title={tx(lead === p.id ? 'clearLead' : 'addLead')} aria-label={tx(lead === p.id ? 'clearLead' : 'addLead') + ' · ' + p.name}
        onClick={() => {
          if (!ids.has(p.id)) update([...selected, p.id])
          makeLead(lead === p.id ? '' : p.id)
        }}><Star fill={lead === p.id ? 'currentColor' : 'none'} size={17} />{lead === p.id && <small>{tx('lead')}</small>}</button>}
    </div>)}
    {!shown.length && <p className="rd-blank">{tx(people.length ? 'noMatch' : 'noMembers')}</p>}
  </>
}

function DirectoryEditor({ view, id, directory, tasks, save, close, back, library }: Props & { back?: () => void }) {
  const tx = useText()
  const t = useT()
  const [base] = useState(directory)
  const people = useMemo(() => roster(tasks, base), [tasks, base])
  const person = view === 'member' ? people.find(p => p.id === id) : undefined
  const group = view === 'group' ? base.groups.find(g => g.id === id) : undefined
  const department = view === 'department' ? base.departments.find(d => d.id === id) : undefined
  const [targetId] = useState(() => id || newRoomId())
  const [original] = useState(() => ({
    name: group?.name ?? department?.name ?? '', topic: group?.topic ?? '', parentId: department?.parentId ?? '',
    profile: person?.profile, lead: group?.leaderId ?? '',
    ids: group?.memberIds ?? (department ? base.profiles.filter(p => p.departmentId === id).map(p => p.agentId) : []),
  }))
  const [draft, setDraft] = useState(original)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const { ids, profile, lead, topic, parentId } = draft
  const name = draft.name.trim()
  const editGroup = view === 'group'
  const title = view === 'member' ? tx('member') : editGroup ? tx(id ? 'edit' : 'create') : tx(id ? 'editDepartment' : 'addDepartment')
  const action = id ? t('common.save') : tx(editGroup ? 'create' : 'addDepartment')
  const available = new Set(people.map(p => p.id))
  const inactive = original.ids.filter(id => !available.has(id))
  const conflict = base.revision !== directory.revision || (view === 'member' && !person) || ids.some(i => !available.has(i) && !original.ids.includes(i))
    || (!!id && (editGroup ? !group : view === 'department' && !department))
  const blocked = descendants(base.departments, id)
  const dirty = JSON.stringify(draft) !== JSON.stringify(original)
  const taken = (a: string, b: string) => !!a && a.toLowerCase() === b.toLowerCase()
  const nickname = profile?.nickname.trim() ?? ''
  const issue = conflict ? tx('conflict') : view === 'member' ?
    (/^#\p{Nd}+$/u.test(nickname.normalize('NFKC')) ? t('room.reservedCode')
      : /[@＠]/.test(nickname) ? tx('reserved')
      : people.some(p => p.id !== id && taken(nickname, p.name)) ? tx('taken') : '')
    : editGroup && base.groups.some(g => g.id !== id && taken(name, g.name)) ? tx('taken')
    : !editGroup && base.departments.some(d => d.id !== id && d.parentId === parentId && taken(name, d.name)) ? tx('taken')
    : editGroup && !!name && !ids.length ? tx('needMembers') : ''

  function change(fields: Partial<typeof draft>) {
    setDraft(prev => ({ ...prev, ...fields }))
    setFailure('')
  }
  async function leave(next: () => void) {
    if (busy) return
    if (!dirty || await confirmAction({ title, message: tx('discard'), tone: 'warning', confirmLabel: tx('discardAction') })) next()
  }
  async function persist(next: RoomDirectory, roomId?: string) {
    if (busy || conflict) return
    setBusy(true)
    try { await save(next, roomId) }
    catch (e) { setFailure(errText(e).includes('knowledge: department_in_use') ? t('room.deptFiles') : errText(e)) }
    finally { setBusy(false) }
  }
  function submit() {
    if (issue || !dirty) return
    if (view === 'member' && profile) {
      const next = { ...profile, title: profile.title.trim(), duty: profile.duty.trim(), nickname }
      void persist({ ...base, profiles: [...base.profiles.filter(p => p.agentId !== id), next] })
    } else if (name && editGroup) {
      const roles = group?.roles && Object.fromEntries(Object.entries(group.roles)
        .map(([role, assigned]) => [role, assigned.filter(key => ids.includes(key))]))
      const next = { ...group, roles, id: targetId, name, topic: topic.trim(), leaderId: lead, memberIds: ids }
      const groups = group ? base.groups.map(g => g.id === id ? next : g) : [...base.groups, next]
      void persist({ ...base, groups }, targetId)
    } else if (name && view === 'department') {
      void persist(saveDepartment(base, { id: targetId, name, parentId }, ids))
    }
  }
  async function remove() {
    if (!group && !department) return
    const label = tx(editGroup ? 'remove' : 'removeDepartment')
    const ok = await confirmAction({
      title: label + ' · ' + (group?.name ?? department?.name), message: tx(editGroup ? 'removeGroup' : 'movePeople'),
      points: department && base.knowledge?.some(doc => doc.departmentId === id)
        ? [t('room.dropDeptKnowledge', { n: base.knowledge.filter(doc => doc.departmentId === id).length })] : undefined,
      confirmLabel: label,
    })
    if (!ok) return
    if (group) await persist({ ...base, groups: base.groups.filter(g => g.id !== id) }, 'all')
    else if (department) await persist(removeDepartment(base, department))
  }

  return <>
    <Header close={() => void leave(close)} back={back && (() => void leave(back))}>{title}</Header>
    <div className="rd-body" inert={busy}>
      {view === 'member' ? person && profile && <MemberSettings directory={base} people={people} profile={profile}
        person={person} update={p => change({ profile: p })} library={panel => void leave(() => library(panel))} /> : <>
        <div className="rd-fields">
          <Field label={tx(editGroup ? 'groupName' : 'departmentName')}>
            <input value={draft.name} className={inputClass} maxLength={60} onChange={e => change({ name: e.target.value })} />
          </Field>
          {editGroup ? <Field label={tx('lead')}>
            <select className={inputClass} value={lead} onChange={e => change({ lead: e.target.value })}>
              <option value="">{tx('noLead')}</option>
              {lead && !people.some(p => p.id === lead) && <option disabled value={lead}>{t('room.staffInactive')}</option>}
              {people.filter(p => ids.includes(p.id)).map(p =>
                <option key={p.id} value={p.id}>{p.name} · {p.host.name}</option>)}
            </select>
          </Field> : <Field label={tx('parentDepartment')}>
            <select className={inputClass} value={parentId} onChange={e => change({ parentId: e.target.value })}>
              <option value="">{tx('rootDepartment')}</option>
              {hierarchy(base.departments).filter(({item}) => !blocked.has(item.id)).map(({item, depth}) =>
                <option key={item.id} value={item.id}>{'— '.repeat(depth)}{item.name}</option>)}
            </select>
          </Field>}
          {editGroup && <Field label={tx('groupTopic')}>
            <textarea className={textareaClass} rows={2} maxLength={500} value={topic} onChange={e => change({ topic: e.target.value })} />
          </Field>}
        </div>
        {inactive.length > 0 && <div className="rd-absent">
          <p className="rd-note">{t('room.staffKeep')}</p>
          {inactive.map(key => <label key={key} className="rd-row">
            <input type="checkbox" checked={ids.includes(key)} onChange={e =>
              change(e.target.checked ? { ids: [...ids, key] } :
                { ids: ids.filter(i => i !== key), lead: key === lead ? '' : lead })}/>
            {base.profiles.find(p => p.agentId === key)?.nickname || t('room.staffInactive') + ' · ' + key.slice(0, 8)}
          </label>)}
        </div>}
        <Membership people={people} departments={base.departments} selected={ids} lead={lead}
          update={memberIds => change({ ids: memberIds, lead: memberIds.includes(lead) ? lead : '' })}
          makeLead={editGroup ? leader => change({ lead: leader }) : undefined} />
      </>}
    </div>
    {(issue || failure) && <div className="rd-error" role="alert">{issue || failure}</div>}
    <footer className="rd-footer">
      {!!id && view !== 'member' && <button className="am-icon-btn rd-delete" title={tx(editGroup ? 'remove' : 'removeDepartment')}
        aria-label={tx(editGroup ? 'remove' : 'removeDepartment')} disabled={busy || conflict} onClick={() => void remove()}>
        <Trash2 size={17} />
      </button>}
      <Button disabled={busy} onClick={() => void leave(back ?? close)}>{t('common.cancel')}</Button>
      <Button variant="primary" disabled={busy || !!issue || !dirty || (view !== 'member' && !name)}
        onClick={submit}>{busy ? t('common.saving') : action}</Button>
    </footer>
  </>
}

export function Directory(props: Props) {
  const [tab, choose] = useState<Tab>('departments')
  const [editor, open] = useState<Editor>()
  const page = editor ?? props
  return <div className="rd-panel">
    {page.view === 'people' ? <TeamList {...props} tab={tab} choose={choose} open={open} /> :
      <DirectoryEditor key={page.view + page.id} {...props} id={page.id} view={page.view}
        back={editor && (() => open(undefined))} />}
  </div>
}
