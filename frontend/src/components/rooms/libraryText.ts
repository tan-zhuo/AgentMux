import { useI18n } from '../../store/useI18n'

const words = {
  library: ['工作流库','工作流程庫','フロー一覧','Workflows'],
  history: ['运行记录','執行紀錄','実行履歴','Run history'],
  advanced: ['高级协作','進階協作','詳細設定','Advanced'],
  search: ['搜索流程或步骤','搜尋流程或步驟','フロー・ステップを検索','Find a workflow or step'],
  searchGroup: ['搜索工作群','搜尋工作群組','グループを検索','Find a group'],
  room: ['工作群','工作群組','グループ','Group'],
  all: ['所有群与项目','所有群組與專案','すべてのグループ・プロジェクト','All groups and projects'],
  linked: ['全部关联群','所有關聯群組','関連グループすべて','All linked groups'],
  linkedRecent: ['仅显示当前绑定下最近 100 条匹配任务。普通聊天和无法确认归属的旧记录不计入项目。','僅顯示目前綁定下最近 100 筆相符任務。一般聊天和無法確認歸屬的舊記錄不計入專案。','現在の関連付けで条件に合う直近 100 件のタスク。会話と所属不明の過去の記録は除きます。','Latest 100 matching tasks under current project links. Excludes chats and older records without a verified link.'],
  open: ['打开画布','開啟畫布','キャンバスを開く','Open canvas'],
  chat: ['进入群聊','進入群聊','チャットへ','Open chat'],
  make: ['设为默认','設為預設','既定にする','Set default'],
  unset: ['取消默认','取消預設','既定を解除','Clear default'],
  unassigned: ['未指定默认流程','未指定預設流程','既定フローなし','No default workflow'],
  hint: ['设为默认后，在群里打开工作流时会自动载入。执行前仍需确认。','設為預設後，從群內開啟工作流程時會自動載入。執行前仍需確認。','チャットで既定のフローを開きます。実行には確認が必要です。','Your default opens from this group’s chat. Runs still need approval.'],
  noResult: ['没有匹配项','沒有符合的項目','該当なし','No matches'],
  retry: ['工作流或群信息已更改，请刷新后重试。','工作流程或群組資訊已變更，請重新整理後再試。','グループまたはフローが変更されました。更新してください。','Workflow or group changed. Refresh and try again.'],
  recent: ['最近 100 条协作记录，包含群内任务和高级协作。','最近 100 筆協作記錄，包含群組任務和進階協作。','グループと詳細設定の直近 100 件です。','Up to 100 recent group and advanced runs.'],
} as const
export function useLibraryText() {
  const i = {zh:0,'zh-Hant':1,ja:2,en:3}[useI18n(s => s.lang)]
  return (key: keyof typeof words) => words[key][i]
}
