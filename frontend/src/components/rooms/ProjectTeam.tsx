import { Capacity } from './PMLoadPanel'
import { CloudAccounts } from './CloudAccounts'
import { useCloudText } from './cloudText'
import { Cloud, BriefcaseBusiness, ChartNoAxesCombined, ExternalLink, ListTree, PlugZap, Sparkles, UsersRound, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errText, rooms, skills } from '../../lib/api'
import { itRole, itRoles, type ITRole, rolePreset } from '../../lib/itRoles'
import type { Person, RoomGroup, RoleSkill } from '../../lib/rooms'
import { eligible } from '../../lib/team'
import { useI18n, useT } from '../../store/useI18n'
import { confirmAction } from '../../store/useConfirm'
import { Avatar, Sheet, SheetTitle } from './RoomParts'
import { Plugins } from './Plugins'
import { usePluginText } from './pluginText'
import { useProjectText } from './projectTeamText'
import type { Channels } from './useChannels'
import './projectTeam.css'

function SkillInfo({ item, project }: { item: RoleSkill; project: string }) {
  const tx = useProjectText()
  const [state, setState] = useState<'ready'|'busy'|'done'>('ready')
  const [issue, warn] = useState('')
  async function copy() {
    setState('busy')
    warn('')
    try {
      await skills.create({
        name: item.name, trigger: item.trigger, status: 'draft',
        scope: project ? 'project' : 'global', projectIds: project ? [project] : [],
        description: 'AgentMux · MIT · ' + item.id,
        steps: item.steps.map((description, i) => ({ description, order: i + 1, notes: '', recommendedTools: [] })),
        constraints: item.constraints,
      })
      setState('done')
    } catch (e) { warn(errText(e)); setState('ready') }
  }
  return <details className="pt-detail">
    <summary>{tx('sources')}</summary>
    <p>{item.trigger}</p><ol>{item.steps.map(step => <li key={step}>{step}</li>)}</ol>
    {item.constraints.map(note => <p key={note}>{note}</p>)}
    <p className="rw-note">{tx('adapted')}</p>
    {item.sources.map(url => <a className="pt-source" key={url} href={url} target="_blank" rel="noopener noreferrer">
      <ExternalLink size={13}/>{url.split('/')[4]} / {url.split('/').at(-2)}</a>)}
    {state === 'done' ? <p role="status">{tx('created')}</p> :
      <button className="rw-link" disabled={state==='busy'} onClick={() => void copy()}>{tx('draft')}</button>}
    {issue && <p role="alert">{issue}</p>}
  </details>
}

export function ProjectTeam({ initialCloud, group, people, channels, close, progress, delivery, insert }: {
  initialCloud?: boolean; group: RoomGroup; people: Person[]; channels: Channels; close: () => void
  progress: (id: string, runId?: string) => void; delivery: () => void; insert: (text: string) => void
}) {
  const tx = useProjectText()
  const pl = usePluginText()
  const cloud = useCloudText()
  const t = useT()
  const lang = useI18n(s => s.lang)
  const [original] = useState(group)
  const [draft, edit] = useState(group)
  const [revision, rebase] = useState(channels.directory.revision)
  const [tab, show] = useState<'roles'|'capacity'|'plugins'|'cloud'>(initialCloud ? 'cloud' : 'roles')
  const [pluginDirty, setPluginDirty] = useState(false)
  const [catalog, setCatalog] = useState<RoleSkill[]>([])
  const [error, warn] = useState('')
  const [busy, wait] = useState(false)
  const [saved, mark] = useState(false)
  const [attempt,retry] = useState(0)
  useEffect(() => {
    let live = true
    void rooms.roleSkills().then(items => { if (live) setCatalog(items) }, e => { if (live) warn(errText(e)) })
    return () => { live = false }
  }, [attempt])
  const changed = revision !== channels.directory.revision
  const dirty = draft !== original && !saved
  const project = draft.projectId ?? ''
  const roles = draft.roles ?? {}
  const presets = draft.roleSkills ?? {}
  const projects = new Map(people.map(p => [p.project.id, p.project.name]))
  const assigned = new Set(Object.values(roles).flat())
  const available = people.filter(p => (!project || p.project.id === project) && eligible({ ...p, roomProject:project } as Person))
  function patch(next: Partial<RoomGroup>) {
    mark(false)
    warn('')
    edit({ ...draft, ...next })
  }
  async function leave(next: () => void) {
    if (pluginDirty) {
      const labels = tab === 'cloud' ? cloud : pl
      if (!await confirmAction({title:labels('tab'), message:labels('discard'),tone:'warning'})) return
      setPluginDirty(false)
    }
    if (!dirty || await confirmAction({title:tx('team'), message:tx('discard'),tone:'warning'})) next()
  }
  function switchTo(next: typeof tab) {
    if (pluginDirty) void leave(() => show(next))
    else show(next)
  }
  async function changeProject(id: string) {
    const ids = new Set(people.filter(p => !id || p.project.id === id).map(p => p.id))
    const next = Object.fromEntries(Object.entries(roles).map(([key, members]) => [key, members.filter(a => ids.has(a))]))
    if ([...assigned].some(a => !ids.has(a)) && !await confirmAction({ title: tx('project'), message:tx('change'), tone:'warning' })) return
    const roleSkills = Object.fromEntries(Object.entries(presets).filter(([role]) => next[role]?.length))
    patch({ projectId:id, roles:next, roleSkills })
  }
  function match() {
    const next = { ...roles }
    const proposed = { ...presets }
    for (const role of itRoles) {
      if (!next[role]?.length) {
        const found = available.filter(p => !assigned.has(p.id) && itRole(p.profile?.title ?? '') === role)
        if (found.length && (found.length === 1 || (role !== 'tech' && role !== 'pm'))) next[role] = found.map(p => p.id)
      }
      const item = catalog.find(s => s.role === role)
      if (item && next[role]?.length) proposed[role] = item.id
    }
    patch({ roles: next, roleSkills: proposed })
  }
  function assign(role: ITRole, ids: string[]) {
    const next = { ...presets }
    const item = catalog.find(s => s.role === role)
    if (!ids.length) delete next[role]
    else if (item && !roles[role]?.length) next[role] = item.id
    patch({ roles:{ ...roles, [role]:ids }, roleSkills:next })
  }
  async function save() {
    wait(true)
    try {
      const dir = channels.directory
      await channels.save({ ...dir, groups: dir.groups.map(g => g.id === group.id ? draft : g) },group.id)
      mark(true)
      rebase(dir.revision+1)
    } catch(e) { warn(errText(e)) }
    finally { wait(false) }
  }
  const title = tx('team') + ' · ' + group.name
  return <Sheet wide title={title} busy={busy} close={() => void leave(close)}>
    <SheetTitle title={title} busy={busy} close={() => void leave(close)}/>
    <nav className="pt-tabs">
      <button disabled={busy} aria-pressed={tab==='roles'} onClick={() => switchTo('roles')}><UsersRound size={16}/>{tx('staffing')}</button>
      <button disabled={busy} aria-pressed={tab==='capacity'} onClick={() => switchTo('capacity')}><ChartNoAxesCombined size={16}/>{tx('load')}</button>
      <button className="pt-plugins-tab" disabled={busy || dirty || changed} title={dirty ? pl('saveFirst') : undefined}
        aria-pressed={tab==='plugins'} onClick={() => switchTo('plugins')}><PlugZap size={16}/>{pl('tab')}</button>
      <button className="pt-cloud-tab" disabled={busy || dirty || changed} title={dirty ? pl('saveFirst') : undefined}
        aria-pressed={tab==='cloud'} onClick={() => switchTo('cloud')}><Cloud size={16}/>{cloud('tab')}</button>
    </nav>
    {tab==='cloud' ? <CloudAccounts group={group} people={people} busy={busy} wait={wait} changed={changed}
      mark={setPluginDirty} leave={next => void leave(next)}/> : tab==='plugins' ? <Plugins group={group} people={people} insert={insert} busy={busy} wait={wait} changed={changed}
      mark={setPluginDirty} leave={next => void leave(next)}/> : <>
    <div className="rw-scroll pt-content" key={tab}>
      {tab==='capacity' ? <Capacity room={group.id} people={people} progress={(id, runId) => void leave(() => progress(id, runId))}/> :
      <fieldset disabled={busy || changed || !catalog.length}>
        <div className="pt-bind">
          <label className="pt-project"><BriefcaseBusiness size={16}/>{tx('project')}
            <select value={project} onChange={e => void changeProject(e.target.value)}>
              <option value="">{tx('any')}</option>
              {!!project && !projects.has(project) && <option disabled value={project}>{project}</option>}
              {[...projects].map(([id,name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button className="rw-btn pt-match" onClick={match}><Sparkles/>{tx('match')}</button>
        </div>
        <p className="rw-note">{tx('scope')} {tx('rules')}</p>
        <div className="pt-grid">
          {itRoles.map(role => {
            const item = catalog.find(s => s.role === role)
            const ids = roles[role] ?? []
            const position = rolePreset(role, lang)
            const single = role === 'pm' || role === 'tech'
            return <section key={role} className="pt-role" data-role={role}>
              <header><strong title={position.duty}>{position.title}</strong><small>{ids.length || '—'}</small></header>
              <div className="pt-owners">
                {ids.map(id => {
                  const p = people.find(a => a.id === id)
                  return <button key={id} onClick={() => assign(role, ids.filter(a => a !== id))}>
                    {p && <Avatar person={p} size={22}/>}<span>{p?.name ?? id}</span><X size={13}/></button>
                })}
                {(!single || !ids.length) && <select aria-label={position.title} value="" onChange={e => assign(role, [...ids,e.target.value])}>
                  <option value="" disabled>{tx(ids.length ? 'add' : 'vacant')}</option>
                  {available.filter(p => !assigned.has(p.id)).map(p => <option key={p.id} value={p.id}>{p.name} · {p.host.name}</option>)}
                </select>}
              </div>
              {item && <>
                <label className="pt-toggle"><input className="pt-skill" data-role={role} type="checkbox" checked={presets[role]===item.id}
                  disabled={!ids.length} onChange={e => {
                    const next = { ...presets }
                    if (e.target.checked) next[role] = item.id
                    else delete next[role]
                    patch({ roleSkills: next })
                  }}/>{item.name}</label>
                <SkillInfo item={item} project={project}/>
              </>}
            </section>
          })}
        </div>
      </fieldset>}
    </div>
    <footer className="rw-actions">
      {changed || error ? <p role="alert">{changed ? tx('stale') : error}
        {!catalog.length && <button className="rw-link" onClick={() => { warn(''); retry(n => n+1) }}>{t('common.retry')}</button>}</p> :
        saved ? <small role="status">{tx('saved')}</small> : dirty && <small className="pl-save-first">{pl('saveFirst')}</small>}
      <button className="rw-btn pt-delivery" disabled={busy || dirty || changed} onClick={delivery}><ListTree/>{tx('open')}</button>
      <button className="rw-btn rw-primary pt-save" disabled={!dirty || changed || busy} onClick={() => void save()}>{t('common.save')}</button>
    </footer>
    </>}
  </Sheet>
}
