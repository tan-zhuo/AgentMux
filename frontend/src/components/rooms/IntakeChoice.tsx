import { employeeCode } from '../../lib/staff'
import { Avatar } from './RoomParts'
import { intakeIcons, intakeRoutes, type useIntake } from './useIntake'
import './intakeChoice.css'

export function IntakeChoice({ intake, disabled }: { intake: ReturnType<typeof useIntake>; disabled: boolean }) {
  const { route, choose, choices, pm, pick, tx } = intake
  const missing = route === 'pm' && !choices.length
  return <fieldset className="rw-intake" disabled={disabled}>
    <legend>{tx('title')}</legend>
    <div className="rw-intake-options">
      {intakeRoutes.map(key => {
        const Icon = intakeIcons[key]
        return <button type="button" key={key} data-route={key} aria-pressed={key === route} onClick={() => choose(key)}>
          <Icon size={15}/>{tx(key)}
        </button>
      })}
    </div>
    {route === 'pm' && !missing && <label className="rw-intake-pm">
      {pm && <Avatar person={pm} size={27}/>}
      <select aria-label={tx('choose')} value={pm?.id ?? ''} onChange={e => pick(e.target.value)}>
        {!pm && <option value="" disabled>{tx('choose')}</option>}
        {choices.map(p => <option key={p.id} value={p.id}>
          {[p.name, employeeCode(p.agent.employeeNo), p.profile?.title, p.project.name].filter(Boolean).join(' · ')}
        </option>)}
      </select>
    </label>}
    <p className="rw-note" aria-live="polite">{tx(missing ? 'noPM' : route === 'pm' ? 'pmHint' : route === 'todo' ? 'todoHint' : 'queueHint')}</p>
  </fieldset>
}
