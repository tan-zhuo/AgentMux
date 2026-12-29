import { Archive, ArchiveRestore, Check, ChevronDown, Cpu, Dices, MemoryStick, Monitor, Plus, RefreshCw, Search, Server, SlidersHorizontal, UserRoundPlus, UsersRound } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { errText, on, rooms, servers, teams } from '../../lib/api'
import { executingAgent } from '../../lib/team'
import { itRoles, itRoster, rolePreset } from '../../lib/itRoles'
import type { Lang } from '../../lib/i18n'
import { cliName } from '../../lib/overview'
import type { RoomDirectory } from '../../lib/rooms'
import {
  batchHires, capacity, defaultBudget, employeeCode, gib, maxBatch, nameIssues, resizeBatch, suggestName,
  type Budget, type HireRow, type StaffBatch, type StaffHire,
} from '../../lib/staff'
import type { Agent, Workspace } from '../../lib/types'
import type { FleetSample } from '../../lib/fleet'
import { useFleet } from '../useFleet'
import { useAppStore } from '../../store/useAppStore'
import { confirmAction } from '../../store/useConfirm'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { BrandIcon, BrandSelect } from '../BrandIcon'
import { hierarchy } from './directoryData'
import { directoryText } from './directoryText'
import { Avatar, Sheet, SheetTitle } from './RoomParts'
import './staff.css'

const language = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }
const labels = {
  title: ['员工与主机', '員工與主機', 'メンバーとホスト', 'People and hosts'],
  onboard: ['单人创建', '單人建立', '1 人追加', 'Add one'],
  batch: ['批量创建', '批次建立', '一括追加', 'Add in bulk'],
  itTeam: ['预填 8 人 IT 团队', '預填 8 人 IT 團隊', 'IT チーム 8 名を入力', 'Fill 8 IT roles'],
  grant: ['项目群将按所选 IT 岗位分工。首次设置岗位会启用相应的 Skill 清单，修改职位可取消该分工。','專案群依選定 IT 職位分工。首次設定將啟用 Skill 清單，修改職位可取消。','初めての IT 役職にはスキル一覧を追加します。役職名の変更で割り当てを解除できます。','Selected IT roles apply to this group. New roles get their skill checklist. Edit a title to clear the assignment.'],
  teamHint: [
    '填入职位和交接职责，可逐人编辑。提交后才创建。',
    '填入職位和交接職責，可逐人編輯。送出後才建立。',
    '役職と引き継ぎ内容を入力します。個別に編集でき、確定後に登録します。',
    'Review and edit roles and handoffs before creating any employees.',
  ],
  replaceRoles: [
    '将人数调整为 8，替换前 8 行的职位和职责。昵称、部门和 CLI 设置保留。增加人数可找回其余行。',
    '將人數調整為 8，替換前 8 列的職位和職責。保留暱稱、部門和 CLI 設定。增加人數可找回其餘列。',
    '人数を 8 名に変更し、先頭 8 行の役職と担当業務を置き換えます。名前、部署、CLI は維持されます。人数を増やすと他の行も戻ります。',
    'Set the count to 8 and replace titles and duties in the first 8 rows. Names, departments and CLI choices stay intact. Increase the count to see hidden rows again.',
  ],
  count: ['创建人数', '建立人數', '人数', 'Count'],
  roster: ['名单预览', '名單預覽', 'メンバーの確認', 'Review employees'],
  overrides: ['展开可单独设置 CLI、部门和职责', '展開可個別設定 CLI、部門與職責', '展開して CLI、部署、担当を個別に設定', 'Expand to customize CLI, department and duties'],
  inherited: ['使用默认值', '使用預設值', '既定値を使用', 'Use default'],
  employee: ['第 {n} 行', '第 {n} 列', '{n} 行目', 'Row {n}'],
  submit: ['创建 {n} 名员工', '建立 {n} 名員工', '{n} 人追加', 'Create {n}'],
  created: ['已创建 {n} 名员工', '已建立 {n} 名員工', '{n} 人追加しました', 'Created {n}'],
  over: [
    '仅创建资料，不启动 CLI。当前余量不足，建议分批运行。',
    '僅建立資料，不啟動 CLI。目前餘量不足，建議分批執行。',
    '登録のみで CLI は起動しません。空き枠が少ないため分けて実行してください。',
    'Only profiles are created. Available slots are limited, so run CLIs in smaller groups.',
  ],
  inactive: ['仅创建资料，不启动 CLI。', '僅建立資料，不啟動 CLI。', '登録のみ。CLI は起動しません。', 'Creates profiles without launching CLIs.'],
  required: ['请填写有效昵称。', '請填寫有效暱稱。', '有効なニックネームが必要です。', 'Enter a valid nickname.'],
  more: ['创建并继续', '建立並繼續', '追加して続ける', 'Add another'],
  hired: ['已入职', '已入職', '追加済み', 'Employee added'],
  auto: ['自动分配头像和唯一工号', '自動分配頭像和唯一工號', 'アイコンと固有の番号を自動設定', 'Auto-assign avatar and unique ID'],
  join: ['加入', '加入', '参加', 'Join'],
  nextName: ['换个昵称', '換個暱稱', '別のニックネーム', 'Suggest a name'],
  archive: ['回收', '回收', '休止', 'Archive'],
  active: ['在岗', '在職', '在籍', 'Active'],
  recycled: ['已回收', '已回收', '休止中', 'Archived'],
  restore: ['恢复', '恢復', '復帰', 'Restore'],
  restored: ['已恢复', '已恢復', '復帰済み', 'Restored'],
  none: ['这台主机还没有员工', '這台主機還沒有員工', 'このホストにメンバーはいません', 'No employees on this host yet'],
  empty: ['这里没有已回收的员工', '這裡沒有已回收的員工', '休止中のメンバーはいません', 'No archived employees here'],
  find: ['搜索昵称、#工号或工作区', '搜尋暱稱、#工號或工作區', '名前・#番号・ワークスペースを検索', 'Find a name, #ID or workspace'],
  running: ['运行中', '執行中', '稼働中', 'Running'],
  spare: ['还可运行', '還可執行', '追加可能', 'Spare now'],
  load: ['满载并发估算', '滿載並行估算', '最大負荷の目安', 'Full-load estimate'],
  per: ['每人预算', '每人預算', '1 人あたり', 'Per employee'],
  estimate: [
    '预留 20% 的 CPU 和内存，按两者中较小的容量估算。余量同时考虑当前占用和运行实例数（终端与群任务分开计）。未计入容器限额、GPU 和模型配额。群任务最多同时执行 6 步。',
    '保留 20% 的 CPU 和記憶體，以兩者中較小的容量估算。餘量同時考慮目前使用量和執行人數。未計入容器限制、GPU 和模型配額。群任務最多同時執行 6 步。',
    'CPU とメモリを 20% 確保し、少ない方で試算。追加枠には使用量と稼働人数を反映します。コンテナ制限、GPU、モデル枠は含みません。グループ作業は最大 6 ステップ同時実行です。',
    'Reserves 20% of CPU and memory and uses the lower limit. Spare capacity accounts for current usage and running instances (terminals and team jobs counted separately). Container limits, GPUs and model quotas are excluded. Team runs allow up to 6 parallel steps.',
  ],
  stale: ['读数已过期，等待重新采集。', '讀數已過期，等待重新擷取。', '測定値が期限切れです。再取得を待っています。', 'Reading expired. Waiting for a new sample.'],
  partial: ['指标不完整，暂不估算。请检查主机授权和系统命令路径。', '指標不完整，暫不估算。請檢查主機權限和系統指令路徑。', '測定値が不足しています。権限とホストの PATH を確認してください。', 'Incomplete readings. Check host permissions and system PATH before estimating capacity.'],
  offline: ['连接后可估算容量', '連線後可估算容量', '接続すると容量を推定できます', 'Connect to estimate capacity'],
  saturated: ['当前余量不足，建议切换主机或稍后再执行。', '目前餘量不足，建議切換主機或稍後執行。', '空き容量が不足しています。他のホストを選ぶか時間をおいてください。', 'No spare capacity. Try another host or run later.'],
  onlyScreen: ['此主机仅支持远程桌面。', '此主機僅支援遠端桌面。', 'リモートデスクトップ専用です。', 'Remote desktop only.'],
  terminalOnly: ['此工作区可用终端，无法派发群任务。', '此工作區可用終端，無法派發群任務。', 'ターミナル専用です。グループ作業は非対応です。', 'Terminal only. Group assignments are unavailable here.'],
  noExecution: ['只创建员工资料。运行前请确认主机已安装并登录对应 CLI。', '僅建立員工資料。執行前請確認主機已安裝並登入對應 CLI。', '登録のみ行います。実行前にホストで CLI のインストールと認証を確認してください。', 'Creates a profile only. Check CLI installation and sign-in before running.'],
  confirmArchive: [
    '回收后员工将从工作群隐藏，无法接收任务。保留工号、资料、群关系、历史记录和工作区文件，恢复后可重新使用。',
    '回收後員工會從工作群隱藏，無法接收任務。保留工號、資料、群組關係、歷史記錄和工作區檔案，恢復後可重新使用。',
    'グループから非表示となり、作業を受け取れません。番号、プロフィール、所属、履歴、ファイルを保持し、後から復帰できます。',
    'Hides this employee from chats and stops new assignments. Restore later with the same ID, profile, group memberships, history and files.',
  ],
  verify: ['无法确认会话状态，请检查连接和 tmux 后重试。', '無法確認會話狀態，請檢查連線與 tmux 後重試。', 'セッションを確認できません。接続と tmux を確認してください。', 'Could not verify the session. Check the host connection and tmux.'],
  session: ['终端会话尚未结束，请先在控制台核对并结束会话。', '終端工作階段尚未結束，請先在主控台確認並結束。', 'コンソールでセッションを確認し終了してください。', 'Review and close the terminal session in the console first.'],
  busy: ['仍有工作在执行，请等待任务结束。', '仍有工作在執行，請等待任務結束。', '作業の終了をお待ちください。', 'Wait for active work to finish.'],
} satisfies Record<string, [string, string, string, string]>

function staffText(lang: Lang) {
  return (key: keyof typeof labels) => labels[key][language[lang]]
}

const defaults = [
  ['知夏', '北辰', '青禾', '小满', '云川', '星野', '阿岚', '初晴', '明远', '南乔', '小澈', '秋实'],
  ['知夏', '北辰', '青禾', '小滿', '雲川', '星野', '阿嵐', '初晴', '明遠', '南喬', '小澈', '秋實'],
  ['アオ', 'ハル', 'ヒナ', 'ソラ', 'ナギ', 'レン', 'エマ', 'リク', 'リオ', 'ユイ'],
  ['Nova', 'Luca', 'Kai', 'Ava', 'Noel', 'Faye', 'Felix', 'Jade', 'Remy', 'Liv', 'Theo', 'Lee'],
]

const cpus = [.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16]
const memory = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64]
const budgetKey = 'agentmux.staff.budget'
function initialBudget(): Budget {
  try {
    const b = JSON.parse(localStorage.getItem(budgetKey) || '{}')
    if (cpus.includes(b.cpu) && memory.includes(b.ram)) return { cpu: b.cpu, ram: b.ram }
  } catch { /* local preferences are optional */ }
  return defaultBudget
}

// The full-load limit uses hardware totals. Current utilization only
// constrains spare capacity. Never coerce unavailable counters to zero.
function estimateCapacity(sample: FleetSample | undefined, budget: Budget, running: number) {
  if (!sample || sample.cpu == null || sample.memory == null) return
  return capacity({ ok: true, cores: sample.cores, cpuPercent: sample.cpu, memTotalBytes: sample.total,
    memUsedBytes: Math.round(sample.total * sample.memory / 100) }, budget, running)
}

function useStaffFleet(selected: string, revision: number, refresh: number) {
  const { items, prioritize, refresh: reload, enabled } = useFleet(true)
  useLayoutEffect(() => { prioritize([], selected) }, [prioritize, selected])
  useEffect(() => { if (refresh) reload() }, [refresh, reload])
  const [archived, setArchived] = useState<Agent[]>([])
  const [archiveError, setArchiveError] = useState('')
  const [working, setWorking] = useState<Set<string>>()
  useEffect(() => {
    let mounted = true
    void rooms.archived().then(list => {
      if (mounted) { setArchived(list ?? []); setArchiveError('') }
    }, e => { if (mounted) setArchiveError(errText(e)) })
    return () => { mounted = false }
  }, [revision, refresh])
  useEffect(() => {
    if (!enabled) return
    let mounted = true, busy = false, dirty = false
    let timer: number
    const schedule = (delay: number) => {
      clearTimeout(timer)
      timer = window.setTimeout(active, delay)
    }
    async function active() {
      if (busy) { dirty = true; return }
      busy = true
      try {
        const runs = (await teams.list()).filter(run => run.status === 'running')
        const workers = new Set<string>()
        for (let i = 0; mounted && i < runs.length; i += 4) {
          const batch = await Promise.all(runs.slice(i, i+4).map(run => teams.get(run.id)))
          for (const run of batch) {
            for (const task of run.tasks) if (task.status === 'running') workers.add(executingAgent(run, task))
          }
        }
        if (mounted) setWorking(workers)
      } catch { if (mounted) setWorking(undefined) }
      finally {
        busy = false
        if (mounted) schedule(dirty ? 150 : 20_000)
        dirty = false
      }
    }
    void active()
    const off = on('team:changed', () => schedule(150))
    return () => { mounted = false; clearTimeout(timer); off() }
  }, [enabled, refresh])
  return { items, working, archived, archiveError }
}

interface Props {
  directory: RoomDirectory
  room: string
  initialAgent?: string
  close: () => void
  create: (serverId?: string) => void
  inspect: (id: string) => void
}

type Draft = Omit<StaffHire, 'revision' | 'roomId'> & { join: boolean; batch?: StaffBatch }
const commands = ['codex', 'claude', 'gemini']

function commandFor(ws: Workspace) {
  return commands.includes(ws.defaultAgentCommand) ? ws.defaultAgentCommand : 'codex'
}

function RolePreset({ lang, apply, value }: { lang: Lang; value?: HireRow['role']; apply: (preset: Pick<HireRow, 'title' | 'duty' | 'role'>) => void }) {
  const dt = directoryText(lang)
  const roles = ['engineer', 'designer', 'reviewer', 'Leader'] as const
  return <label>{dt('template')}<select className="st-role-preset" value={value || ''} onChange={e => {
    const key = e.target.value
    const role = itRoles.find(r => r === key)
    if (role) return apply({...rolePreset(role, lang),role})
    const standard = roles.find(r => r === key)
    if (standard) apply(standard === 'Leader' ? { role:undefined, title: standard, duty: dt(standard) } :
      { role: undefined, title: dt(standard), duty: dt(`${standard}Duty`) })
  }}>
    <option disabled value="">{dt('roleAction')}</option>
    {itRoles.map(k => <option value={k} key={k}>{rolePreset(k, lang).title}</option>)}
    {roles.map(k => <option value={k} key={k}>{k === 'Leader' ? k : dt(k)}</option>)}
  </select></label>
}

function BatchRoster({ lang, batch, change, directory, issues, draft }: {
  lang: Lang
  batch: StaffBatch
  change: (part: Partial<Draft>) => void
  directory: RoomDirectory
  issues: string[]
  draft: Draft
}) {
  const tx = staffText(lang)
  const dt = directoryText(lang)
  const [open, expand] = useState<number>()
  function update(index: number, part: Partial<HireRow>) {
    const rows = batch.rows.slice()
    rows[index] = { ...rows[index], ...part }
    change({ batch: { ...batch, rows } })
  }
  return <div className="st-roster">
    <div className="st-row"><strong>{tx('roster')} · {batch.count}</strong><small>{tx('overrides')}</small></div>
    {batch.rows.slice(0, batch.count).map((row, i) => {
      const label = tx('employee').replace('{n}', String(i + 1))
      const own = row.command || row.departmentId !== undefined || row.duty.trim()
      return <div key={i} className="st-candidate" data-expanded={open === i}>
        <div className="st-row">
          <span aria-hidden>{String(i + 1).padStart(2, '0')}</span>
          <input className="st-row-name" aria-label={label + ' · ' + dt('nickname')} placeholder={dt('nickname')}
            maxLength={40} value={row.nickname} aria-invalid={!!issues[i]} onChange={e => update(i, { nickname: e.target.value })}/>
          <input className="st-row-title" aria-label={label + ' · ' + dt('title')} maxLength={60}
            placeholder={dt('title')} value={row.title} onChange={e => update(i, { title: e.target.value, role:undefined })}/>
          <button className="rw-icon st-customize" type="button" aria-expanded={open === i} data-custom={!!own}
            aria-label={label + ' · ' + tx('overrides')} onClick={() => expand(open === i ? undefined : i)}>
            <ChevronDown/>
          </button>
        </div>
        {issues[i] && <p role="alert">{issues[i]}</p>}
        {open !== i && own && <small className="st-overrides">{[
          row.command && cliName(row.command),
          row.departmentId !== undefined && (directory.departments.find(d => d.id === row.departmentId)?.name || dt('unassigned')),
          row.duty,
        ].filter(Boolean).join(' · ')}</small>}
        {open === i && <div className="st-custom">
          <div className="st-fields">
            <label>CLI
              <BrandSelect brand={cliName(row.command || draft.command)} className="st-row-cli" value={row.command ?? ''} onChange={e => update(i, { command: e.target.value || undefined })}>
                <option value="">{tx('inherited')} · {cliName(draft.command)}</option>
                {commands.map(cmd => <option key={cmd} value={cmd}>{cliName(cmd)}</option>)}
              </BrandSelect>
            </label>
            <label>{dt('department')}
              <select className="st-row-dept" value={row.departmentId ?? '*'}
                onChange={e => update(i, { departmentId: e.target.value === '*' ? undefined : e.target.value })}>
                <option value="*">{tx('inherited')}</option>
                <option value="">{dt('unassigned')}</option>
                {hierarchy(directory.departments).map(({ item, depth }) =>
                  <option key={item.id} value={item.id}>{'— '.repeat(depth) + item.name}</option>)}
              </select>
            </label>
          </div>
          <RolePreset lang={lang} value={draft.join ? row.role : undefined} apply={preset => update(i, preset)}/>
          <label>{dt('duty')}
            <textarea className="st-row-duty" rows={2} maxLength={2000} value={row.duty}
              onChange={e => update(i, { duty: e.target.value })}/>
          </label>
        </div>}
      </div>
    })}
  </div>
}

export function Staff({ directory, room, close, inspect, create, initialAgent }: Props) {
  const t = useT()
  const fmt = useFmt()
  const lang = useI18n(s => s.lang)
  const tx = staffText(lang)
  const dt = directoryText(lang)
  const snapshot = useAppStore(s => s.snapshot)
  const connections = useAppStore(s => s.connections)
  const [refresh, reload] = useState(0)
  const [budget, setBudget] = useState(initialBudget)
  const [retired, showRetired] = useState(false)
  const [term, search] = useState('')
  const [draft, edit] = useState<Draft>()
  const [dirty, touched] = useState(false)
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [notice, message] = useState('')
  const [selected, select] = useState(() => {
    const person = snapshot.agents.find(a => a.id === initialAgent)
    return snapshot.workspaces.find(w => w.id === person?.workspaceId)?.serverId
  })
  const hosts = snapshot.servers
  const online = (id: string) => !!connections[id]?.connected
  const host = hosts.find(h => h.id === selected) ?? hosts.find(h => !selected && online(h.id) && h.kind !== 'desktop') ?? hosts[0]
  const connectable = host && host.kind !== 'desktop'
  const current = connectable && online(host.id)
  const fleet = useStaffFleet(current ? host.id : '', directory.revision, refresh)
  const spaces = new Map(snapshot.workspaces.map(w => [w.id, w]))
  const profiles = new Map(directory.profiles.map(p => [p.agentId, p]))
  const workspaces = snapshot.workspaces.filter(w => w.serverId === host?.id)
  const group = directory.groups.find(g => g.id === room)
  const inHost = (a: Agent) => spaces.get(a.workspaceId)?.serverId === host?.id
  const working = (a: Agent) => a.status === 'running' || !!fleet.working?.has(a.id)
  const counts = new Map<string, number>()
  for (const a of snapshot.agents) {
    const serverId = spaces.get(a.workspaceId)?.serverId
    // Interactive tmux and a one-shot CLI can run independently.
    const slots = Number(a.status === 'running') + Number(!!fleet.working?.has(a.id))
    if (serverId && slots) counts.set(serverId, (counts.get(serverId) || 0) + slots)
  }
  const active = snapshot.agents.filter(inHost)
  const archived = fleet.archived.filter(inHost)
  const name = (a: Agent) => profiles.get(a.id)?.nickname || a.name
  const query = term.trim().toLowerCase()
  const people = (retired ? archived : active).filter(a => !query ||
    [name(a), a.name, employeeCode(a.employeeNo), spaces.get(a.workspaceId)?.name, cliName(a.command), profiles.get(a.id)?.title]
      .some(value => value?.toLowerCase().includes(query)))
    .sort((a, b) => Number(b.id === initialAgent) - Number(a.id === initialAgent) || b.employeeNo - a.employeeNo)
  const known = [...snapshot.agents, ...fleet.archived].map(name).concat(directory.profiles.map(p => p.nickname))
  const names = defaults[language[lang]]
  const used = draft?.nickname.trim() ?? ''
  const batch = draft?.batch
  const proposed = batch ? batch.rows.slice(0, batch.count).map(row => row.nickname) : [used]
  const issues = nameIssues(known, proposed).map(issue =>
    issue === 'empty' ? tx('required') : issue === 'code' ? t('room.reservedCode') : issue ? dt(issue) : '')
  const firstIssue = issues.findIndex(Boolean)
  const invalid = issues[0]
  const ws = workspaces.find(w => w.id === draft?.workspaceId)
  const reading = current ? fleet.items.get(host.id) : undefined
  const sample = reading?.sample
  const running = counts.get(host?.id) ?? 0
  const estimate = estimateCapacity(sample, budget, running)
  useEffect(() => { void useAppStore.getState().refreshConnections() }, [])

  function tune(next: Budget) {
    setBudget(next)
    try { localStorage.setItem(budgetKey, JSON.stringify(next)) } catch { /* session only */ }
  }
  function reset() { warn(''); message(''); search(''); touched(false); edit(undefined) }
  function start(multiple: boolean) {
    const first = workspaces[0]
    if (!first) return
    reset()
    // Pin the machine even if another host connects during editing.
    select(host.id)
    edit({ nickname: suggestName(known, names), avatar: '', workspaceId: first.id, command: commandFor(first),
      departmentId: '', title: '', duty: '', join: !!group, batch: multiple ? resizeBatch(undefined, 4, known, names) : undefined })
  }
  function change(part: Partial<Draft>) {
    if (draft) edit({ ...draft, ...part })
    touched(true)
    warn(''); message('')
  }
  async function fillTeam() {
    if (!batch || busy) return
    const replacing = batch.count > itRoles.length ||
      batch.rows.slice(0, itRoles.length).some(row => row.title.trim() || row.duty.trim())
    if (replacing && !await confirmAction({
      title: tx('itTeam'), message: tx('replaceRoles'), confirmLabel: tx('itTeam'), tone: 'warning',
    })) return
    change({ batch: itRoster(batch, lang, known, names) })
  }
  async function leave(next: () => void) {
    if (!busy && (!dirty || await confirmAction({
      title: tx(batch ? 'batch' : 'onboard'), message: dt('discard'), tone: 'warning', confirmLabel: dt('discardAction'),
    }))) { reset(); next() }
  }
  function problem(e: unknown) {
    const reason = errText(e)
    const row = reason.match(/employee (\d+):/)
    const prefix = row && batch ? tx('employee').replace('{n}', row[1]) + ' · ' : ''
    for (const [key, value] of [
      ['employee nickname already exists', dt('taken')],
      ['invalid employee nickname', tx('required')],
      ['employee session is still open', tx('session')],
      ['unable to verify employee session', tx('verify')],
      ['employee has active work', tx('busy')],
      ['employee status changed', dt('conflict')],
      ['room directory changed', dt('conflict')],
    ]) if (reason.includes(key)) return prefix + value
    return reason
  }
  async function connect() {
    wait(true); warn('')
    try {
      await servers.connect(host.id)
      await useAppStore.getState().refreshConnections()
      reload(n => n + 1)
    } catch (e) { warn(errText(e)) }
    finally { wait(false) }
  }
  async function save(another: boolean) {
    if (disabled || !draft) return
    wait(true); warn(''); message('')
    const { join, batch, role, ...data } = draft
    const input = { ...data,...(join && !batch && role ? {role}:{}), nickname: used, roomId: join ? room : 'all', revision: directory.revision }
    try {
      const saved = batch ? await rooms.hireBatch(batchHires(batch, input)) : [await rooms.hire(input)]
      const code = (i: number) => employeeCode(saved[i].employeeNo)
      touched(false); showRetired(false)
      message(batch ? [tx('created').replace('{n}', String(saved.length)), code(0) + (saved.length > 1 ? ' – ' + code(saved.length - 1) : '')].join(' · ') :
        [tx('hired'), used, code(0)].join(' · '))
      edit(another && !batch ? { ...draft, nickname: suggestName([...known, used], names), avatar: '' } : undefined)
      reload(n => n + 1)
      await useAppStore.getState().refreshSnapshot()
    } catch (e) { warn(problem(e)) }
    finally { wait(false) }
  }
  async function archive(a: Agent) {
    if (busy) return
    const label = [name(a), employeeCode(a.employeeNo)].join(' ')
    if (!retired && !await confirmAction({
      title: tx('archive') + ' · ' + label, confirmLabel: tx('archive'), tone: 'warning',
      message: tx('confirmArchive'), points: [[host.name, spaces.get(a.workspaceId)?.name, a.command].join(' · ')],
    })) return
    wait(true); warn(''); message('')
    try {
      await rooms.setArchived(a.id, !retired)
      await useAppStore.getState().refreshSnapshot()
      reload(n => n + 1)
      message([tx(retired ? 'restored' : 'recycled'), label].join(' · '))
    } catch (e) { warn(problem(e)) }
    finally { wait(false) }
  }
  const disabled = busy || !ws || firstIssue >= 0 || !connectable
  const exceeds = batch && fleet.working && estimate && batch.count > estimate.more
  const pane = draft ? 'onboard' : retired ? 'recycled' : 'active'
  return <Sheet title={tx('title')} wide close={() => void leave(close)} busy={busy}>
    <SheetTitle title={tx('title')} close={() => void leave(close)} busy={busy}/>
    {!host ? <div className="st-empty"><button className="rw-btn rw-primary" onClick={() => create()}><Plus/>{t('server.addHost')}</button></div> :
      <div className="st-staff" data-hiring={!!draft}>
        <aside>
          <div className="st-row st-summary"><strong>{t('server.host')} · {hosts.length}</strong>
            <button className="rw-icon" title={t('common.refresh')} aria-label={t('common.refresh')} disabled={busy} onClick={() => {
              void useAppStore.getState().refreshConnections()
              void useAppStore.getState().refreshSnapshot()
              reload(n => n + 1)
            }}><RefreshCw/></button></div>
          <div className="st-rail">
            {hosts.map(h => {
              const live = online(h.id) && h.kind !== 'desktop'
              const data = live ? fleet.items.get(h.id)?.sample : undefined
              const slots = fleet.working && estimateCapacity(data, budget, counts.get(h.id) ?? 0)
              return <button key={h.id} className="st-server" data-host={h.id} disabled={busy}
                aria-pressed={h === host} onClick={() => {
                  if (h !== host) void leave(() => { select(h.id); showRetired(false) })
                }}>
                <span className="st-host-icon" data-online={live}>{h.kind === 'local' || h.kind === 'localwin' ? <Monitor/> : <Server/>}</span>
                <span className="rw-meta"><strong title={h.name}>{h.name}</strong>
                  <small>{slots ? tx('spare') + ' ' + slots.more + ' / ' + slots.full : h.kind === 'desktop' ? tx('onlyScreen') :
                    t(live ? 'serverDetail.connected' : 'serverDetail.disconnected')}</small>
                </span>
              </button>
            })}
          </div>
        </aside>
        <div className="st-content">
          <div className="rw-scroll">
            <section className="st-machine">
              <div className="st-row">
                <strong className="st-hostname">{host.name}</strong>
                {reading?.sample && <time>{fmt.time(reading.at / 1000)}</time>}
                {!current && connectable && <button className="rw-link" disabled={busy} onClick={() => void connect()}>{t('serverDetail.connect')}</button>}
              </div>
              {!connectable ? <small>{tx('onlyScreen')}</small> : !current ? <small>{tx('offline')}</small> :
                !sample || sample.cpu == null || sample.memory == null || !estimate ? <small>{sample ? tx('partial') :
                  reading?.state === 'stale' ? tx('stale') : t(reading?.state === 'failed' ? 'metrics.readFailed' : 'metrics.reading')}</small> :
                <>
                  <small className="st-spec">{[sample.distro, sample.arch, sample.cpuModel, sample.product].filter(v => typeof v === 'string' && v).join(' · ')}</small>
                  <div className="st-meters">
                    {([['CPU', Cpu, sample.cores + ' vCPU', sample.cpu],
                      [t('metrics.memory'), MemoryStick, (sample.total / gib).toFixed(1) + ' GiB', sample.memory]] as const)
                      .map(([title, Icon, amount, pct]) => <div key={title}>
                        <div className="st-row"><Icon size={16}/><span>{amount}</span><small>{pct.toFixed(0)}%</small></div>
                        <meter min={0} max={100} value={pct} aria-label={title} data-hot={pct >= 80}/>
                      </div>)}
                  </div>
                </>}
              {connectable && <>
                <div className="st-capacity">
                  <div><small>{tx('load')}</small><strong>{estimate?.full ?? '—'}</strong></div>
                  <div><small>{tx('running')}</small><strong>{current && fleet.working ? running : '—'}</strong></div>
                  <div><small>{tx('spare')}</small><strong>{fleet.working && estimate ? estimate.more : '—'}</strong></div>
                </div>
                <details className="st-budget">
                  <summary><SlidersHorizontal size={14}/>{tx('per')} · {budget.cpu} vCPU · {budget.ram} GiB<ChevronDown size={15}/></summary>
                  <div className="st-row">
                    <label>CPU<select value={budget.cpu} onChange={e => tune({ ...budget, cpu: Number(e.target.value) })}>
                      {cpus.map(n => <option key={n} value={n}>{n} vCPU</option>)}
                    </select></label>
                    <label>{t('metrics.memory')}<select value={budget.ram} onChange={e => tune({ ...budget, ram: Number(e.target.value) })}>
                      {memory.map(n => <option key={n} value={n}>{n} GiB</option>)}
                    </select></label>
                  </div>
                  <small>{tx('estimate')}</small>
                </details>
                {!batch && estimate && fleet.working && !estimate.more && <small className="st-risk">{tx('saturated')}</small>}
              </>}
            </section>
            <section key={pane} className="st-body">
              {draft ? <fieldset className="st-form" disabled={busy}>
                <div className="st-row">
                  <strong>{tx(batch ? 'batch' : 'onboard')}</strong>
                  <small>{tx('auto')}</small>
                </div>
                {batch && <div className="st-it-team">
                  <button type="button" className="rw-btn st-it-roster" onClick={() => void fillTeam()}>
                    <UsersRound/>{tx('itTeam')}
                  </button>
                  <small>{tx('teamHint')}</small>
                </div>}
                <div className="st-fields">
                  <label>{t('agent.workspace')}
                    <select value={ws?.id ?? ''} className="st-workspace"
                      onChange={e => {
                        const chosen = spaces.get(e.target.value)
                        if (chosen) change({ workspaceId: chosen.id, command: commandFor(chosen) })
                      }}>
                      {!ws && <option value="" disabled>{t('panel.workspaceNotFound')}</option>}
                      {workspaces.map(w => <option key={w.id} value={w.id}>
                        {snapshot.projects.find(p => p.id === w.projectId)?.name} · {w.name}
                      </option>)}
                    </select>
                  </label>
                  <label>CLI
                    <BrandSelect brand={cliName(draft.command)} className="st-command" value={draft.command} onChange={e => change({ command: e.target.value })}>
                      {commands.map(cmd => <option key={cmd} value={cmd}>{cliName(cmd)}</option>)}
                    </BrandSelect>
                  </label>
                </div>
                {ws && <small>{host.name} · {ws.remotePath}</small>}
                {ws && (!['local', 'ssh'].includes(host.kind) || !ws.remotePath.startsWith('/')) &&
                  <small className="st-risk">{tx('terminalOnly')}</small>}
                <div className="st-fields">
                  {batch ? <label>{tx('count')}
                    <select className="st-batch-count" value={batch.count} onChange={e =>
                      change({ batch: resizeBatch(batch, Number(e.target.value), known, names) })}>
                      {Array.from({ length: maxBatch }, (_, i) => <option key={i}>{i + 1}</option>)}
                    </select>
                  </label> : <div className="st-name">
                    <label>{dt('nickname')}
                      <input className="st-nickname" maxLength={40} value={draft.nickname} aria-invalid={!!invalid}
                        onChange={e => change({ nickname: e.target.value })}/>
                    </label>
                    <button className="rw-icon" title={tx('nextName')} aria-label={tx('nextName')}
                      onClick={() => change({ nickname: suggestName([...known, used], names) })}><Dices/></button>
                  </div>}
                  <label>{dt('department')}
                    <select className="st-department" value={draft.departmentId} onChange={e => change({ departmentId: e.target.value })}>
                      <option value="">{dt('unassigned')}</option>
                      {hierarchy(directory.departments).map(({ item, depth }) =>
                        <option key={item.id} value={item.id}>{'— '.repeat(depth) + item.name}</option>)}
                    </select>
                  </label>
                </div>
                {group && <label className="st-row st-join"><input type="checkbox" checked={draft.join}
                  onChange={e => change({ join: e.target.checked })}/>{tx('join')} #{group.name}</label>}
                {group && draft.join && <small>{tx('grant')}</small>}
                {batch ? <BatchRoster lang={lang} batch={batch} change={change} directory={directory} issues={issues} draft={draft}/> : <>
                  {invalid && <p role="alert">{invalid}</p>}
                  <div className="st-fields">
                    <label>{dt('title')}<input className="st-title" value={draft.title} maxLength={60}
                      onChange={e => change({ title: e.target.value, role:undefined })}/></label>
                    <RolePreset lang={lang} value={draft.join ? draft.role : undefined} apply={change}/>
                  </div>
                  <label>{dt('duty')}
                    <textarea className="st-duty" rows={2} maxLength={2000} value={draft.duty}
                      onChange={e => change({ duty: e.target.value })}/>
                  </label>
                </>}
                {!batch && <small>{tx('noExecution')}</small>}
              </fieldset> : <>
                <div className="st-row st-tabs">
                  <button aria-pressed={!retired} disabled={busy} onClick={() => { reset(); showRetired(false) }}>{tx('active')} {active.length}</button>
                  <button aria-pressed={retired} disabled={busy} className="st-recycled"
                    onClick={() => { reset(); showRetired(true) }}>{tx('recycled')} {fleet.archiveError ? '—' : archived.length}</button>
                  {connectable && (workspaces.length ?
                    <div className="st-hire-actions">
                      <button className="rw-btn st-hire" onClick={() => start(false)} disabled={busy}><UserRoundPlus/>{tx('onboard')}</button>
                      <button className="rw-btn rw-primary st-bulk" onClick={() => start(true)} disabled={busy}><UsersRound/>{tx('batch')}</button>
                    </div> :
                    <button className="rw-btn st-new-workspace" onClick={() => create(host.id)} disabled={busy}><Plus/>{t(snapshot.projects.length ? 'workspace.new' : 'project.new')}</button>)}
                </div>
                <label className="rw-filter"><Search size={16}/><input type="search" value={term} placeholder={tx('find')}
                  aria-label={tx('find')} onChange={e => search(e.target.value)}/></label>
                {retired && fleet.archiveError ? <p role="alert">{fleet.archiveError}</p> : !people.length ?
                  <p className="st-empty">{query ? dt('noMatch') : tx(retired ? 'empty' : 'none')}</p> :
                  people.map(a => {
                    const profile = profiles.get(a.id)
                    const space = spaces.get(a.workspaceId)
                    const cli = cliName(a.command)
                    const location = [cli, space?.name].filter(Boolean).join(' · ')
                    const label = [profile?.title, location].filter(Boolean).join(' · ')
                    return <div key={a.id} data-agent={a.id} className="st-person">
                      <button type="button" disabled={retired || busy} onClick={() => inspect(a.id)} title={label}>
                        <Avatar person={{ id: a.id, name: name(a), profile }} size={33}/>
                        <span className="rw-meta">
                          <strong>{name(a)} <span>{employeeCode(a.employeeNo)}</span></strong>
                          <small>
                            {!retired && working(a) && current && <b>{tx('running')} · </b>}
                            {profile?.title}{profile?.title && location && ' · '}
                            <BrandIcon brand={cli} size={13} fallback={null} className="mr-1 align-middle"/>
                            {location}
                          </small>
                        </span>
                      </button>
                      <button className={'rw-link ' + (retired ? 'st-restore' : 'st-archive')} disabled={busy}
                        onClick={() => void archive(a)} aria-label={tx(retired ? 'restore' : 'archive') + ' ' + name(a)}>
                        {retired ? <ArchiveRestore size={15}/> : <Archive size={15}/>}{tx(retired ? 'restore' : 'archive')}
                      </button>
                    </div>
                  })}
              </>}
            </section>
          </div>
          {(draft || error || notice) && <footer className="st-footer">
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status"><Check size={16}/>{notice}</p>}
            {batch && <small className={exceeds ? 'st-risk' : ''}>{tx(exceeds ? 'over' : 'inactive')}</small>}
            {draft && <div className="st-row">
              <button className="rw-link" disabled={busy} onClick={() => void leave(() => {})}>{t('common.cancel')}</button>
              {batch && firstIssue >= 0 && <button className="st-focus-issue" onClick={e =>
                e.currentTarget.closest('.st-content')?.querySelector<HTMLInputElement>('.st-row-name[aria-invalid=true]')?.focus()}>
                {tx('employee').replace('{n}', String(firstIssue + 1))}
              </button>}
              {!batch && <button className="rw-btn st-save-more" disabled={disabled} onClick={() => void save(true)}>{tx('more')}</button>}
              <button className="rw-btn rw-primary st-submit" disabled={disabled} onClick={() => void save(false)}>
                {batch ? tx('submit').replace('{n}', String(batch.count)) : tx('onboard')}
              </button>
            </div>}
          </footer>}
        </div>
      </div>}
  </Sheet>
}
