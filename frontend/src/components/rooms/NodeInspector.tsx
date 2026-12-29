import { BrandIcon } from '../BrandIcon'
import {
  ArrowDownLeft, ArrowUpRight, Building2, ChevronDown, CornerUpLeft, Link2, Link2Off,
  LockKeyhole, Pencil, Server, Settings2, ShieldCheck, SlidersHorizontal, Trash2, UserRound, X,
} from 'lucide-react'
import type { Lang } from '../../lib/i18n'
import type { Person, RoomDepartment } from '../../lib/rooms'
import { employeeCode } from '../../lib/staff'
import { eligible } from '../../lib/team'
import { workflowText, type WorkflowStep } from '../../lib/workflow'
import { useI18n, useT } from '../../store/useI18n'
import { hierarchy } from './directoryData'
import { directoryText } from './directoryText'
import { Avatar } from './RoomParts'
import { edgeText } from './edgeText'
import './nodeInspector.css'

const labels = {
  title: ['模块设置', '模組設定', 'モジュール設定', 'Module settings'],
  name: ['模块名称', '模組名稱', 'モジュール名', 'Module name'],
  owner: ['负责人', '負責人', '担当者', 'Owner'],
  department: ['部门', '部門', '部署', 'Department'],
  noDept: ['请先在团队架构中创建部门。', '請先在團隊架構中建立部門。', '組織図で部署を作成してください。', 'Create a department in Organization first.'],
  missingDept: ['原部门不可用，请重新选择。', '原部門無法使用，請重新選擇。', '以前の部署は利用できません。選び直してください。', 'This department is unavailable. Choose another.'],
  roster: ['执行成员', '執行成員', '実行メンバー', 'Participants'],
  rosterHint: [
    '只派给本群中勾选的直属成员，每人执行一次。下游会等待所有人的报告。',
    '只派給本群中勾選的直屬成員，每人執行一次。下游會等待所有人的報告。',
    'グループ内で選んだ直属のメンバーがそれぞれ実行します。後続は全員の報告を待ちます。',
    'Each selected direct member in this group runs the task once. Later steps wait for all reports.',
  ],
  stale: ['成员变更或不可用，请取消勾选。', '成員變更或無法使用，請取消勾選。', '対象外のメンバーの選択を解除してください。', 'Deselect members who left or are unavailable.'],
  empty: ['本群没有该部门的直属成员。', '本群沒有該部門的直屬成員。', 'このグループに部署の直属メンバーがいません。', 'No direct members of this department in this group.'],
  links: ['模块连线', '模組連線', '接続', 'Connections'],
  linkHint: ['从模块的连接点拉线到其他模块。', '從模組的連接點拉線到其他模組。', '接続点から別のモジュールへドラッグします。', 'Drag from a port to another module.'],
  returnFrom: ['接收退回', '接收退回', '差し戻し元', 'Returns from'],
  returnTo: ['退回给', '退回給', '差し戻し先', 'Return to'],
  unlink: ['断开连线', '中斷連線', '接続を解除', 'Disconnect'],
  remove: ['删除模块', '刪除模組', 'モジュールを削除', 'Delete module'],
  instruction: ['要完成的工作、交付内容和验收标准', '要完成的工作、交付內容和驗收標準', '作業内容、成果物、受け入れ基準', 'Describe the task, deliverables and acceptance criteria'],
  clearReturn: ['关闭评审将移除此模块发出的退回连线。', '關閉評審將移除此模組發出的退回連線。', 'レビューをオフにすると、この工程からの差し戻しが削除されます。', 'Turning off review removes outgoing return connections.'],
} satisfies Record<string, [string, string, string, string]>

function inspectorText(lang: Lang) {
  const i = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  return (key: keyof typeof labels) => labels[key][i]
}

type LinkKind = 'handoff' | 'repair'
type Props = {
  steps: WorkflowStep[]
  index: number
  people: Person[]
  departments: RoomDepartment[]
  patch: (part: Partial<WorkflowStep>) => void
  remove: () => void
  close: () => void
  select: (id: string) => void
  unlink: (from: string, to: string, kind: LinkKind) => void
}

function assignable(person: Person) {
  return !person.agent.archived && eligible(person)
}

function personLabel(person: Person) {
  return [person.name, employeeCode(person.agent.employeeNo), person.cli, person.host.name, person.workspace.name].join(' · ')
}

function Participants({ people, departments, step, patch }: Pick<Props, 'people' | 'departments' | 'patch'> & { step: WorkflowStep }) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const label = inspectorText(lang)
  const dt = directoryText(lang)
  const roster = new Map(people.map(p => [p.id, p]))
  const owner = roster.get(step.agentId)
  const defaultDepartment = departments.find(d => d.id === owner?.profile?.departmentId) ?? departments[0]
  const department = departments.find(d => d.id === step.departmentId)
  const selected = step.memberIds ?? []
  const direct = department ? people.filter(p => p.profile?.departmentId === department.id) : []
  const available = direct.filter(assignable)
  const valid = new Set(available.map(p => p.id))
  // Keep stale checkboxes visible until the user explicitly deselects them.
  // An employee moving departments must not silently reroute a saved task.
  const stale = selected.filter(id => !valid.has(id))
  const visibleIds = [...new Set([...stale, ...direct.map(p => p.id)])]
  const missing = available.filter(p => !selected.includes(p.id))
  const toggleAll = () => patch({ memberIds: missing.length ? [...selected, ...missing.map(p => p.id)] : [] })
  const unavailable = !!step.agentId && (!owner || !assignable(owner))
  function assignDepartment(departmentId: string) {
    patch({ agentId: '', departmentId, memberIds: [] })
  }
  return <div className="ni-assignment">
    <div className="ni-kind" role="group" aria-label={label('owner')}>
      <button type="button" className="wc-kind-person" aria-pressed={!step.departmentId}
        onClick={() => { if (step.departmentId) patch({ agentId: '', departmentId: '', memberIds: [] }) }}>
        <UserRound size={15}/>{label('owner')}
      </button>
      <button type="button" className="wc-kind-department" aria-pressed={!!step.departmentId}
        disabled={!departments.length} title={!departments.length ? label('noDept') : undefined}
        onClick={() => { if (!step.departmentId && defaultDepartment) assignDepartment(defaultDepartment.id) }}>
        <Building2 size={15}/>{label('department')}
      </button>
    </div>
    {!step.departmentId ? <>
      <label className="ni-picker" data-invalid={unavailable}>
        {owner ? <Avatar person={owner} size={25}/> : <UserRound size={17}/>}
        <span>{owner?.name || t(step.agentId ? 'room.wUnavailable' : 'team.select')}</span>
        {owner && <small>{employeeCode(owner.agent.employeeNo)}</small>}
        <ChevronDown size={15}/>
        <select className="wf-who" aria-label={label('owner')} value={step.agentId}
          onChange={e => patch({ agentId: e.target.value })}>
          <option value="">{t('team.select')}</option>
          {step.agentId && !owner && <option value={step.agentId} disabled>{t('room.wUnavailable')}</option>}
          {people.map(p => <option key={p.id} value={p.id} disabled={!assignable(p)}>{personLabel(p)}</option>)}
        </select>
      </label>
      {owner && <small className="ni-host"><BrandIcon brand={owner.cli} size={13} fallback={Server}/>{[owner.cli, owner.host.name, owner.workspace.name].join(' · ')}</small>}
      {unavailable && !owner && <small role="alert">{workflowText(lang)('unavailable')}</small>}
      {!people.length ? <small>{dt('noMembers')}</small>
        : (owner && !assignable(owner) || !people.some(assignable)) && <small>{t('control.ineligible')}</small>}
      {!departments.length && <small>{label('noDept')}</small>}
    </> : <>
      <label className="ni-picker" data-invalid={!department}>
        <Building2 size={16}/><span>{department?.name || label('missingDept')}</span><ChevronDown size={15}/>
        <select className="wf-department" aria-label={label('department')} value={step.departmentId}
          onChange={e => assignDepartment(e.target.value)}>
          {!department && <option value={step.departmentId} disabled>{label('missingDept')}</option>}
          {hierarchy(departments).map(({ item, depth }) =>
            <option key={item.id} value={item.id}>{'— '.repeat(depth) + item.name}</option>)}
        </select>
      </label>
      {!department && <small role="alert">{label('missingDept')}</small>}
      {department && !direct.length && <small>{label('empty')}</small>}
      {!!(direct.length || stale.length) && <>
        <div className="ni-member-head">
          <strong>{label('roster')}</strong><small>{selected.length - stale.length} / {available.length}</small>
          <button type="button" className="wc-all-members" disabled={!available.length && !stale.length} onClick={toggleAll}>
            {dt(missing.length ? 'selectAll' : 'clear')}
          </button>
        </div>
        {!!stale.length && <small role="alert">{label('stale')}</small>}
        <div className="ni-members">
          {visibleIds.map(id => {
            const p = roster.get(id)
            const checked = selected.includes(id)
            return <label key={id} className="wc-member" data-invalid={checked && !valid.has(id)} title={p && personLabel(p)}>
              <input type="checkbox" value={id} checked={checked} disabled={!checked && !valid.has(id)}
                onChange={e => patch({ memberIds: e.target.checked ? [...selected, id] : selected.filter(k => k !== id) })}/>
              {p && <Avatar person={p} size={22}/>}
              <span>{p?.name || t('room.wUnavailable')}</span>
              <small>{p ? [employeeCode(p.agent.employeeNo), p.cli].join(' · ') : id.slice(0, 8)}</small>
            </label>
          })}
        </div>
        {direct.length > available.length && <small>{t('control.ineligible')}</small>}
        {!!available.length && <small>{label('rosterHint')}</small>}
      </>}
    </>}
  </div>
}

function Connections({ steps, index, select, unlink }: Pick<Props, 'steps' | 'index' | 'select' | 'unlink'>) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const label = inspectorText(lang)
  const et = edgeText(lang)
  const current = steps[index]
  const links: { other: number; kind: LinkKind; incoming: boolean }[] = []
  for (const [i, step] of steps.entries()) {
    if (current.dependsOn.includes(i + 1)) links.push({ other: i, kind: 'handoff', incoming: true })
    if (step.dependsOn.includes(index + 1)) links.push({ other: i, kind: 'handoff', incoming: false })
    if (current.repairTo?.includes(i + 1)) links.push({ other: i, kind: 'repair', incoming: false })
    if (step.repairTo?.includes(index + 1)) links.push({ other: i, kind: 'repair', incoming: true })
  }
  return <section className="ni-links">
    <h4><Link2 size={15}/>{label('links')}<small>{links.length}</small></h4>
    {!links.length && <small>{label('linkHint')}</small>}
    {links.map(({ other, kind, incoming }) => {
      const node = steps[other]
      const from = (incoming ? node : current).nodeId
      const to = (incoming ? current : node).nodeId
      const Icon = kind === 'repair' ? CornerUpLeft : incoming ? ArrowDownLeft : ArrowUpRight
      const direction = kind === 'repair' ? label(incoming ? 'returnFrom' : 'returnTo') : t(incoming ? 'room.wReceive' : 'room.wHandoff')
      const name = '#' + (other + 1) + ' ' + (node.name || workflowText(lang)('stage'))
      const summary = direction + ' ' + name
      return <div key={[kind, from, to].join('/')} data-link={kind}>
        <button type="button" onClick={() => node.nodeId && select(node.nodeId)} title={summary}>
          <Icon size={14}/><small>{direction}</small><span>{name}</span>
        </button>
        <button type="button" className="wc-link-settings" data-from={incoming ? other + 1 : index + 1}
          data-to={incoming ? index + 1 : other + 1} data-kind={kind}
          onClick={() => select([kind, from, to].join('/'))} title={et('settings')} aria-label={et('settings') + ' · ' + summary}>
          <Settings2 size={15}/>
        </button>
        <button type="button" className="wc-unlink" aria-label={label('unlink') + ' · ' + summary}
          onClick={() => from && to && unlink(from, to, kind)} title={label('unlink')}><Link2Off size={14}/></button>
      </div>
    })}
  </section>
}

export function NodeInspector({ steps, index, people, departments, patch, remove, close, select, unlink }: Props) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const tx = workflowText(lang)
  const label = inspectorText(lang)
  const step = steps[index]
  const Permission = step.readOnly ? LockKeyhole : Pencil
  return <aside className="wc-inspector" aria-label={label('title')}>
    <header className="ni-header">
      <SlidersHorizontal size={16}/><h3>{label('title')}</h3><small>#{index + 1}</small>
      <button type="button" className="rw-icon wc-inspector-close" onClick={close} aria-label={t('common.close')}><X/></button>
    </header>
    <div key={step.nodeId} className="ni-main">
      <label className="ni-field">
        {label('name')}
        <input className="wf-stage" value={step.name} maxLength={64} placeholder={tx('stage')}
          onChange={e => patch({ name: e.target.value })}/>
      </label>
      <Participants people={people} departments={departments} step={step} patch={patch}/>
      <div className="ni-fields">
        <label className="ni-field">
          {tx('role')}
          <input className="wf-role" value={step.role} maxLength={120} onChange={e => patch({ role: e.target.value })}/>
        </label>
        <label className="ni-field">
          {t('team.permission')}
          <span className="ni-picker" data-write={!step.readOnly}>
            <Permission size={14}/><span>{t(step.readOnly ? 'team.readOnly' : 'team.write')}</span><ChevronDown size={14}/>
            <select className="wf-permission" aria-label={t('team.permission')} value={step.readOnly ? 'read' : 'write'}
              onChange={e => patch({ readOnly: e.target.value === 'read' })}>
              <option value="read">{t('team.readOnly')}</option>
              <option value="write">{t('team.write')}</option>
            </select>
          </span>
        </label>
      </div>
      <label className="ni-field">
        {t('team.instruction')}
        <textarea className="wf-instruction" maxLength={4000} rows={4} value={step.instruction}
          placeholder={label('instruction')} onChange={e => patch({ instruction: e.target.value })}/>
      </label>
      <section className="ni-review">
        <label>
          <ShieldCheck size={16}/>{tx('gate')}
          <input type="checkbox" className="wf-gate" checked={step.gate}
            onChange={e => patch({ gate: e.target.checked, repairTo: [], returnRules: [] })}/>
        </label>
        {step.gate && <small>{tx('verdict')}</small>}
        {!!step.repairTo?.length && <small className="ni-warning">{label('clearReturn')}</small>}
      </section>
      <Connections steps={steps} index={index} select={select} unlink={unlink}/>
      <button type="button" className="wc-delete-node" onClick={remove}><Trash2 size={15}/>{label('remove')}</button>
    </div>
  </aside>
}
