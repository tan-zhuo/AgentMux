import { Bot, ChevronRight, FolderGit2, FolderPlus, Search, Server, Settings2, UserPlus } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { statusLabel } from '../lib/agentStatus'
import type { Task } from '../lib/overview'
import { employeeCode } from '../lib/staff'
import { isDesktopKind, type Project, type Workspace } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useDialogs } from '../store/useDialogs'
import { useT } from '../store/useI18n'
import { CliMark } from './desktop/CliMark'
import { useProjectPeopleText } from './projectPeopleText'
import './projectPeople.css'

interface Props {
  project?: Project
  tasks: Task[]
  status?: 'working' | 'review' | 'waiting'
  workspace?: { id: string }
  onInspect: (agentId: string) => void
  onManage: (workspaceId?: string) => void
}

const batch = 48

export function ProjectPeople(props: Props) {
  return <Members key={props.project?.id ?? 'all'} {...props}/>
}

function Members({ project, tasks, status, workspace, onInspect, onManage }: Props) {
  const t = useT(), tx = useProjectPeopleText()
  const { projects, workspaces, servers } = useAppStore(s => s.snapshot)
  const open = useDialogs(s => s.open)
  const [selected, select] = useState('')
  const [query, search] = useState('')
  const [limit, show] = useState(batch)
  const picker = useRef<HTMLSelectElement>(null)
  const hosts = useMemo(() => new Set(servers.filter(h => !isDesktopKind(h.kind)).map(h => h.id)), [servers])
  const projectId = project?.id
  const spaces = useMemo(() => projectId ? workspaces.filter(w => w.projectId === projectId) : workspaces, [workspaces, projectId])
  const names = useMemo(() => {
    const byProject = new Map(projects.map(p => [p.id, p.name]))
    const label = (w: Workspace) => {
      const name = w.name || w.remotePath
      const owner = !projectId && byProject.get(w.projectId)
      return owner ? owner + ' / ' + name : name
    }
    const seen = new Set<string>(), duplicates = new Set<string>()
    for (const w of spaces) {
      const name = label(w)
      if (seen.has(name)) duplicates.add(name)
      seen.add(name)
    }
    return new Map(spaces.map(w => {
      const name = label(w)
      return [w.id, duplicates.has(name) ? name + ' · ' + w.id.slice(0, 8) : name]
    }))
  }, [spaces, projectId, projects])
  const counts = useMemo(() => {
    const bySpace = new Map<string, number>()
    for (const { workspace } of tasks) bySpace.set(workspace.id, (bySpace.get(workspace.id) ?? 0) + 1)
    return bySpace
  }, [tasks])
  const current = spaces.find(w => w.id === selected)
  const destination = current ?? spaces.find(w => hosts.has(w.serverId))
  const canAdd = destination && hosts.has(destination.serverId)
  const term = query.trim().toLowerCase()
  const visible = tasks.filter(({ workspace, agent, cli, state }) =>
    (!status || state === status) && (!current || workspace.id === current.id) && (!term ||
      [agent.name, employeeCode(agent.employeeNo), cli].some(value => value.toLowerCase().includes(term))))
  function choose(id: string) {
    select(id)
    search('')
    show(batch)
  }
  useLayoutEffect(() => {
    if (!workspace) return
    choose(workspace.id)
    picker.current?.focus({preventScroll:true})
    picker.current?.scrollIntoView({block:'center'})
  }, [workspace])
  function created(w: Workspace) {
    if (w.projectId === projectId) choose(w.id)
  }
  const manage = <button type="button" className="am-button pj-people-manage" data-variant="subtle" data-size="sm" onClick={() => onManage(current?.id)}>
    <Settings2 size={16}/>{tx('manage')}
  </button>
  const addWorkspace = !projectId ? null : hosts.size ?
    <button type="button" className="am-button pj-add-workspace" data-size="sm" data-variant={!spaces.length ? 'primary' : undefined}
      onClick={() => open({ kind: 'workspace', projectId, onSaved: created })}><FolderPlus size={16}/>{t('workspace.new')}</button> :
    <button type="button" className="am-button pj-add-host" data-size="sm" data-variant="primary"
      onClick={() => open({ kind: 'server' })}><Server size={16}/>{t('server.addHost')}</button>

  if (!spaces.length) return <section className="pj-people">
    <div className="pj-people-empty">
      <FolderGit2 size={32}/><strong>{tx('noWorkspace')}</strong>
      {project && <p>{tx(hosts.size ? 'setup' : 'connect')}</p>}
      <div className="pj-people-actions">{addWorkspace}{manage}</div>
    </div>
  </section>

  return <section className="pj-people">
    <div className="pj-people-bar">
      <select ref={picker} className="am-input pj-workspace" aria-label={t('agent.workspace')} value={current?.id ?? ''}
        title={current?.remotePath} onChange={e => choose(e.target.value)}>
        <option value="">{t('control.workspaces')} ({spaces.length}) · {tasks.length} Agent</option>
        {spaces.map(w => <option key={w.id} value={w.id}>{names.get(w.id)} · {counts.get(w.id) ?? 0} Agent</option>)}
      </select>
      {manage}
      {project && <div className="pj-people-actions">
        {addWorkspace}
        {canAdd && <button type="button" className="am-button pj-add-agent" data-size="sm" data-variant="primary"
          title={t('agent.new') + ' · ' + names.get(destination.id)}
          onClick={() => open({ kind: 'agent', workspaceId: destination.id })}><UserPlus size={16}/>{t('agent.new')}</button>}
      </div>}
    </div>
    {project && !canAdd && <p className="pj-people-warning" role="status">{tx('missing')}</p>}
    {(tasks.length > 8 || query) && <label className="pj-people-search">
      <Search size={16}/>
      <input type="search" aria-label={tx('search')} placeholder={tx('search')} value={query}
        onChange={e => { search(e.target.value); show(batch) }}/>
    </label>}
    {visible.length > 0 ? <div className="pj-people-grid">
      {visible.slice(0, limit).map(task => {
        const { agent, cli, workspace, disconnected, state } = task
        const code = employeeCode(agent.employeeNo)
        const status = statusLabel(task, t)
        return <button type="button" className="pj-person" key={agent.id} data-agent={agent.id}
          data-state={disconnected ? 'offline' : agent.status === 'error' ? 'failed' : state}
          onClick={() => onInspect(agent.id)}>
          <CliMark cli={cli}/>
          <span className="pj-person-name">
            <strong title={agent.name}>{agent.name}</strong>
            <small>{[code, cli].filter(Boolean).join(' · ')}</small>
          </span>
          <span className="pj-person-status">{status}</span>
          <span className="pj-person-space" title={[names.get(workspace.id), workspace.remotePath].join(' · ')}>
            <FolderGit2 size={15}/><span>{names.get(workspace.id)}</span><ChevronRight size={15}/>
          </span>
        </button>
      })}
    </div> : <div className="pj-people-empty" role="status">
      <Bot size={30}/><strong>{t(term || status ? 'overview.noResults' : 'overview.empty')}</strong>
      {term ? <button type="button" className="am-button" data-size="sm" onClick={() => search('')}>{t('overview.clear')}</button>
        : project && !status && canAdd && <p>{tx('add')}</p>}
    </div>}
    {visible.length > limit && <button type="button" className="am-button pj-people-more" data-size="sm"
      onClick={() => show(limit + batch)}>{tx('more')} · {limit} / {visible.length}</button>}
  </section>
}
