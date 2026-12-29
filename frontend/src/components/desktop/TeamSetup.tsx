import {
  ChevronDown, Ellipsis, Folder, GitBranch, Plus, Server, Users,
} from 'lucide-react'
import type { Task } from '../../lib/overview'
import { sharedWorkspace, type TeamMember, type TeamRequest } from '../../lib/team'
import { useAppStore } from '../../store/useAppStore'
import { useT } from '../../store/useI18n'
import { BrandIcon } from '../BrandIcon'
import { CliMark } from './CliMark'
import { PlannerNote } from './TeamControls'
import { TeamFlow } from './TeamFlow'

interface Props {
  active: boolean
  projectId?: string
  missingEntry: boolean
  onProject: (id: string) => void
  choices: Task[]
  request: TeamRequest
  update: (request: TeamRequest) => void
  create: () => void
  createLabel: string
  busy: boolean
}

export function TeamSetup({ projectId, active, missingEntry, onProject, choices, request, update, busy, create, createLabel }: Props) {
  const t = useT()
  const projects = useAppStore((s) => s.snapshot.projects)
  const { members, goal, mode, git, planner } = request
  const selected = members.map((m) => choices.find((a) => a.agent.id === m.agentId))
  const assigned = selected.filter((a): a is Task => !!a)
  const hostCount = new Set(assigned.map(a => a.host.id)).size
  const duplicate = sharedWorkspace(selected)
  const grouped = new Map<string, Task[]>()
  if (projectId) grouped.set(projectId, [])
  for (const task of choices) {
    const id = task.project.id
    if (!grouped.has(id)) grouped.set(id, [])
    grouped.get(id)!.push(task)
  }
  const coordinator = assigned.find((a) => a.agent.id === planner)?.agent.name
  const project = projects.find((p) => p.id === projectId)
  const needsMembers = choices.length < 2
  function setMembers(next: TeamMember[]) {
    const valid = ['manual', 'ollama'].includes(planner) || next.some((m) => m.agentId === planner)
    update({ ...request, members: next, planner: valid ? planner : 'manual' })
  }
  function arrange(i: number, action: string) {
    const next = [...members]
    const [moved] = next.splice(i, 1)
    if (action !== 'remove') next.splice(i + (action === 'up' ? -1 : 1), 0, moved)
    setMembers(next)
  }

  return (
    <fieldset disabled={busy} className="dt-grid">
      <div className="dt-left">
        <div className="dt-line">
          <h2><label htmlFor="team-goal">{t('team.goal')}</label></h2>
          {projects.length > 0 && <label className="d-btn dt-picker dt-project">
            <Folder size={15} /><span>{project?.name ?? t('phone.allProjects')}</span><ChevronDown size={14} />
            <select aria-label={t('team.desktopProject')} value={projectId ?? ''} onChange={(e) => onProject(e.target.value)}>
              <option value="">{t('phone.allProjects')}</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>}
        </div>
        <textarea className="dt-input dt-goal" id="team-goal" maxLength={4000} value={goal}
          onChange={(e) => update({ ...request, goal: e.target.value })} placeholder={t('team.placeholder')} />
        <div className="dt-line">
          <h2>{t('team.members')}<small>{t('flow.roster', { members: assigned.length, hosts: hostCount })}</small></h2>
          {members.length < Math.min(choices.length, 12) && <button className="dt-link" onClick={() => setMembers([...members, { agentId: '', role: '' }])}>
            <Plus size={15} />{t('team.add')}
          </button>}
        </div>
        {missingEntry && <p className="tm-run-warn">{t('flow.ineligible')}</p>}
        {needsMembers && <div className="dt-invite">
          <Users size={20} />
          <div>
            <strong>{t('team.selectTwo')}</strong>
            <p>{t('flow.requirements')}</p>
            <button className="d-btn" onClick={create}><Plus size={15} />{createLabel}</button>
          </div>
        </div>}
        {choices.length >= 2 && members.map((member, i) => {
          const a = selected[i]
          const change = (patch: Partial<TeamMember>) => setMembers(members.map((m, j) => i === j ? { ...m, ...patch } : m))
          return (
            <div key={i} className="dt-person">
              <label className="dt-picker dt-identity" title={a ? [a.agent.name, a.project.name, a.host.name, a.workspace.remotePath].join(' · ') : t('team.select')}>
                {a ? <CliMark cli={a.cli} /> : <span className="dt-placeholder">{i + 1}</span>}
                <span>
                  <strong>{a?.agent.name || t('team.select')}</strong>
                  {a && <small><Server size={13} /><span>{a.host.name} · {a.cli}</span></small>}
                </span>
                <ChevronDown size={14} />
                <select aria-label={t('team.select') + ' ' + (i + 1)} value={a?.agent.id ?? ''}
                  onChange={(e) => change({ agentId: e.target.value })}>
                  <option value="">{t('team.select')}</option>
                  {[...grouped].map(([id, tasks]) => tasks.length > 0 && (
                    <optgroup label={tasks[0].project.name} key={id}>
                      {tasks.map(({ agent, cli, host, workspace }) =>
                        <option key={agent.id} value={agent.id} disabled={members.some((other, j) => i !== j && other.agentId === agent.id)}>
                          {agent.name} · {cli} · {host.name} · {workspace.remotePath}
                        </option>)}
                    </optgroup>
                  ))}
                </select>
              </label>
              <input className="dt-input" aria-label={t('team.role') + ' ' + (i + 1)}
                placeholder={t('team.roleHint')} maxLength={120} value={member.role} onChange={(e) => change({ role: e.target.value })} />
              <label className="dt-picker dt-tools" title={t('team.desktopArrange')}>
                <Ellipsis size={17} />
                <select aria-label={t('team.desktopArrange') + ' ' + (i + 1)} value="" onChange={(e) => arrange(i, e.target.value)}>
                  <option value="" disabled>{t('team.desktopArrange')}</option>
                  {i > 0 && <option value="up">{t('team.moveUp')}</option>}
                  {i < members.length - 1 && <option value="down">{t('team.moveDown')}</option>}
                  {members.length > 2 && <option value="remove">{t('team.remove')}</option>}
                </select>
              </label>
              {a && <small className="dt-target select-text">
                {[a.project.name, a.workspace.name, a.workspace.remotePath].filter(Boolean).join(' · ')}
              </small>}
            </div>
          )
        })}
        {!needsMembers && <>
          <p className="tm-note">{t('flow.requirements')}</p>
          <div className="dt-line mt-3">
            <h2>{t('team.coordinator')}</h2>
            <label className="dt-picker dt-planner">
              <BrandIcon brand={planner === 'ollama' ? planner : assigned.find(a => a.agent.id === planner)?.cli} size={16} fallback={null} />
              <span>{planner === 'manual' ? t('team.manual') : t('team.desktopPlanner', { name: coordinator || (planner === 'ollama' ? 'Ollama' : t('team.select')) })}</span>
              <ChevronDown size={14} />
              <select id="team-planner" aria-label={t('team.coordinator')} value={planner} onChange={(e) => update({ ...request, planner: e.target.value })}>
                {assigned.map((a) => <option key={a.agent.id} value={a.agent.id}>{a.agent.name} · {a.host.name}</option>)}
                <option value="ollama">Ollama</option>
                <option value="manual">{t('team.manual')}</option>
              </select>
            </label>
          </div>
          <PlannerNote request={request} update={update} active={active} />
        </>}
      </div>
      <section className="dt-card">
        <TeamFlow mode={mode} choose={(mode) => update({ ...request, mode })} members={members.map((m, i) => {
          const a = selected[i]
          return { cli: a?.cli ?? '', name: a?.agent.name ?? '', role: m.role.trim() }
        })} />
        <label className="dt-switch">
          <GitBranch size={16} />{t('team.desktopGit')}
          <input type="checkbox" role="switch" checked={git} onChange={(e) => update({ ...request, git: e.target.checked })} />
        </label>
        <p>{t(git ? 'flow.git' : 'flow.direct')}</p>
        {git && <p>{t('team.transfer')}</p>}
        {!git && duplicate && <p className="dt-warn">{t('team.parallelConflict')}</p>}
      </section>
    </fieldset>
  )
}
