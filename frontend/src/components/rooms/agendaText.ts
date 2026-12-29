import { useI18n } from '../../store/useI18n'

const text = {
  title: ['本群待办与排期','本群待辦與排程','このグループの予定','Group agenda'],
  everything: ['全部','全部','すべて','All'],
  all: ['全部成员','全部成員','全員','All members'],
  pm: ['PM 收件箱','PM 收件匣','PM 受信箱','PM inbox'],
  owners: ['员工待办','員工待辦','担当タスク','To-do list'],
  advice: ['请 PM 建议排期','請 PM 建議排程','PM に相談','Ask PM for advice'],
  advising: ['正在征询 PM…','正在徵詢 PM…','PM に相談中…','Consulting PM…'],
  ask: ['将本单目标、分工、依赖关系、按员工编号统计的跨群负荷与本群进度、卡点数量、PM 岗位 Skill 和本群待排数发给下方 CLI，只读调用一次。建议会发到本群，确认前不启动任务。',
    '將本單目標、分工、依賴、依成員編號統計的跨群負荷、本群進度與阻塞數、PM 崗位 Skill 與本群待排數交給下列 CLI 唯讀執行一次。建議會發到本群，確認前不啟動任務。',
    '今回の目標、担当、依存関係、担当者別の総負荷とこのグループの進捗・問題の件数、PM スキルと未調整件数を下記 CLI に一度送信します。読み取り専用の提案をグループに共有し、実行は承認を待ちます。',
    'Send the goal, steps, dependencies, per-worker totals across groups and progress and blocker counts here (by number), PM preset and group backlog count to the CLI below for one read-only call. Advice is shared here. Work still needs approval.'],
  time: ['安排时间','安排時間','時刻を設定','Schedule'],
  adjust: ['调整时间','調整時間','時刻を変更','Reschedule'],
  earliest: ['最早开工','最早開工','開始予定','Earliest start'],
  queue: ['确认开工','確認開工','実行を承認','Approve work'],
  scheduled: ['确认排期并授权执行','確認排程並授權執行','予定と実行を承認','Schedule and authorize'],
  details: ['服务空闲后自动开工。服务重启或关闭编排器后，未开工的任务需重新确认。','服務空閒後自動開工。重啟或關閉編排器後，未開工的任務需重新確認。','空き次第実行します。再起動または無効化の後は再承認が必要です。','Starts when the server is free. Unstarted work needs new approval after restart or disabling orchestration.'],
  cancel: ['撤回任务','撤回任務','依頼を取り消す','Withdraw'],
  cancelHint: ['此任务将从待办和排期中移除，群内保留记录。','此任務會從待辦和排程中移除，群內保留記錄。','予定から削除し、グループの記録を残します。','Remove from the agenda. Keep the record in this group.'],
  invalid: ['请选择未来一年内的时间。','請選擇未來一年內的時間。','今から1年以内を選択してください。','Choose a future time within one year.'],
  changed: ['成员、资料或执行目标已变化，请撤回后重新派单。','成員、資料或執行目標已變更，請撤回後重新派單。','担当者、資料、実行先の変更を確認し、再依頼してください。','Members, resources or targets changed. Withdraw and assign again.'],
  disabled: ['编排器已关闭，重新启用后需要确认开工。','編排器已關閉，重新啟用後需確認開工。','無効化されました。有効にして再承認してください。','Orchestration disabled. Enable and approve again.'],
  restart: ['服务已重启，请重新确认开工。','服務已重新啟動，請重新確認開工。','再起動後、再承認が必要です。','Server restarted. Approve again to start.'],
  busy: ['服务正在处理其他工作，请稍后再请 PM 建议排期。','服務忙碌中，請稍後再請 PM 建議排程。','処理中です。後で PM に相談してください。','Server busy. Ask for advice again later.'],
  loading: ['等待服务端空闲','等待服務端空閒','空きを待機中','Waiting for a free slot'],
  proposal: ['排期建议','排程建議','日程案','Scheduling advice'],
  steps: ['查看分工与权限','檢視分工與權限','担当と権限を確認','Review assignments and permissions'],
  empty: ['这个筛选下没有待办','這個篩選下沒有待辦','該当する予定はありません','Nothing in this view'],
} as const

export function useAgendaText() {
  const lang = useI18n(s => s.lang)
  return (key: keyof typeof text) => text[key][{ zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]]
}
