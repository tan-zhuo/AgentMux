import { useI18n } from '../../store/useI18n'

const labels = {
  title: ['选人与 Skill 核查','選人與 Skill 核對','担当者とスキルの確認','Staffing and skill check'],
  configure: ['需要分工建议时，请在项目组指定一名可用的技术经理。仅支持本机或 SSH 上的受支持 CLI。','需要分工建議時，請在專案組指定一名可用的技術經理。限本機或 SSH 支援的 CLI。','提案を受けるには、プロジェクトでローカルまたは SSH の対応 CLI を使う技術責任者を指定します。','To request suggestions, assign a technical lead with a supported local or SSH CLI in the project team.'],
  ask: ['请技术经理分工','請技術經理分工','技術責任者に相談','Ask technical lead'],
  advice: ['技术经理建议','技術經理建議','技術責任者の提案','Technical lead’s advice'],
  suggestion: ['经理推荐','經理推薦','推奨','Lead’s pick'],
  stale: ['人选已变化，需重新核对。','人選已變更，請重新核對。','候補が変わりました。再確認してください。','Candidates changed. Check again.'],
  loading: ['核对本群岗位和负荷…','正在核對本群職務與負荷…','担当と負荷を確認中…','Checking roles and workload…'],
  refresh: ['刷新 Skill 和负荷','重新整理 Skill 與負荷','スキルと負荷を更新','Refresh skills and workload'],
  selected: ['已选','已選','選択済み','Selected'],
  checked: ['已核对','已核對','確認済み','Checked'],
  check: ['需核对','需核對','要確認','Check'],
  choose: ['选用','選用','選択','Select'],
  compare: ['比较组员','比較組員','候補の比較','Compare candidates'],
  empty: ['没有可选的其他组员','沒有其他可選的組員','他に選べる担当者がいません','No other eligible candidates'],
  unfilled: ['待选','待選','未選択','Unassigned'],
  missing: ['负责人不可用','負責人無法使用','担当者は利用不可','Assignee unavailable'],
  stage: ['阶段','階段','工程','Step'],
  noSkills: ['无可用 Skill','無可用 Skill','利用可能なスキルなし','No available skills'],
  preset: ['岗位预设','職務預設','役割の既定スキル','Role preset'],
  personal: ['个人','個人','個人','Personal'],
  inactive: ['未启用','未啟用','無効','Inactive'],
  unavailable: ['不可用','無法使用','利用不可','Unavailable'],
  private: ['个人 Skill 不传云端','個人 Skill 不傳雲端','個人スキルはクラウドに送信しません','Personal skills stay local'],
  invalid: ['存在失效 Skill','有無效的 Skill','利用不可のスキルあり','Unavailable skills'],
  mismatch: ['请核对岗位','請核對職務','役割を要確認','Check role'],
  matched: ['岗位匹配','職務符合','役割一致','Role match'],
  byTitle: ['职位匹配','職稱符合','肩書き一致','Title match'],
  unknown: ['未指定岗位','尚未指定職務','役割未設定','No project role'],
  total: ['在手','在手','担当中','Workload'],
  active: ['执行中','執行中','実行中','Active'],
  pending: ['待执行','待執行','順番待ち','Waiting'],
  assigned: ['待办','待辦','未着手','Pending'],
  blocked: ['本群卡点','本群卡點','このグループの問題','Blocked here'],
  ranking: ['先看岗位与可用 Skill，再看卡点和跨群负荷。请核对具体技能后选人。','先看職務與可用 Skill，再看卡點和跨群負荷。請核對具體技能再選人。','役割と有効なスキル、問題、全グループの負荷の順に並べています。スキルの内容を確認して選んでください。','Sorted by role, available skills, blockers and workload across groups. Check the specific skills before choosing.'],
  cloud: ['仅传送确认的岗位预设。个人 Skill 留在本地。','僅傳送確認的職務預設。個人 Skill 留在本機。','確認した役割の既定スキルのみ送信します。個人スキルは手元に残ります。','Only approved role presets are sent. Personal skills stay local.'],
  snapshot: ['负荷按全部群统计，卡点仅限本群。','負荷按所有群統計，卡點僅限本群。','負荷は全グループ、問題はこのグループの集計です。','Workload covers all groups. Blockers refer to this group.'],
} as const

export function useStaffingText() {
  const lang = useI18n(s => s.lang)
  return (key: keyof typeof labels) => labels[key][{zh:0, 'zh-Hant':1, ja:2, en:3}[lang]]
}
