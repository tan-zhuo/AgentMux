import { useI18n } from '../store/useI18n'

const text = {
  list:['主机清单','主機清單','ホスト一覧','Inventory'],
  wall:['监控大屏','監控大屏','モニター','Monitoring'],
  cloud:['AI 云环境','AI 雲端環境','AI クラウド','AI cloud'],
  cloudLinks:['云环境关联','雲端環境關聯','クラウド連携','Cloud links'],
  groups:['全部分组','全部分組','すべてのグループ','All groups'],
  group:['主机分组','主機分組','グループ','Host group'],
  none:['未分组','未分組','未分類','Ungrouped'],
  create:['新建分组','新增分組','新規グループ','New group'],
  rename:['重命名分组','重新命名分組','名前の変更','Rename group'],
  delete:['删除分组','刪除分組','グループを削除','Delete group'],
  groupName:['分组名称','分組名稱','グループ名','Group name'],
  hint:['例如 华东生产、构建集群','例如 華東生產、建置叢集','例 本番、ビルド用','e.g. Production, Build cluster'],
  deleteNote:['组内主机将移至未分组，主机、连接和工作区都会保留。','組內主機將移至未分組，主機、連線和工作區都會保留。','ホストを未分類に戻します。接続とワークスペースは維持されます。','Hosts move to Ungrouped. Hosts, connections and workspaces are kept.'],
  moveNote:['每台主机可归入一个分组。移动不会修改连接或标签。','每台主機可歸入一個分組。移動不會修改連線或標籤。','ホストは1グループに所属。接続とタグは維持されます。','Each host belongs to one group. Moving preserves connections and tags.'],
  move:['移动到分组','移動到分組','グループに移動','Move to group'],
  batch:['批量分组','批次分組','一括分類','Group hosts'],
  selected:['已选','已選','選択済み','Selected'],
  selectPage:['本页全选','本頁全選','ページを選択','Select page'],
  selectAll:['全选匹配项','全選符合項','全件選択','Select all matches'],
  changed:['分组或主机已变化。请刷新后重新选择。','分組或主機已變化。請重新整理後重新選擇。','一覧が変更されました。更新して選択し直してください。','Hosts or groups changed. Refresh and select again.'],
  unavailable:['分组暂不可用，请重试或检查服务端版本。','分組暫不可用，請重試或檢查伺服器版本。','グループを取得できません。再試行するかサーバーのバージョンを確認してください。','Groups unavailable. Retry or check the server version.'],
  conflict:['分组名已存在','分組名已存在','グループ名が重複しています','Group name already exists'],
  invalid:['请输入 1 至 64 个有效字符','請輸入 1 至 64 個有效字元','1～64文字で入力してください','Enter 1 to 64 valid characters'],
  target:['选择目标分组','選擇目標分組','移動先を選択','Choose a destination'],
  total:['全部主机','全部主機','全ホスト','All hosts'],
  pending:['待采样','待取樣','取得待ち','Pending'],
  fresh:['有效采样','有效取樣','有効な測定値','Fresh samples'],
  failed:['采集失败','採集失敗','取得失敗','Failed'],
  stale:['已过期','已過期','期限切れ','Expired'],
  high:['高占用','高用量','高使用率','High usage'],
  unread:['采集异常','採集異常','取得エラー','Unavailable'],
  disk:['磁盘','磁碟','ディスク','Disk'],
  average:['平均占用','平均用量','平均使用率','Average usage'],
  samples:['有效读数','有效讀數','有効値','Readings'],
  health:['采样覆盖','取樣覆蓋','取得状況','Sample coverage'],
  capacity:['已采样资源','已取樣資源','測定済みリソース','Sampled resources'],
  rank:['占用排行','用量排行','使用率順','Highest usage'],
  info:['仅采集已连接主机，优先当前页和所选主机。读数 60 秒后过期，磁盘取占用最高的卷。','僅採集已連線主機，優先目前頁面和所選主機。讀數 60 秒後過期，磁碟取用量最高的卷。','接続中のみ。現在のページと選択中のホストを優先。60秒で失効。ディスクは最大使用率のボリューム。','Connected hosts only. Current page and selected host first. Readings expire after 60s. Disk shows the fullest volume.'],
  basis:['平均值按各项有效读数计算，未连接、仅远程桌面及 AI 云环境不参与。','平均值按各項有效讀數計算，未連線、僅遠端桌面及 AI 雲端環境不參與。','有効な測定値のみで平均を算出。未接続、画面のみ、AI クラウドは対象外。','Averages use available readings per metric. Disconnected, screen-only and AI cloud resources are excluded.'],
  waiting:['暂无有效读数','暫無有效讀數','有効な測定値がありません','No current readings'],
  search:['搜索主机、地址、标签或分组','搜尋主機、位址、標籤或分組','名前・アドレス・タグ・グループ','Search hosts, addresses, tags or groups'],
  page:['页码','頁碼','ページ','Page'],
  next:['下一页','下一頁','次へ','Next page'],
  prev:['上一页','上一頁','前へ','Previous page'],
  uncheck:['清空选择','清空選擇','選択解除','Clear selection'],
  expand:['全屏显示','全螢幕顯示','全画面','Full screen'],
  shrink:['退出全屏','退出全螢幕','全画面解除','Exit full screen'],
  groupCompare:['分组概况','分組概況','グループ概要','By group'],
  searchGroup:['筛选分组','篩選分組','グループを検索','Filter groups'],
} as const

export function useHostText(){
  const i = {zh:0,'zh-Hant':1,ja:2,en:3}[useI18n(s=>s.lang)]
  return (key:keyof typeof text)=>text[key][i]
}

const labels = {
  title:['集群负荷','叢集負荷','ホスト負荷','Fleet load'],
  high:['高占用','高用量','高使用率','High usage'],
  unread:['采集异常','採集異常','取得エラー','Unavailable'],
  default:['默认顺序','預設順序','既定の順序','Default order'],
  cpu:['CPU 优先','CPU 優先','CPU 順','Highest CPU'],
  memory:['内存优先','記憶體優先','メモリ順','Highest memory'],
  disk:['磁盘优先','磁碟優先','ディスク順','Highest disk'],
  load:['负载优先','負載優先','負荷順','Highest load'],
  minute:['1 分钟负载','1 分鐘負載','1 分負荷','1m load'],
  drive:['磁盘','磁碟','ディスク','Disk'],
  stale:['采样已过期','取樣已過期','取得値が古くなりました','Reading expired'],
} as const

export function useFleetText() {
  const lang = useI18n(s => s.lang)
  return (key:keyof typeof labels) => labels[key][{ zh:0,'zh-Hant':1,ja:2,en:3 }[lang]]
}
