import { BrandIcon } from '../BrandIcon'
import { ManagerCheck } from './ManagerCheck'
import { useStaffing } from './useStaffing'
import { staffingStamp } from '../../lib/staffing'
import { ArrowDown, ArrowUp, GitBranch, LoaderCircle, Power, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errText, orch, teams } from '../../lib/api'
import { FileAccess, LookupChoice } from './FileAccess'
import { IntakeChoice } from './IntakeChoice'
import { useIntake } from './useIntake'
import { approvedFiles, fileApproval, assignments, knowledgeLabel, projectDocumentVersions, type Person, type Step } from '../../lib/rooms'
import { eligible, sharedWorkspace, workflowFailure, type TeamRun } from '../../lib/team'
import { changeOrchestration } from '../../lib/teamControl'
import { useT } from '../../store/useI18n'
import { Avatar, Sheet, SheetTitle } from './RoomParts'

export interface Proposal {
  room: string
  revision: number
  goal: string
  people: Person[]
}

export function Arrange({ proposal, roster, close, saved, inspect }: {
  roster: Person[]
  proposal: Proposal; close: () => void; saved: (run: TeamRun, error: string) => void; inspect: (p: Person) => void
}) {
  const t = useT()
  const { people: original, goal, room, revision } = proposal
  const [people, choose] = useState(original)
  const staff = useStaffing(room)
  const intake = useIntake(roster, people)
  const [steps, setSteps] = useState<(Step & {originalId:string})[]>(() => people.map(p => ({
    id: p.id, originalId:p.id, readOnly: true, instruction: '', needs: [],
  })))
  const [lookup, setLookup] = useState(false)
  const [git, setGit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [enabled, setEnabled] = useState<boolean>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    void orch.config().then(c => { if (live) setEnabled(c.enabled) }, e => { if (live) setError(errText(e)) })
    return () => { live = false }
  }, [attempt])
  const member = (id: string) => people.find(p => p.id === id)!
  const patch = (id: string, change: Partial<Step>) => {
    setError('')
    setSteps(old => old.map(s => s.id === id ? { ...s, ...change } : s))
  }
  function move(index: number, shift: number) {
    const next = steps.slice()
    next.splice(index + shift, 0, ...next.splice(index, 1))
    if (!assignments(next, goal)) return setError(t('room.move'))
    setError('')
    setSteps(next)
  }
  function assign(index:number,id:string) {
    const p=roster.find(a=>a.id===id && eligible(a))
    if (!p || people.some(a=>a.id===id) || busy) return
    const old=steps[index].id
    choose(people.map(a=>a.id===old?p:a))
    setSteps(steps.map(s=>({...s,id:s.id===old?id:s.id,needs:s.needs.map(key=>key===old?id:key)})))
    setError('')
  }
  async function dispatch() {
    const work = assignments(steps, goal)
    if (!work || busy || !intake.valid || !people.every(eligible)) return
    setBusy(true)
    setError('')
    let draft: TeamRun | undefined
    try {
      if (!enabled) {
        const config = await changeOrchestration(true)
        setEnabled(config.enabled)
        return
      }
      if (staff.data?.revision!==revision || people.some(p=>!staffingStamp(staff.data,p.id,false))) throw new Error(t('desk.targetChanged'))
      draft = await teams.plan({
        roomId: room, directoryRevision: revision, goal, mode: 'parallel', planner: 'manual', git,
        members: steps.map(s => {
          const p = member(s.id)
          return { agentId: s.id, skillStamp:staffingStamp(staff.data,s.id,false), ...fileApproval(p, lookup), projectDocs: projectDocumentVersions(p), role: p.profile?.title ?? '', projectId: p.project.id, workspaceId: p.workspace.id, serverId: p.host.id }
        }),
        assignments: work,
      })
      // A different client can move an agent while this confirmation is open.
      // Never start work on a different visible target without another review.
      if (draft.roomId !== room || draft.git !== git || draft.tasks.length !== steps.length || draft.tasks.some((task, i) => {
        const p = member(steps[i].id)
        return task.skillStamp!==staffingStamp(staff.data,p.id,false) || !approvedFiles(p, task, lookup) || p.id !== task.agentId || p.host.name !== task.hostName || p.workspace.remotePath !== task.path
          || p.agent.command.trim() !== task.cli || task.readOnly !== work[i].readOnly || task.instruction !== work[i].instruction
          || JSON.stringify(task.dependsOn) !== JSON.stringify(work[i].dependsOn)
      })) throw new Error(t('desk.targetChanged'))
      const run = await teams.submit(draft, work, intake.route, intake.pmId)
      saved(run, '')
    } catch (e) {
      const reason = workflowFailure(errText(e), t)
      if (draft) saved(draft, t('room.draft') + ' ' + reason)
      else {
        setError(reason)
        retry(n => n + 1)
      }
    } finally { setBusy(false) }
  }
  const multiple = people.length > 1
  return <Sheet wide title={t('room.order')} close={close} busy={busy}>
    <SheetTitle title={t('room.order')} close={close} busy={busy} />
    <div className="rw-scroll rw-arrange">
      <IntakeChoice intake={intake} disabled={busy}/>
      <p className="rw-goal">{goal}</p>
      <ManagerCheck onEnabled={setEnabled} room={room} state={staff} goal={goal} mode="local" apply={assign} disabled={busy} wait={setBusy}
        slots={steps.map(s=>{
          const originalOwner=original.find(p=>p.id===s.originalId) ?? member(s.id)
          return {name:originalOwner.profile?.title || originalOwner.name,role:originalOwner.projectRole || originalOwner.profile?.title || '',
            id:s.id,allowed:roster.filter(eligible).map(p=>p.id)}
        })}/>
      {multiple && <>
        <div className="rw-presets">
          <button disabled={busy} onClick={() => setSteps(steps.map(s => ({ ...s, needs: [] })))}>{t('team.parallel')}</button>
          <button disabled={busy} onClick={() => setSteps(steps.map((s, i) => ({ ...s, needs: i ? [steps[i - 1].id] : [] })))}>{t('team.pipeline')}</button>
        </div>
        <p className="rw-note">{t('room.dependencies')}</p>
      </>}
      {steps.map((step, i) => {
        const p = member(step.id)
        return <fieldset className="rw-step" key={p.id} disabled={busy}>
          <div className="rw-step-top">
            <b>#{i + 1}</b><Avatar person={p} size={32} />
            <div className="rw-meta"><strong>{p.name}</strong><small><BrandIcon brand={p.cli} size={13} className="mr-1" fallback={null}/>{[p.profile?.title, p.cli].filter(Boolean).join(' · ')}</small></div>
            {multiple && <>
              <button className="rw-icon" aria-label={t('team.moveUp') + ' ' + p.name} disabled={!i} onClick={() => move(i, -1)}><ArrowUp /></button>
              <button className="rw-icon" aria-label={t('team.moveDown') + ' ' + p.name} disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown /></button>
            </>}
          </div>
          <small>{p.host.name} · {p.project.name} · {p.workspace.name} · {p.workspace.remotePath}</small>
          {!eligible(p) ? <div className="rw-note text-warn">{t(p.roomProject && p.roomProject !== p.project.id ? 'room.projectMismatch' : 'control.ineligible')} <button className="rw-link" onClick={() => inspect(p)}>{t('control.agent')}</button></div> :
            <>
              <div className="rw-row">
                <small>{t('room.resources', { n: (p.profile?.skillIds?.length ?? 0) + Number(!!p.roleSkill), k: p.profile?.memoryIds?.length ?? 0 })}</small>
                <select aria-label={t('team.permission') + ' ' + p.name} value={step.readOnly ? 'read' : 'edit'}
                  onChange={e => patch(step.id, { readOnly: e.target.value === 'read' })}>
                  <option value="read">{t('team.readOnly')}</option>
                  <option value="edit">{t('team.write')}</option>
                </select>
              </div>
              {p.roleSkill && <small>Skill · {p.roleSkill}</small>}
            <FileAccess person={p}/>
              {!!p.knowledge.length && <p className="rw-note">{t('room.included')} · {p.knowledge.map(knowledgeLabel).join('、')}</p>}
              <textarea rows={2} maxLength={4000} placeholder={t('room.instruction')} value={step.instruction}
                aria-label={t('team.instruction') + ' ' + p.name} onChange={e => patch(step.id, { instruction: e.target.value })} />
              {i > 0 && <div className="rw-depends">
                <small>{t('team.depends')}</small>
                {steps.slice(0, i).map((s, j) => <label key={s.id}>
                  <input type="checkbox" checked={step.needs.includes(s.id)} onChange={e => patch(step.id, {
                    needs: e.target.checked ? [...step.needs, s.id] : step.needs.filter(id => id !== s.id),
                  })} />#{j + 1} {member(s.id).name}
                </label>)}
              </div>}
            </>}
        </fieldset>
      })}
      <label className="rw-git"><input type="checkbox" disabled={busy} checked={git} onChange={e => setGit(e.target.checked)} /><GitBranch size={16} />{t('team.git')}</label>
      <p className="rw-note">{t(git ? 'flow.git' : 'flow.direct')}</p>
      {git && <p className="rw-note">{t('team.transfer')} {t('flow.limits')}</p>}
      {!git && sharedWorkspace(people) && <p className="rw-note">{t('team.parallelConflict')}</p>}
      <LookupChoice people={people} selected={lookup} change={setLookup} disabled={busy}/>
      <p className="rw-note"><ShieldCheck size={15} /> {t('flow.permission')} {t('room.perMember')}</p>
    </div>
    <footer className="rw-actions">
      {error && <p role="alert">{error} {enabled == null && <button className="rw-link" onClick={() => retry(n => n + 1)}>{t('common.retry')}</button>}</p>}
      <button className="rw-btn" disabled={busy} onClick={close}>{t('team.back')}</button>
      <button className="rw-btn rw-primary" disabled={enabled == null || !staff.data || busy || !intake.valid || !people.every(eligible)} onClick={() => void dispatch()}>
        {busy ? <LoaderCircle className="animate-spin" /> : enabled ? <intake.Icon /> : <Power />}
        {enabled === false ? t('team.enable') : intake.label}
      </button>
    </footer>
  </Sheet>
}
