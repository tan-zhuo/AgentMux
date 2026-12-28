import { ArrowDown, ArrowUp, GitBranch, LoaderCircle, Play, Power, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errText, orch, teams } from '../../lib/api'
import { assignments, knowledgeLabel, projectDocumentVersions, type Person, type Step } from '../../lib/rooms'
import { eligible, sharedWorkspace, type TeamRun } from '../../lib/team'
import { changeOrchestration } from '../../lib/teamControl'
import { useT } from '../../store/useI18n'
import { Avatar, Sheet, SheetTitle } from './RoomParts'

export interface Proposal {
  room: string
  revision: number
  goal: string
  people: Person[]
}

export function Arrange({ proposal, close, saved, inspect }: {
  proposal: Proposal; close: () => void; saved: (run: TeamRun, error: string) => void; inspect: (p: Person) => void
}) {
  const t = useT()
  const { people, goal, room, revision } = proposal
  const [steps, setSteps] = useState<Step[]>(() => people.map(p => ({
    id: p.id, readOnly: true, instruction: '', needs: [],
  })))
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
  async function dispatch() {
    const work = assignments(steps, goal)
    if (!work || busy || !people.every(eligible)) return
    setBusy(true)
    setError('')
    let draft: TeamRun | undefined
    try {
      if (!enabled) {
        const config = await changeOrchestration(true)
        setEnabled(config.enabled)
        return
      }
      draft = await teams.plan({
        roomId: room, directoryRevision: revision, goal, mode: 'parallel', planner: 'manual', git,
        members: steps.map(s => {
          const p = member(s.id)
          return { agentId: s.id, projectDocs: projectDocumentVersions(p), role: p.profile?.title ?? '', projectId: p.project.id, workspaceId: p.workspace.id, serverId: p.host.id }
        }),
        assignments: work,
      })
      // A different client can move an agent while this confirmation is open.
      // Never start work on a different visible target without another review.
      if (draft.roomId !== room || draft.tasks.length !== steps.length || draft.tasks.some((task, i) => {
        const p = member(steps[i].id)
        return p.id !== task.agentId || p.host.name !== task.hostName || p.workspace.remotePath !== task.path
          || p.agent.command.trim() !== task.cli
      })) throw new Error(t('desk.targetChanged'))
      const run = await teams.start(draft, work)
      saved(run, '')
    } catch (e) {
      if (draft) saved(draft, t('room.draft') + ' ' + errText(e))
      else {
        setError(errText(e))
        retry(n => n + 1)
      }
    } finally { setBusy(false) }
  }
  const multiple = people.length > 1
  return <Sheet wide title={t('room.order')} close={close} busy={busy}>
    <SheetTitle title={t('room.order')} close={close} busy={busy} />
    <div className="rw-scroll rw-arrange">
      <p className="rw-goal">{goal}</p>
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
            <div className="rw-meta"><strong>{p.name}</strong><small>{[p.profile?.title, p.cli].filter(Boolean).join(' · ')}</small></div>
            {multiple && <>
              <button className="rw-icon" aria-label={t('team.moveUp') + ' ' + p.name} disabled={!i} onClick={() => move(i, -1)}><ArrowUp /></button>
              <button className="rw-icon" aria-label={t('team.moveDown') + ' ' + p.name} disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown /></button>
            </>}
          </div>
          <small>{p.host.name} · {p.project.name} · {p.workspace.name} · {p.workspace.remotePath}</small>
          {!eligible(p) ? <div className="rw-note text-warn">{t('control.ineligible')} <button className="rw-link" onClick={() => inspect(p)}>{t('control.agent')}</button></div> :
            <>
              <div className="rw-row">
                <small>{t('room.resources', { n: p.profile?.skillIds?.length ?? 0, k: p.profile?.memoryIds?.length ?? 0 })}</small>
                <select aria-label={t('team.permission') + ' ' + p.name} value={step.readOnly ? 'read' : 'edit'}
                  onChange={e => patch(step.id, { readOnly: e.target.value === 'read' })}>
                  <option value="read">{t('team.readOnly')}</option>
                  <option value="edit">{t('team.write')}</option>
                </select>
              </div>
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
      <p className="rw-note"><ShieldCheck size={15} /> {t('flow.permission')} {t('room.perMember')}</p>
    </div>
    <footer className="rw-actions">
      {error && <p role="alert">{error} {enabled == null && <button className="rw-link" onClick={() => retry(n => n + 1)}>{t('common.retry')}</button>}</p>}
      <button className="rw-btn" disabled={busy} onClick={close}>{t('team.back')}</button>
      <button className="rw-btn rw-primary" disabled={enabled == null || busy || !people.every(eligible)} onClick={() => void dispatch()}>
        {busy ? <LoaderCircle className="animate-spin" /> : enabled ? <Play /> : <Power />}
        {t(enabled === false ? 'team.enable' : 'room.review')}
      </button>
    </footer>
  </Sheet>
}
