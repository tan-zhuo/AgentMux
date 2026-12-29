import type { Lang, Params } from '../lib/i18n'

const labels = {
  title: ['数据与备份', '資料與備份', 'データとバックアップ', 'Data & backups'],
  server: ['独立服务器', '獨立伺服器', '専用サーバー', 'Standalone server'],
  desktop: ['桌面核心', '桌面核心', 'デスクトップコア', 'Desktop core'],
  android: ['安卓本机核心', 'Android 本機核心', 'Android 端末のコア', 'Android device core'],
  serverInfo: [
    '记录保存在这台服务器上。只要服务器在线，关闭客户端后已启动的群任务会继续。换设备时连接同一地址并输入访问令牌，即可查看记录。',
    '記錄儲存在這台伺服器上。只要伺服器在線，關閉用戶端後已啟動的群組任務會繼續。換裝置時連線至相同位址並輸入存取權杖，即可查看記錄。',
    '記録はサーバーに保存されます。稼働中はクライアントを閉じても開始済みのグループ作業が続きます。別の端末でも同じアドレスとトークンで記録を開けます。',
    'This server stores the records and continues active group tasks after you close the client. Keep it online. On a new device, connect to the same address with the access token.',
  ],
  desktopInfo: [
    '记录保存在运行桌面核心的电脑上。退出核心会中断群任务和定时备份。需要持续运行时，请连接独立服务器。',
    '記錄儲存在執行桌面核心的電腦上。結束核心會中斷群組任務和排程備份。若需持續執行，請連線至獨立伺服器。',
    '記録はコアを実行中のパソコンに保存されます。コアの終了でグループ作業と定期バックアップも停止します。常時稼働には専用サーバーに接続してください。',
    'The desktop computer stores your records. Quitting its core interrupts group tasks and scheduled backups. Use a standalone server for continuous operation.',
  ],
  androidInfo: [
    '记录和本机备份都在应用内。系统停止后台服务会中断群任务，卸载可能清除数据。请导出备份，长期运行建议使用独立服务器。',
    '記錄和本機備份都在應用程式內。系統停止背景服務會中斷群組任務，解除安裝可能清除資料。請匯出備份，長期執行建議使用獨立伺服器。',
    '記録と端末内バックアップはアプリに保存されます。サービス停止で作業が中断し、アンインストールでデータが消える場合があります。バックアップを書き出し、常時稼働には専用サーバーをご利用ください。',
    'Records and local backups live inside the app. Stopping its service interrupts tasks. Uninstalling can erase both. Export a copy and use a standalone server for continuous operation.',
  ],
  switch: ['切换连接', '切換連線', '接続を切り替える', 'Switch connection'],
  separate: [
    '本机与远程记录各自独立，切换连接不会自动迁移或合并。可用加密备份迁移到新核心。',
    '本機與遠端記錄各自獨立，切換連線不會自動移轉或合併。可用加密備份移轉到新核心。',
    '端末とサーバーの記録は個別です。接続先を変更しても移行や統合はされません。新しいコアに移行するには暗号化バックアップをお使いください。',
    'Local and remote records are separate. Switching connections does not merge or move them. Restore an encrypted backup to migrate to a new core.',
  ],
  status: ['备份状态', '備份狀態', 'バックアップの状態', 'Backup status'],
  last: ['最近成功', '最近成功', '前回の成功', 'Last success'],
  next: ['下次计划', '下次排程', '次回の予定', 'Next run'],
  running: ['正在备份', '正在備份', '処理中', 'Backing up'],
  paused: ['定时已关闭', '排程已關閉', '定期実行オフ', 'Schedule off'],
  ready: ['定时已开启', '排程已開啟', '定期実行オン', 'Schedule on'],
  pending: ['尚未设置', '尚未設定', '未設定', 'Not set up'],
  failed: ['备份异常', '備份異常', 'エラー', 'Needs attention'],
  auto: ['自动备份', '自動備份', '自動バックアップ', 'Automatic backups'],
  interval: ['备份频率', '備份頻率', '間隔', 'Frequency'],
  hourly: ['每小时', '每小時', '毎時', 'Every hour'],
  hours: ['每 {n} 小时', '每 {n} 小時', '{n} 時間ごと', 'Every {n} hours'],
  daily: ['每天', '每天', '毎日', 'Daily'],
  weekly: ['每周', '每週', '毎週', 'Weekly'],
  keep: ['保留份数（1–100）', '保留份數（1–100）', '保持する件数（1〜100）', 'Copies to keep (1–100)'],
  retention: [
    '新备份成功后，超出保留份数的旧备份会被清理。减少份数前请另存需要的备份。',
    '新備份成功後，超出保留份數的舊備份會被清理。減少份數前請另存需要的備份。',
    'バックアップ成功後、保持件数を超えた古いファイルを削除します。件数を減らす前に必要なファイルを別途保存してください。',
    'After a successful backup, older copies beyond the limit are removed. Save any you need before reducing it.',
  ],
  location: ['核心备份目录', '核心備份目錄', 'コアの保存先', 'Core backup folder'],
  external: ['指定目录', '指定目錄', '指定先', 'Custom location'],
  storage: [
    '同盘备份无法防止磁盘损坏。请下载一份到其他设备。使用备份盘时，首次设置前需将核心机的 AGENTMUX_BACKUP_DIR 指向已挂载的目录，并保持该路径不变。',
    '同碟備份無法防止磁碟損壞。請下載一份到其他裝置。使用備份磁碟時，首次設定前需將核心機器的 AGENTMUX_BACKUP_DIR 指向已掛載的目錄，並保持該路徑不變。',
    'ディスクの故障に備え、別の端末にコピーを保存してください。別ディスクを使う場合は初回設定前にコアの AGENTMUX_BACKUP_DIR にマウント済みの保存先を指定し、以後変更しないでください。',
    'Keep a copy on another device in case the disk fails. To use a mounted backup disk, set AGENTMUX_BACKUP_DIR on the core host before first setup and keep that path unchanged.',
  ],
  coverage: [
    '加密包内含聊天、协作、员工、知识库和已存凭据，使用独立的备份主密钥，原系统密钥不会打包。工作区代码、SSH 私钥文件和原始附件请另行备份。',
    '加密備份包含聊天、協作、員工、知識庫和已存憑證，使用獨立的備份主金鑰，原系統金鑰不會打包。工作區程式碼、SSH 私鑰檔案和原始附件請另行備份。',
    '会話、共同作業、メンバー、ナレッジベース、保存済み資格情報を専用のマスターキーで暗号化します。元のシステムの鍵は含みません。作業ファイル、SSH 秘密鍵ファイル、添付原本は別途保存してください。',
    'Covers chats, collaboration, staff, knowledge and stored credentials. Each encrypted archive uses a separate master key and excludes the original system key. Back up workspace files, SSH private key files and original attachments separately.',
  ],
  setUp: ['生成恢复密钥', '產生復原金鑰', '復元キーを生成', 'Generate recovery key'],
  saveKey: ['保存密钥文件', '儲存金鑰檔案', '鍵ファイルを保存', 'Save key file'],
  confirmKey: [
    '我已将密钥另存到安全位置，知道它无法补领。',
    '我已將金鑰另存到安全位置，了解它無法補發。',
    '再発行できないことを理解し、別の安全な場所に保存しました。',
    'I saved this key in a separate secure place and understand it cannot be recovered.',
  ],
  caution: [
    '恢复密钥只显示这一次，离开此页后消失。请将它与备份分开保管。拿到两者即可读取全部记录和已存凭据。',
    '復原金鑰只顯示這一次，離開此頁後消失。請將它與備份分開保管。取得兩者即可讀取所有記錄和已存憑證。',
    '復元キーはこの画面を離れると再表示できません。バックアップと別の安全な場所に保存してください。両方あればすべての記録と保存済み認証情報を閲覧できます。',
    'This recovery key disappears when you leave. Store it separately from backups. Anyone with both can read every record and saved credential.',
  ],
  copied: ['已复制', '已複製', 'コピー済み', 'Copied'],
  copyFailure: ['复制失败，请手动选择并复制。', '複製失敗，請手動選取並複製。', '選択して手動でコピーしてください。', 'Select the text and copy it manually.'],
  enable: ['开启并首次备份', '啟用並首次備份', '有効化して初回実行', 'Enable & back up now'],
  publicKey: ['备份公钥', '備份公鑰', 'バックアップ公開鍵', 'Backup public key'],
  now: ['立即备份', '立即備份', '今すぐバックアップ', 'Back up now'],
  archives: ['加密备份', '加密備份', '暗号化バックアップ', 'Encrypted backups'],
  empty: ['还没有可用的备份', '還沒有可用的備份', 'バックアップはありません', 'No backups available'],
  saveFile: ['下载', '下載', 'ダウンロード', 'Download'],
  showMore: ['展开全部 {n} 份', '展開全部 {n} 份', '全 {n} 件を表示', 'Show all {n} backups'],
  less: ['收起', '收合', '折りたたむ', 'Show fewer'],
  restore: ['恢复与迁移', '復原與移轉', '復元と移行', 'Restore & migrate'],
  select: ['选择要恢复的备份', '選擇要復原的備份', '復元するバックアップ', 'Backup to restore'],
  prepare: [
    '仅在受信任的恢复机上操作。把备份文件和单独保管的恢复密钥文件准备好。密钥只用于本机命令行，不要粘贴到网页。',
    '僅在受信任的復原機器上操作。準備備份檔案與分開保管的復原金鑰檔案。金鑰只用於本機命令列，請勿貼至網頁。',
    '信頼できる復元先でバックアップと復元キーファイルを用意します。復元キーはローカルコマンド専用です。ウェブ画面に貼り付けないでください。',
    'Use a trusted recovery machine. Bring the archive and your separately stored recovery key file. Use the key only with the local command line. Never paste it into this page.',
  ],
  verify: ['校验文件和密钥', '校驗檔案和金鑰', 'ファイルとキーを検証', 'Verify the archive and key'],
  recover: ['恢复到新目录', '復原到新目錄', '新規ディレクトリへ復元', 'Restore to a new folder'],
  params: [
    '替换备份文件路径、密钥文件路径 KEY 和尚不存在的目标目录 NEW_DIR。校验成功后再恢复。',
    '替換備份檔案路徑、金鑰檔案路徑 KEY 和尚不存在的目標目錄 NEW_DIR。校驗成功後再復原。',
    'バックアップのパス、キーファイルのパス KEY、存在しない保存先 NEW_DIR に置き換え、検証後に復元してください。',
    'Substitute the archive path, the path to your key file for KEY, and a new, nonexistent directory for NEW_DIR. Restore only after successful verification.',
  ],
  restart: [
    '将 AGENTMUX_DATA_DIR 指向新目录，启动核心。用新令牌重新连接，核对记录，再按需开启编排器和自动备份。',
    '將 AGENTMUX_DATA_DIR 指向新目錄，啟動核心。用新權杖重新連線，核對記錄，再視需要開啟編排器和自動備份。',
    'AGENTMUX_DATA_DIR に復元先を指定してコアを起動します。新しいトークンで接続して記録を確認し、必要に応じてオーケストレーターと自動バックアップを再度有効にしてください。',
    'Set AGENTMUX_DATA_DIR to the new folder and start the core. Reconnect with its new token, check your records and re-enable orchestration and automatic backups as needed.',
  ],
  configOnly: ['仅迁移配置，不含聊天记录和知识库。', '僅移轉設定，不含聊天記錄和知識庫。', '設定のみを移行します。チャット記録とナレッジベースは含みません。', 'Moves configuration only. Chat history and knowledge files are excluded.'],
  insecure: ['请使用 HTTPS 或本机连接来配置备份。', '請使用 HTTPS 或本機連線設定備份。', 'HTTPS または端末内接続で設定してください。', 'Set up backups over HTTPS or a local connection.'],
  invalid: ['请检查备份文件、频率和份数。', '請檢查備份檔案、頻率和份數。', 'ファイル、頻度、保持件数を確認してください。', 'Check the archive, frequency and retention limit.'],
  busy: ['正在备份，请稍后重试。', '正在備份，請稍後重試。', '実行中です。しばらくしてから再試行してください。', 'A backup is running. Try again shortly.'],
  changed: ['备份配置已变化，请刷新后重试。', '備份設定已變更，請重新整理後重試。', '設定が変更されました。更新してやり直してください。', 'Backup settings changed. Refresh and try again.'],
  unavailable: ['无法读取备份状态，请确认核心已升级并保持在线。', '無法讀取備份狀態，請確認核心已升級並保持在線。', '状態を取得できません。コアのバージョンと接続を確認してください。', 'Backup service unavailable. Check the core version and connection.'],
  write_failed: ['备份失败，请检查备份盘、剩余空间和写入权限。', '備份失敗，請檢查備份磁碟、剩餘空間和寫入權限。', '保存先の空き容量と書き込み権限を確認してください。', 'Backup failed. Check the disk, free space and write permissions.'],
  missing: ['备份文件已变化或不可用，请刷新列表。', '備份檔案已變更或無法使用，請重新整理清單。', 'バックアップが見つかりません。一覧を更新してください。', 'The backup changed or is unavailable. Refresh the list.'],
  policy: ['备份配置不可用，请检查核心机的备份设置和目录。', '備份設定無法使用，請檢查核心機器的備份設定與目錄。', 'コアのバックアップ設定とディレクトリを確認してください。', 'Check backup settings and the directory on the core host.'],
  key_mismatch: ['密钥不匹配，请检查核心机使用的密钥。', '金鑰不符，請檢查核心機器使用的金鑰。', 'コアのキーが一致しません。確認してください。', 'Key mismatch. Check the key on the core host.'],
  tooLarge: ['文件较大，请用支持直接保存到磁盘的浏览器，或从核心备份目录复制。', '檔案較大，請使用可直接儲存至磁碟的瀏覽器，或從核心備份目錄複製。', 'サイズが大きいため、ディスク保存対応ブラウザまたはコアの保存先からコピーしてください。', 'Use a browser that can stream to disk, or copy this large file directly from the core backup folder.'],
  desktopSave: ['若应用未弹出下载，请从核心备份目录复制加密文件。', '若應用程式未開始下載，請從核心備份目錄複製加密檔案。', 'ダウンロードが始まらない場合はコアの保存先からファイルをコピーしてください。', 'If no download starts, copy the encrypted file from the core backup folder.'],
  remoteSave: ['请在系统浏览器连接同一服务器下载，或从核心备份目录复制。', '請在系統瀏覽器連至同一伺服器下載，或從核心備份目錄複製。', 'ブラウザで同じサーバーに接続するか、コアの保存先からコピーしてください。', 'Open this server in your browser to download, or copy from the core backup folder.'],
  downloadFailed: ['下载失败，请检查可用空间并重试。', '下載失敗，請檢查可用空間並重試。', '保存できません。空き容量を確認してください。', 'Download failed. Check available space and try again.'],
} as const

export function backupText(lang: Lang) {
  const index = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  return (key: keyof typeof labels, params: Params = {}) =>
    labels[key][index].replace(/\{(\w+)\}/g, (all, name: string) => name in params ? String(params[name]) : all)
}

export function backupError(reason: string, lang: Lang, download = false) {
  const code = reason.match(/backup:\s*(\w+)/)?.[1]
  const tx = backupText(lang)
  switch (code) {
    case 'missing': case 'write_failed': case 'invalid': case 'insecure':
    case 'changed': case 'busy': case 'tooLarge': case 'key_mismatch':
      return tx(code)
    case 'unavailable': return tx('write_failed')
    case 'unsafe': case 'policy': return tx('policy')
    case 'unconfigured': return tx('changed')
    default: return tx(download ? 'downloadFailed' : 'unavailable')
  }
}
