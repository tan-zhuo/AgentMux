import { employeeCode } from '../../lib/staff'
import { AtSign, ListTodo, Brain, Building2, FolderOpen, ChevronRight, LibraryBig, Pencil, SquareTerminal, X, Zap } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { statusLabel } from '../../lib/agentStatus'
import { rooms, teams, on } from '../../lib/api'
import type { Lang } from '../../lib/i18n'
import { knowledgeLabel, type Person, type RoomDirectory } from '../../lib/rooms'
import { useI18n, useT } from '../../store/useI18n'
import { BrandIcon } from '../BrandIcon'
import { directoryText } from './directoryText'
import { Avatar } from './RoomParts'
import './employee.css'

type Props = {
  person: Person
  activity?: string
  staff: () => void
  agenda: (room: string) => void
  directory: RoomDirectory
  people: Person[]
  mention: () => void
  inspect: () => void
  edit: () => void
  close: () => void
}

const languages: Record<Lang, number> = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }
const labels = {
  agenda: ['各群待办与排期', '各群待辦與排程', 'グループ別の依頼', 'Agenda by group'],
  employee: ['AI 员工', 'AI 員工', 'AI メンバー', 'AI team member'],
  edit: ['编辑资料', '編輯資料', 'プロフィール編集', 'Edit profile'],
  duty: ['职责', '職責', '担当業務', 'Duties'],
  noDuty: ['暂未填写职责', '尚未填寫職責', '担当業務は未設定です', 'No responsibilities assigned'],
  unknownManager: ['上级资料不可用', '上級資料無法使用', '上司の情報なし', 'Manager unavailable'],
  resources: ['知识与技能', '知識與技能', 'ナレッジとスキル', 'Knowledge and skills'],
  company: ['公司知识库', '公司知識庫', '全社ナレッジ', 'Company knowledge'],
  project: ['项目知识库', '專案知識庫', 'プロジェクトのナレッジ', 'Project knowledge'],
  department: ['部门知识库', '部門知識庫', '部署のナレッジ', 'Department knowledge'],
  skills: ['个人技能', '個人技能', '個人スキル', 'Personal skills'],
  memory: ['个人记忆', '個人記憶', '個人メモリ', 'Personal memories'],
  selected: ['已选', '已選', '選択済み', 'Selected'],
  enabled: ['已启用', '已啟用', '有効', 'Enabled'],
  empty: ['暂无', '暫無', 'なし', 'None'],
  untitled: ['无标题', '無標題', '無題', 'Untitled'],
  failed: ['无法读取标题', '無法讀取標題', 'タイトルを取得できません', 'Could not load titles'],
  runtime: ['工作环境', '工作環境', '作業環境', 'Work environment'],
  mention: ['提及并聊天', '提及並聊天', 'メンションする', 'Mention in chat'],
  console: ['查看控制台', '查看主控台', 'コンソール', 'View console'],
} satisfies Record<string, [string, string, string, string]>

function text(lang: Lang) {
  return (key: keyof typeof labels) => labels[key][languages[lang]]
}

type Titles = Awaited<ReturnType<typeof rooms.resourceTitles>>
type Resource = 'company' | 'project' | 'department' | 'skills' | 'memory'

function Resources({ person }: { person: Person }) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const tx = text(lang)
  const id = useId()
  const [open, setOpen] = useState<Resource>()
  const [titles, setTitles] = useState<Titles | 'loading' | 'error'>()
  // Query only this member's allowed titles, and only when requested. Never
  // use a memory body, command arguments or a raw service error as a label.
  async function load() {
    setTitles('loading')
    try { setTitles(await rooms.resourceTitles(person.id)) }
    catch { setTitles('error') }
  }
  function toggle(key: Resource) {
    if (open === key) { setOpen(undefined); return }
    setOpen(key)
    if ((key === 'skills' || key === 'memory') && (!titles || titles === 'error')) void load()
  }

  const names = (scope: string) => person.files.filter(f => f.scope === scope).map(f => f.name)
  const company = person.knowledge.filter(k => !k.departmentId && !k.projectId).map(k => k.title).concat(names('company'))
  const project = person.knowledge.filter(k => k.projectId).map(knowledgeLabel).concat(names('project'))
  const department = person.knowledge.filter(k => k.departmentId).map(k => k.title).concat(names('department'))
  const resolved = typeof titles === 'object' ? titles : undefined
  const rows = [
    ['company', Building2, company.length, company],
    ['project', FolderOpen, project.length, project],
    ['department', LibraryBig, department.length, department],
    ['skills', Zap, person.profile?.skillIds?.length ?? 0, resolved?.skillTitles ?? []],
    ['memory', Brain, person.profile?.memoryIds?.length ?? 0, resolved?.memoryTitles ?? []],
  ] as const
  return <section className="emp-resources">
    <h3>{tx('resources')}</h3>
    {rows.map(([key, Icon, count, names]) => {
      const expanded = open === key
      const personal = key === 'skills' || key === 'memory'
      const summary = <>
        <span className="emp-symbol" data-resource={key}><Icon size={16}/></span>
        <span>{tx(key)}</span>
        <span className="emp-count">{count ? tx(personal ? 'selected' : 'enabled') + ' ' + count : tx('empty')}</span>
      </>
      if (!count) return <div key={key} className="emp-row emp-empty">{summary}</div>
      return <div key={key}>
        <button type="button" className="emp-row" onClick={() => toggle(key)}
          aria-expanded={expanded} aria-controls={expanded ? id + key : undefined}>
          {summary}<ChevronRight size={15}/>
        </button>
        {expanded && <div id={id + key} className="emp-titles">
          {personal && titles === 'loading' ? <span role="status">{t('common.loading')}</span> :
            personal && titles === 'error' ? <div role="alert">{tx('failed')}
              <button type="button" onClick={() => void load()}>{t('common.retry')}</button>
            </div> : <ul>
              {names.map((name, i) => <li key={i}>{name.trim() || tx('untitled')}</li>)}
              {names.length < count && <li className="emp-muted">{directoryText(lang)('unavailable')} · {count - names.length}</li>}
            </ul>}
        </div>}
      </div>
    })}
  </section>
}

function Workload({ person, agenda, directory }: Pick<Props, 'person' | 'agenda' | 'directory'>) {
  const t = useT()
  const tx = text(useI18n(s => s.lang))
  const [rows, setRows] = useState<Awaited<ReturnType<typeof teams.workload>>>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let version = 0
    let timer: number
    function load() {
      const key = ++version
      void teams.workload(person.id).then(result => {
        if (key === version) { setRows(result); setFailed(false) }
      }, () => { if (key === version) setFailed(true) })
    }
    load()
    const stop = on('team:changed', () => { clearTimeout(timer); timer = window.setTimeout(load, 150) })
    return () => { version++; stop(); clearTimeout(timer) }
  }, [person.id])
  if (!rows.length && !failed) return null
  return <section className="emp-agenda"><h3>{tx('agenda')}</h3>
    {failed ? <p role="alert">{t('toast.failed')}</p> : rows.map(row => {
      const name = row.roomId === 'all' ? t('room.all') : directory.groups.find(g => g.id === row.roomId)?.name
      return name && <button className="emp-row" key={row.roomId} onClick={() => agenda(row.roomId)}>
        <ListTodo size={16}/><span>{name}</span>
        <span className="emp-count">{[row.assigned && t('team.todo') + ' ' + row.assigned, row.forPM && 'PM ' + row.forPM].filter(Boolean).join(' · ')}</span>
        <ChevronRight size={15}/>
      </button>
    })}
  </section>
}

export function EmployeeCard({ person, agenda, staff, activity, directory, people, mention, inspect, edit, close }: Props) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const tx = text(lang)
  const dt = directoryText(lang)
  const { name, agent, profile, workspace, disconnected } = person
  const manager = people.find(p => p.id === profile?.managerId)
  const managerName = manager?.name || directory.profiles.find(p => p.agentId === profile?.managerId)?.nickname
  const presence = activity ? 'active' : disconnected ? 'offline' : 'member'
  const title = profile?.title || (person.leads ? t('room.leader') : person.cli)
  return <article className="emp-card">
    <header className="emp-head" data-presence={presence}>
      <span className="emp-photo"><Avatar person={person} size={64}/></span>
      <div className="emp-identity">
        <h2 title={name}>{name}</h2>
        <span className="emp-status">{activity || (disconnected ? statusLabel(person, t) : tx('employee'))}</span>
        <p title={title}>{title} <button type="button" className="emp-number" title={t('room.staffCenter')} onClick={staff}>{employeeCode(agent.employeeNo)}</button></p>
      </div>
      <div className="emp-tools">
        <button className="emp-close" type="button" onClick={close} aria-label={t('common.close')}><X size={18}/></button>
        <button className="emp-edit" type="button" onClick={edit} aria-label={tx('edit')} title={tx('edit')}>
          <Pencil size={14}/><span>{tx('edit')}</span>
        </button>
      </div>
    </header>
    <div className="emp-scroll">
      <dl className="emp-fields">
        <dt>{dt('department')}</dt>
        <dd>{person.department || <span className="emp-muted">{dt('unassigned')}</span>}</dd>
        <dt>{dt('manager')}</dt>
        <dd className="emp-manager">
          {manager && <Avatar person={manager} size={22}/>}
          {managerName || <span className="emp-muted">{profile?.managerId ? tx('unknownManager') : dt('noManager')}</span>}
        </dd>
        <dt>{tx('duty')}</dt>
        <dd className="emp-duty">{profile?.duty || <span className="emp-muted">{tx('noDuty')}</span>}</dd>
      </dl>
      <Workload key={person.id} person={person} agenda={agenda} directory={directory}/>
      <Resources key={[person.id, directory.revision, person.project.id, person.cli].join('/')} person={person}/>
      <section>
        <h3>{tx('runtime')}</h3>
        <dl className="emp-fields">
          {name !== agent.name && <><dt>Agent</dt><dd>{agent.name}</dd></>}
          <dt>CLI</dt><dd><BrandIcon brand={person.cli} size={16} fallback={null} className="mr-1.5 align-middle"/>{person.cli || '—'}</dd>
          <dt>{t('server.host')}</dt><dd>{person.host.name}</dd>
          <dt>{t('overview.terminal')}</dt><dd>{statusLabel(person, t)}</dd>
          <dt>{t('workspace.project')}</dt><dd>{person.project.name}</dd>
          <dt>{t('control.workspace')}</dt>
          <dd>{workspace.name}
            {workspace.remotePath && workspace.remotePath !== workspace.name && <code>{workspace.remotePath}</code>}
          </dd>
        </dl>
      </section>
    </div>
    <footer className="emp-actions">
      <button type="button" className="emp-chat" onClick={mention}><AtSign size={17}/>{tx('mention')}</button>
      <button type="button" onClick={inspect}><SquareTerminal size={17}/>{tx('console')}</button>
    </footer>
  </article>
}
