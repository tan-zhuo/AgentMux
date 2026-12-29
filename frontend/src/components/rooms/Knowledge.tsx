import { Building2, ClipboardCheck, ChevronDown, FileText, FolderOpen, History, Library, Network, Pencil, Plus, ShieldCheck, Trash2, Zap } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { errText } from '../../lib/api'
import { newRoomId, type Person, type RoomDirectory, type RoomKnowledge } from '../../lib/rooms'
import { confirmAction } from '../../store/useConfirm'
import { useAppStore } from '../../store/useAppStore'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { audienceText } from './changeAudienceText'
import { hierarchy } from './directoryData'
import { directoryText } from './directoryText'
import { Avatar, Sheet, SheetTitle } from './RoomParts'
import type { Channels, RoomSearchTarget } from './useChannels'
import { LibraryFiles } from './LibraryFiles'
import { EmployeePreview } from './LibraryLookup'
import { ProfileButton } from './MemberProfile'
import { libraryText } from './libraryFilesText'
import './knowledge.css'

type Scope = 'company' | 'project' | 'department' | 'personal'
type Props = {
  initial?: RoomSearchTarget
  openLLM: () => void
  directory: RoomDirectory
  people: Person[]
  write: (doc: RoomKnowledge) => void
  align: (doc: RoomKnowledge) => void
  manage: (id: string) => void
  library: (tool: 'skills' | 'memory') => void
}

export function Knowledge({ initial, directory, people, write, align, manage, library, openLLM }: Props) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const tx = audienceText(lang)
  const files = libraryText(lang)
  const [preview, inspect] = useState(false)
  const [scope, choose] = useState<Scope>(initial?.scope ?? 'company')
  const [dept, select] = useState(initial?.scope === 'department' ? initial.scopeId ?? '' : '')
  const projects = useAppStore(s => s.snapshot.projects)
  const [selection, pick] = useState(initial?.scope === 'project' ? initial.scopeId ?? '' : '')
  const project = projects.find(p => p.id === selection) ?? projects.find(p => p.id === people[0]?.project.id) ?? projects[0]
  const inProject = scope === 'project'
  const recipients = inProject ? people.filter(p => p.project.id === project?.id) : []
  const [term, search] = useState('')
  const [opened, expand] = useState(initial?.kind === 'knowledge' ? initial.id : '')
  const location = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    location.current?.focus({ preventScroll: true })
    location.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
  }, [])
  const sections = hierarchy(directory.departments)
  const department = sections.find(row => row.item.id === dept) ?? sections[0]
  const deptId = scope === 'department' ? department?.item.id : ''
  const entries = inProject ? (directory.projectKnowledge ?? []).filter(doc => doc.projectId === project?.id) :
    (directory.knowledge ?? []).filter(doc => !doc.projectId && doc.departmentId === deptId)
  const query = term.trim().toLowerCase()
  const visible = entries.filter(doc => [doc.title, doc.body].some(value => value.toLowerCase().includes(query)))
  const group = scope === 'department'
  const staff = scope === 'personal'
  const scopeId = inProject ? project?.id ?? '' : deptId ?? ''
  const target = inProject ? project?.name : group ? department?.item.name : ''
  if (preview) return <EmployeePreview people={people} revision={directory.revision} back={() => inspect(false)}/>
  return <div className="rk-library rw-scroll">
    <div className="rk-switch">
      {([['company', Building2], ['project', FolderOpen], ['department', Network], ['personal', Zap]] as const).map(([s, Icon]) =>
        <button data-scope={s} key={s} aria-pressed={s === scope}
          onClick={() => { choose(s); expand(''); search('') }}>
          <Icon size={19}/><strong>{t(`room.${s}`)}</strong>
        </button>)}
    </div>
    <section key={scope} className="rk-section">
      {group && department && <label className="rk-department">
        <span>{t('room.departmentPick')}</span>
        <select value={deptId} onChange={e => { select(e.target.value); search(''); expand('') }}>
          {sections.map(({ item, depth }) => <option key={item.id} value={item.id}>{'— '.repeat(depth) + item.name}</option>)}
        </select>
      </label>}
      {inProject && project && <label className="rk-department rk-project">
        <span>{t('room.projectPick')}</span>
        <select value={project.id} onChange={e => { pick(e.target.value); search(''); expand('') }}>
          {projects.map(p => <option key={p.id} value={p.id}>{p.name} · {p.id.slice(0, 8)}</option>)}
        </select>
      </label>}
      <p className="rw-note">{staff ? t('room.scopePersonal') : files(scope)}</p>
      {inProject && project && <small className="rk-recipients">{t('room.projectUsers',
        { n: recipients.length, k: new Set(recipients.map(p => p.host.id)).size })}</small>}
      {staff ? <>
        <div className="rk-tools">{(['skills', 'memory'] as const).map(key =>
          <button key={key} className="rw-btn" onClick={() => library(key)}>
            {key === 'skills' ? <Zap/> : <Library/>}{t(`tools.${key}`)}</button>)}</div>
        {people.map(p => <div key={p.id} className="rw-resource-entry">
          <ProfileButton person={p}><Avatar person={p}/></ProfileButton>
          <button className="rw-resource" onClick={() => manage(p.id)}>
            <span><strong>{p.name}</strong>
            <small>{[p.department, p.profile?.title, t('room.resources', { n: p.profile?.skillIds?.length ?? 0, k: p.profile?.memoryIds?.length ?? 0 })].filter(Boolean).join(' · ')}</small></span>
            <Pencil size={16}/>
          </button>
        </div>)}
        {!people.length && <p className="rk-empty">{t('room.empty')}</p>}
      </> : inProject && (!project || !directory.projectKnowledge) ? <div className="rk-empty">
        <FolderOpen size={30}/>{t(directory.projectKnowledge ? 'tree.noProjects' : 'room.projectUpgrade')}
      </div> : group && !department ? <div className="rk-empty"><Network size={30}/><p>{t('room.needDept')}</p>
        <button className="rw-link" onClick={() => manage('')}>{t('room.people')}</button></div> : <>
        <LibraryFiles key={scope + '/' + scopeId} scope={{ scope, scopeId }} openLLM={openLLM}
          initial={initial?.kind === 'file' && initial.scope === scope && (initial.scopeId ?? '') === scopeId ? initial : undefined}
          label={[t(`room.${scope}`), target, scopeId.slice(0, 8)].filter(Boolean).join(' · ')}
          asEmployee={people.length ? () => inspect(true) : undefined} term={term} search={search}>
          <button type="button" className="rw-btn rw-primary rk-new" disabled={entries.length >= 8}
            onClick={() => write({ id: newRoomId(), title: '', body: '', enabled: false, departmentId: deptId,
              ...(inProject && { projectId: project.id }) })}>
            <Plus/>{t('room.newDoc')}</button>
        </LibraryFiles>
        <div className="rl-heading rk-notes"><h3>{files('notes')}</h3><small>{entries.length} / 8</small>
          <small>{t('room.docCount', { n: entries.filter(doc => doc.enabled).length })}</small></div>
        {visible.map(doc => <article className="rk-document" key={doc.id} data-id={doc.id}
          ref={initial?.kind === 'knowledge' && initial.id === doc.id ? location : undefined} tabIndex={-1}>
          <header>
            <button className="rk-read" aria-expanded={opened === doc.id} onClick={() => expand(opened === doc.id ? '' : doc.id)}>
              <FileText size={19}/><strong>{doc.title}</strong>
              {doc.projectId && <small className="rk-version">v{doc.version}</small>}
              <small data-on={doc.enabled}>{t(doc.enabled ? 'room.docOn' : 'room.docOff')}</small><ChevronDown size={15}/>
            </button>
            <button className="rw-icon" title={t('room.editDoc')} aria-label={t('room.editDoc') + ' ' + doc.title} onClick={() => write(doc)}><Pencil/></button>
          </header>
          <p className={opened !== doc.id ? 'line-clamp-2' : ''}>{doc.body}</p>
          {inProject && doc.enabled && !!doc.version && <button className="rw-link rk-align"
            aria-label={tx('version') + ' · ' + doc.title + ' · v' + doc.version} onClick={() => align(doc)}>
            <ClipboardCheck size={15}/>{tx('version')}
          </button>}
        </article>)}
        {!visible.length && <p className="rk-notes-empty">{entries.length ? t('room.noResults') : files('noNotes')}</p>}
        <p className="rk-visibility"><ShieldCheck size={16}/>{files('admin')}</p>
      </>}
    </section>
  </div>
}

export function KnowledgeEditor({ doc, channels, close }: { doc: RoomKnowledge; channels: Channels; close: () => void }) {
  const t = useT()
  const tx = directoryText(useI18n(s => s.lang))
  const [base] = useState(channels.directory)
  const [draft, update] = useState(doc)
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const fmt = useFmt()
  const project = useAppStore(s => s.snapshot.projects.find(p => p.id === doc.projectId))
  const missing = !!doc.projectId && !project
  const docs = (doc.projectId ? base.projectKnowledge : base.knowledge) ?? []
  const editing = docs.some(item => item.id === doc.id)
  const group = base.departments.find(d => d.id === doc.departmentId)
  const title = t(editing ? 'room.editDoc' : 'room.newDoc')
  const conflict = channels.directory.revision !== base.revision
  const dirty = doc.title !== draft.title || doc.body !== draft.body || doc.enabled !== draft.enabled
  async function dismiss() {
    if (busy) return
    if (!dirty || await confirmAction({ title: t('room.discardDoc'), message: draft.title.trim() || title,
      confirmLabel: tx('discardAction'), tone: 'warning' })) close()
  }
  async function restore(previous: RoomKnowledge) {
    if (dirty && !await confirmAction({ title: t('room.discardDoc'), message: draft.title.trim() || title,
      confirmLabel: t('room.docRestore'), tone: 'warning' })) return
    update({ ...doc, title: previous.title, body: previous.body, enabled: false })
    document.querySelector<HTMLTextAreaElement>('.rk-editor .rk-body')?.focus()
  }
  async function save(remove = false) {
    if (busy || conflict || missing) return
    if (remove && !(await confirmAction({ title: t(doc.projectId ? 'room.removeProjectDoc' : 'room.removeDoc'), message: doc.title, confirmLabel: t('common.delete'), tone: 'danger' }))) return
    wait(true)
    warn('')
    try {
      const knowledge = remove ? docs.filter(item => item.id !== doc.id) :
        editing ? docs.map(item => item.id === doc.id ? draft : item) : [draft, ...docs]
      await channels.save(doc.projectId ? { ...base, projectKnowledge: knowledge } : { ...base, knowledge })
      close()
    } catch (e) { warn(errText(e)) }
    finally { wait(false) }
  }
  return <Sheet title={title} close={dismiss} busy={busy} wide>
    <SheetTitle title={title} close={dismiss} busy={busy}/>
    <div className="rk-editor rw-scroll">
      <small>{t('room.targetGroup')} · {doc.projectId
        ? t('room.project') + ' · ' + (project ? project.name + ' · ' + project.id.slice(0, 8) : tx('unavailable'))
        : group?.name || t('room.company')}{doc.version && ' · v' + doc.version}</small>
      <label className="rk-title">{t('room.docTitle')}
        <input maxLength={80} value={draft.title} disabled={busy} onChange={e => update({ ...draft, title: e.target.value })}/></label>
      <label>{t('room.docBody')} <small>{draft.body.length} / 2000</small>
        <textarea className="rk-body" value={draft.body} rows={9} maxLength={2000} disabled={busy}
          onChange={e => update({ ...draft, body: e.target.value })}/></label>
      <label className="rk-enable-row"><input className="rk-enable" type="checkbox" checked={draft.enabled}
        disabled={busy} onChange={e => update({ ...draft, enabled: e.target.checked })}/>{t('room.enableDoc')}</label>
      <p className="rw-note">{t(doc.projectId ? 'room.projectHelp' : group ? 'room.scopeDepartment' : 'room.scopeCompany')}</p>
      {!!doc.history?.length && <details className="rk-history">
        <summary><History size={16}/>{t('room.docHistory')} · {doc.history.length}<ChevronDown size={16}/></summary>
        <p className="rw-note">{t('room.docHistoryHint')}</p>
        {doc.history.map(old => <details key={old.version} className="rk-revision">
          <summary><b>v{old.version}</b><span>{old.title}</span>
            {old.editedAt && <time>{fmt.dateTime(old.editedAt)}</time>}<ChevronDown size={14}/></summary>
          <p>{old.body}</p>
          <button className="rw-link rk-restore" type="button" disabled={busy || conflict || missing}
            onClick={() => void restore(old)}>{t('room.docRestore')}</button>
        </details>)}
      </details>}
      <p className="rk-visibility"><ShieldCheck size={16}/>{t('room.knowVisibility')}</p>
      {(missing || conflict || error) && <p role="alert">{missing ? tx('unavailable') : conflict ? tx('conflict') : error}</p>}
    </div>
    <footer className="rw-actions">
      {editing && <button className="rw-icon" aria-label={t('common.delete')} disabled={busy || conflict || missing} onClick={() => void save(true)}><Trash2/></button>}
      <button className="rw-btn" disabled={busy} onClick={dismiss}>{t('common.cancel')}</button>
      <button className="rw-btn rw-primary rk-save" disabled={busy || conflict || missing || !dirty || !draft.title.trim() || !draft.body.trim()}
        onClick={() => void save()}>{t('common.save')}</button>
    </footer>
  </Sheet>
}
