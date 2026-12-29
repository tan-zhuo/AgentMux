import { useI18n } from '../store/useI18n'

const labels = {
  links: ['云环境关联', '雲端環境關聯', 'クラウド連携', 'Cloud links'],
  hint: ['按群显示上次保存的状态。无需 SSH，不采集主机指标。', '按群組顯示上次儲存的狀態。無需 SSH，不收集主機指標。', 'グループ別の保存済み状態です。SSH 不要で、ホストの指標は収集しません。', 'Last saved state per group. No SSH or host metrics.'],
  setup: ['在群内的「云账号」关联环境或重新检查。', '請在群組的「雲端帳號」連結環境或重新檢查。', 'グループの「クラウド」で環境の連携・再確認ができます。', 'Open Cloud in the group to link or recheck an environment.'],
  open: ['进入群聊', '進入群組', 'グループへ', 'Open chat'],
  all: ['全部工作群', '全部工作群組', '全グループ', 'All groups'],
  provider: ['全部平台', '全部平台', '全プロバイダー', 'All providers'],
  search: ['搜索项目、群、成员、仓库或环境', '搜尋專案、群組、成員、儲存庫或環境', 'プロジェクト・グループ・担当者・リポジトリ・環境', 'Search projects, groups, people, repos or environments'],
  empty: ['还没有关联云环境', '尚未連結雲端環境', '連携済みの環境はありません', 'No cloud environments linked'],
  supported: ['可关联 OpenAI Agents、Anthropic Managed Agents 或 Codex Cloud 环境。单独登录或配置聊天密钥不会创建环境。', '可連結 OpenAI Agents、Anthropic Managed Agents 或 Codex Cloud 環境。單獨登入或設定聊天金鑰不會建立環境。', 'OpenAI Agents、Anthropic Managed Agents、Codex Cloud に対応。ログインやチャット用キーの設定だけでは環境は作成されません。', 'Link an OpenAI Agents, Anthropic Managed Agents or Codex Cloud environment. Signing in or saving a chat key alone does not create one.'],
  none: ['没有匹配的关联', '沒有符合的連結', '該当する連携はありません', 'No matching links'],
  failed: ['无法读取云环境关联，请重试或检查服务端版本。', '無法讀取雲端環境關聯，請重試或檢查伺服器版本。', '連携を読み込めません。再試行するかサーバーのバージョンを確認してください。', 'Could not load cloud links. Retry or check the server version.'],
  refresh: ['重新读取已保存的记录', '重新讀取已儲存的記錄', '保存済み情報を再読込', 'Reload saved records'],
  check: ['上次记录', '上次記錄', '最終記録', 'Last recorded'],
  project: ['未关联项目', '未連結專案', 'プロジェクト未連携', 'No linked project'],
  repo: ['群仓库', '群組儲存庫', 'グループのリポジトリ', 'Group repository'],
  missing: ['尚未关联仓库', '尚未連結儲存庫', 'リポジトリ未連携', 'No repository linked'],
  note: ['仓库备注', '儲存庫備註', 'リポジトリのメモ', 'Repository note'],
  mismatch: ['仓库不匹配，请在群内核对。', '儲存庫不符，請在群組內核對。', 'リポジトリが一致しません。グループで確認してください。', 'Repository mismatch. Check the group settings.'],
  config: ['已保存环境配置，运行状态需在平台核对。', '已儲存環境設定，執行狀態需在平台核對。', '環境設定が保存されています。稼働状況は提供元で確認してください。', 'Configuration saved. Check the provider for runtime status.'],
  limited: ['个人订阅仅可在本机桌面端管理。', '個人訂閱僅可在本機桌面端管理。', '個人契約はローカルのデスクトップアプリでのみ管理できます。', 'Manage personal plans on the local desktop.'],
  verify: ['实际仓库与权限请在 Codex 核对。', '實際儲存庫與權限請在 Codex 核對。', '実際のリポジトリと権限は Codex で確認してください。', 'Check the actual repository and access in Codex.'],
  more: ['显示更多关联', '顯示更多連結', 'さらに表示', 'Show more links'],
} as const

export function useHostCloudText() {
  const i = {zh: 0, 'zh-Hant': 1, ja: 2, en: 3}[useI18n(s => s.lang)]
  return (key: keyof typeof labels) => labels[key][i]
}
