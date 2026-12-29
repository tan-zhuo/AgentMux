import type { Lang } from '../../lib/i18n'
import { useI18n } from '../../store/useI18n'

const keys: Record<Lang, number> = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }
const messages = {
  find: ['搜索群聊', '搜尋群組', 'グループを検索', 'Search chats'],
  editGroup: ['编辑群聊','編輯群組','グループを編集','Edit group'],
  noGroups: ['没有匹配的群聊','沒有符合的群組','該当するグループはありません','No matching chats'],
  noPinned: ['还没有置顶群聊','還沒有置頂群組','ピン留めしたグループはありません','No pinned chats yet'],
  code: ['代码','程式碼','コード','Code'],
  all: ['全部','全部','すべて','All'],
  groups: ['群聊','群聊','グループ','Groups'],
  pinned: ['置顶','置頂','ピン留め','Pinned'],
  pin: ['置顶群聊','置頂群聊','グループを固定','Pin chat'],
  unpin: ['取消置顶','取消置頂','固定を解除','Unpin chat'],
  draft: ['草稿','草稿','下書き','Draft'],
  chatTab: ['消息','訊息','トーク','Chat'],
  progressTab: ['进度汇报','進度彙報','進捗','Progress'],
  libraryTab: ['知识库','知識庫','資料','Library'],
  workflowTab: ['工作流','工作流','フロー','Flows'],
  history: ['搜索群消息','搜尋群組訊息','メッセージ検索','Search messages'],
  loaded: ['在已加载的消息中搜索','搜尋已載入的訊息','読み込み済みのメッセージを検索','Search loaded messages'],
  previous: ['上一条','上一則','前へ','Previous'],
  next: ['下一条','下一則','次へ','Next'],
  other: ['更多操作','更多操作','その他の操作','More actions'],
  rooms: ['消息','訊息','トーク','Chats'],
  tasks: ['任务','任務','タスク','Tasks'],
  team: ['协作','協作','連携','Teams'],
  terminal: ['终端','終端','端末','Shell'],
  hosts: ['主机','主機','ホスト','Hosts'],
  tools: ['工具','工具','ツール','Tools'],
  places: ['项目与主机','專案與主機','プロジェクトとホスト','Projects and hosts'],
} as const

export function useMessageLabels() {
  const lang = useI18n(s => s.lang)
  return (key: keyof typeof messages) => messages[key][keys[lang]]
}
