import { changeOrchestration } from '../../lib/teamControl'
import { useState } from 'react'
import { call, errText } from '../../lib/api'
import { compareStaff, normalizeRole, type StaffingMode, type StaffingSlot } from '../../lib/staffing'
import { confirmAction } from '../../store/useConfirm'
import { useI18n, useT } from '../../store/useI18n'
import { StaffingPanel } from './Staffing'
import { useStaffingText } from './staffingText'
import type { useStaffing } from './useStaffing'

const scope = [
  '将目标、阶段名称、岗位和候选编号、公开岗位检查清单、Skill 状态统计及负荷数字发送给技术经理。个人 Skill 名称和内容不会附带。只读调用可能消耗额度。建议需逐项选用，不会自动改派或开工。',
  '將目標、階段名稱、職位和候選編號、公開職位檢查清單、Skill 狀態統計及負荷數字傳給技術經理。不會附帶個人 Skill 名稱和內容。唯讀呼叫可能消耗額度。建議需逐項選用，不會自動改派或開工。',
  '目標、工程名、役割、候補番号、公開の役割チェックリスト、スキルの状態別件数と負荷を技術責任者に送ります。読み取り専用の相談で料金が発生する場合があります。提案は個別に選び、実行は別途承認します。',
  'Share the goal, step names, roles, candidate numbers, public role checklists, skill counts by status and workload numbers with the lead. This read-only call may incur charges. Review each suggestion before assigning or starting work.',
]
type Pick = { step:number; id:string; reason:string }

export function ManagerCheck({state,room,mode,goal,slots,apply,disabled,wait,onEnabled,initialOpen}: {
  state:ReturnType<typeof useStaffing>
  room:string
  mode:StaffingMode
  goal:string
  slots:StaffingSlot[]
  apply?:(index:number,id:string)=>void
  disabled:boolean
  wait:(value:boolean)=>void
  onEnabled?:(enabled:boolean)=>void
  initialOpen?:boolean
}) {
  const tx = useStaffingText()
  const lang = useI18n(s=>s.lang)
  const t = useT()
  const [issue,warn] = useState('')
  const [pending,working] = useState(false)
  const [response,setResponse] = useState<{key:string;picks:Pick[]}>()
  const data = state.data
  const tech = data?.people.find(c=>c.id===data.techId && c.eligible && !c.provider)
  // Keep suggestions usable while applying individual choices. A changed
  // goal, roster, role or candidate list invalidates them.
  const key = JSON.stringify([room,goal,mode,data?.revision,slots.map(s=>[s.name,s.role,s.allowed]),data?.people.map(p=>[p.id,p.stamp])])
  const picks = response?.key===key ? response.picks : undefined
  async function ask() {
    if (pending || disabled || !tech || !data) return
    if (!goal.trim()) return warn(t('room.goal'))
    const steps = slots.map((slot,i)=>({
      name:mode==='local' ? '#'+(i+1) : slot.name,role:normalizeRole(slot.role),
      candidates:compareStaff(data.people,slots,i,mode)
        .filter(c=>!slot.readOnly || c.person.id===slot.id)
        .map(({person})=>({id:person.id,stamp:person.stamp})),
    }))
    warn('')
    const ok = await confirmAction({
      title:tx('ask'),message:scope[{zh:0,'zh-Hant':1,ja:2,en:3}[lang]],
      points:[[tech.name,data.techCLI,data.techHost,data.techPath].join(' · '),goal,steps.map(s=>s.name).join(' / ')],
      confirmLabel:tx('ask'),tone:'info',
    })
    if (!ok) return
    working(true)
    wait(true)
    setResponse(undefined)
    try {
      const { enabled } = await changeOrchestration(true)
      onEnabled?.(enabled)
      if (!enabled) return
      const picks=await call<Pick[]>('OrchService','RoomTechAdvice',room,{
        revision:data.revision,manager:{id:tech.id,stamp:tech.stamp},mode,goal:goal.trim(),steps,
      })
      setResponse({key,picks})
    } catch (e) {warn(errText(e))}
    finally {working(false);wait(false)}
  }
  return <>
    <StaffingPanel state={{...state,refresh:()=>{setResponse(undefined);warn('');state.refresh()}}}
      slots={slots} mode={mode} apply={apply} disabled={disabled || pending} initialOpen={initialOpen}
      ask={tech && apply ? ()=>void ask() : undefined} advice={picks}/>
    {pending && <p className="rw-note" role="status">{tx('ask')}…</p>}
    {issue && <p className="rw-note text-danger" role="alert">{issue}</p>}
  </>
}
