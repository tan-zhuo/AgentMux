import { Building2, Plus, Search, ShieldCheck, UserRound, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { matchesMention, type Person, type RoomDepartment } from '../../lib/rooms'
import { eligible } from '../../lib/team'
import { useI18n, useT } from '../../store/useI18n'
import { Avatar } from './RoomParts'
import { canvasText } from './canvasText'
import { hierarchy } from './directoryData'
import type { Addition } from './WorkflowBoard'

type Props = { people: Person[]; departments: RoomDepartment[]; add: (m: Addition) => void; close: () => void }

export function ModulePalette({ people, departments, add, close }: Props) {
  const [query, search] = useState('')
  const t = useT(), ct = canvasText(useI18n(s => s.lang))
  const matches = matchesMention(people, query)
  const groups = hierarchy(departments).filter(({ item }) => item.name.toLowerCase().includes(query.trim().toLowerCase()))
  function item(m: Addition, content: ReactNode, disabled = false) {
    return <button key={m.id || m.type} draggable={!disabled} disabled={disabled}
      className={'wc-pick wc-pick-' + m.type} data-item={m.id || ''} onClick={() => add(m)}
      onDragStart={e => {
        e.dataTransfer.setData('application/agentmux-module', JSON.stringify(m))
        e.dataTransfer.effectAllowed = 'copy'
      }}>
      {content}
    </button>
  }
  return <aside className="wc-palette">
    <div className="wc-pal-title"><h2>{ct('modules')}</h2>
      <button onClick={close} className="rw-icon wc-pal-close" aria-label={t('common.close')}><X/></button>
    </div>
    <p>{ct('hint')}</p>
    <div className="wc-quick">
      {item({type: 'person'}, <><UserRound size={18}/>{ct('owner')}</>)}
      {item({type: 'review'}, <><ShieldCheck size={18}/>{ct('review')}</>)}
    </div>
    <label className="rw-filter"><Search size={15}/><input type="search" placeholder={ct('search')}
      aria-label={ct('search')} value={query} onChange={e => search(e.target.value)}/></label>
    <div className="wc-items rw-scroll">
      {!!groups.length && <h3>{ct('departments')}<small>{groups.length}</small></h3>}
      {groups.map(({item: dept, depth}) => {
        const n = people.filter(p => p.profile?.departmentId === dept.id && eligible(p)).length
        return item({type:'department',id:dept.id}, <>
          <i style={{ marginLeft: Math.min(depth, 4) * 9 }}><Building2 size={16}/></i>
          <span>{dept.name}</span><small>{n}</small>
        </>)
      })}
      <h3>{ct('people')}<small>{matches.length}</small></h3>
      {matches.map(p => item({type:'person',id:p.id}, <>
        <Avatar person={p} size={30}/>
        <div><strong>{p.name}</strong><small>{eligible(p) ? p.profile?.title || p.department || p.cli : t('control.ineligible')}</small></div>
        <Plus size={15}/>
      </>, !eligible(p)))}
    </div>
  </aside>
}
