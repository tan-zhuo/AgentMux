import { useI18n } from '../store/useI18n'

const words = {
  manage: ['高级管理', '進階管理', '詳細管理', 'Advanced'],
  search: ['搜索姓名、工号或 CLI', '搜尋姓名、工號或 CLI', '名前、社員番号、CLI で検索', 'Search by name, ID or CLI'],
  noWorkspace: ['还没有工作区', '尚無工作區', '作業環境がありません', 'No workspaces yet'],
  connect: ['先添加一台可运行 Agent 的主机，再为项目选择工作目录。', '請先新增一台可執行 Agent 的主機，再為專案選擇工作目錄。', 'エージェントを実行できるホストを追加してから、作業ディレクトリを選びます。', 'Add a host that can run agents, then choose a working directory for this project.'],
  setup: ['选择主机和工作目录，就可以在这里添加 Agent。', '選擇主機和工作目錄，即可在此新增 Agent。', 'ホストと作業ディレクトリを選ぶと、ここにエージェントを追加できます。', 'Choose a host and working directory to start adding agents.'],
  add: ['新建 Agent 时可选择工作区和命令行工具。', '新增 Agent 時可選擇工作區和命令列工具。', 'エージェントの追加時に作業環境と CLI を選択できます。', 'Choose a workspace and CLI when adding an agent.'],
  missing: ['该工作区的主机不可用，请检查工作区配置。', '此工作區的主機不可用，請檢查工作區設定。', 'ホストが利用できません。作業環境の設定を確認してください。', 'Host unavailable. Check the workspace settings.'],
  more: ['显示更多成员', '顯示更多成員', 'さらに表示', 'Show more members'],
} as const

export function useProjectPeopleText() {
  const lang = useI18n(s => s.lang)
  const i = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  return (key: keyof typeof words) => words[key][i]
}
