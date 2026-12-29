import { useI18n } from '../store/useI18n'
const strings = {
  search:['全局搜索','全域搜尋','全体検索','Global search'],
  placeholder:['搜索消息、员工、群聊、项目、主机、插件…','搜尋訊息、員工、群聊、專案、主機、外掛…','メッセージ、社員、グループ、プロジェクト、ホスト…','Search messages, people, rooms, projects, hosts, plugins…'],
  all:['综合','綜合','すべて','All'],
  team:['人员与群聊','人員與群聊','メンバー・グループ','People & groups'],
  message:['消息','訊息','メッセージ','Messages'],
  task:['任务','任務','タスク','Tasks'],
  project:['项目','專案','プロジェクト','Projects'],
  employee:['员工','員工','社員','People'],
  room:['群聊','群聊','グループ','Groups'],
  cloud:['AI 云环境','AI 雲端環境','AI クラウド','AI cloud'],
  tool:['工具','工具','ツール','Tools'],
  workspace:['工作区','工作區','ワークスペース','Workspaces'],
  group:['主机分组','主機分組','ホストグループ','Host groups'],
  host:['主机','主機','ホスト','Hosts'],
  terminal:['会话','工作階段','セッション','Sessions'],
  page:['快捷入口','快速入口','ショートカット','Quick links'],
  knowledge:['知识库','知識庫','ナレッジ','Knowledge'],
  file:['知识库文件','知識庫檔案','ファイル','Documents'],
  workflow:['工作流','工作流程','ワークフロー','Workflows'],
  skill:['技能','技能','スキル','Skills'],
  memory:['记忆','記憶','メモリ','Memory'],
  account:['插件与授权','外掛與授權','連携と認証','Integrations'],
  more:['继续搜索','繼續搜尋','さらに検索','Search further'],
  expand:['查看更多','檢視更多','もっと表示','More results'],
  missing:['部分来源暂不可用','部分來源暫不可用','一部の結果を取得できません','Some sources are unavailable'],
  changed:['该结果已变化，请重新搜索','該結果已變化，請重新搜尋','結果が変更されました。再検索してください','This result changed. Search again.'],
  working:['正在检索记录…','正在檢索記錄…','検索中…','Searching records…'],
  private:['仅搜索当前服务中的可见内容','僅搜尋目前服務中的可見內容','表示可能なデータのみを検索','Searches visible content on this service'],
  actions:['命令','命令','コマンド','Commands'],
  resources:['资源','資源','リソース','Resources'],
  docs:['知识与技能','知識與技能','知識とスキル','Knowledge & skills'],
} as const
export function useSearchText(){
  const i={zh:0,'zh-Hant':1,ja:2,en:3}[useI18n(s=>s.lang)]
  return (key:keyof typeof strings)=>strings[key][i]
}
