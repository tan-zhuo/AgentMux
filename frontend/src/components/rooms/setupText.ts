import {useI18n} from '../../store/useI18n'

const steps = {
  check:['核对账号与资源名称','核對帳號與資源名稱','アカウントと名前を確認','Check accounts and names'],
  repository:['私有仓库','私有儲存庫','非公開リポジトリ','Private repository'],
  staging:['创建 staging 分支','建立 staging 分支','staging ブランチ','Create staging branch'],
  scaffold:['测试首页','測試首頁','テストページ','Starter page'],
  hosting:['Vercel 项目','Vercel 專案','Vercel プロジェクト','Vercel project'],
  'test-db':['测试数据库','測試資料庫','テスト DB','Test database'],
  'production-db':['生产数据库','正式資料庫','本番 DB','Production database'],
  'test-env':['测试环境变量','測試環境變數','テスト環境変数','Test variables'],
  'production-env':['生产环境变量','正式環境變數','本番環境変数','Production variables'],
  domain:['绑定生产域名','綁定正式網域','本番ドメイン','Production domain'],
  dns:['添加 CNAME','新增 CNAME','CNAME を追加','Add CNAME'],
  preview:['提交测试预览','提交測試預覽','プレビュー申請','Request preview'],
} as const
const statuses = {
  armed:['等待群聊立项','等待群組立項','チャットで開始','Waiting for chat'],
  running:['初始化中','初始化中','設定中','Setting up'],
  paused:['已暂停','已暫停','一時停止中','Paused'],
  unknown:['需核对结果','需核對結果','結果を要確認','Check outcome'],
  ready:['初始化完成','初始化完成','設定完了','Setup complete'],
  expired:['授权已过期','授權已到期','期限切れ','Expired'],
} as const
const words = {
  accounts:['平台账号','平台帳號','サービスアカウント','Platform accounts'],
  thisProject:['本项目进度','本專案進度','このプロジェクト','Project progress'],
  once:['仅授权一个项目','僅授權一個專案','今回だけ承認','One project only'],
  scope:['所有已启用 AI 的工作群','所有已啟用 AI 的工作群組','AI が有効な全グループ','All groups with an AI assistant'],
  autoIntro:['一次授权，以后只需在群里说出目标。AI 会为项目命名，按需创建仓库、环境、数据库和子域名。','一次授權，以後只需在群組中說出目標。AI 會為專案命名，按需建立儲存庫、環境、資料庫和子網域。','一度承認すれば、チャットで目標を伝えるだけです。AI が名前を決め、必要なリポジトリ、環境、DB、サブドメインを作成します。','Authorize once, then describe your goal in chat. AI names the project and selects the repository, environments, databases and subdomain it needs.'],
  connectNote:['可以先授权平台，在本群立项前还需关联 AI。','可先授權平台，在此群組立項前還需關聯 AI。','先にサービスを承認できます。開始前にグループの AI も接続してください。','You can authorize services now. Connect an assistant before starting a project here.'],
  nameNote:['AI 自动命名私有仓库并创建 staging 分支。','AI 自動命名私有儲存庫並建立 staging 分支。','AI が非公開リポジトリを命名し、staging ブランチを作成します。','AI names each private repository and creates a staging branch.'],
  owner:['个人或组织名称','個人或組織名稱','ユーザー名または組織名','Username or organization'],
  namespace:['用户或群组路径','使用者或群組路徑','ユーザー名またはグループパス','User or group path'],
  invalidOwner:['请只填账号或组织路径，省略网址和仓库名。','請僅填帳號或組織路徑，省略網址和儲存庫名稱。','ユーザー名または組織パスのみ入力してください。URL・リポジトリ名は不要です。','Enter just the account or namespace. Omit the URL and repository name.'],
  root:['允许使用的域名后缀','允許使用的網域後綴','許可するドメインの接尾辞','Allowed domain suffix'],
  site:['项目名','專案名','プロジェクト名','project-name'],
  reuse:['留空沿用已保存的令牌','留空沿用已儲存的權杖','空欄で保存済みトークンを利用','Leave blank to keep the saved token'],
  grant:['授权自动立项','授權自動立項','自動作成を承認','Authorize automatic setup'],
  ongoing:['本服务的管理员共享权限。授权持续到撤销，所有启用 AI 的群均可多次创建资源，可能产生费用。','本服務的管理員共用權限。授權持續至撤銷，所有啟用 AI 的群組均可多次建立資源，可能產生費用。','管理権限はサービスで共有されます。取り消すまで AI が有効な全グループで繰り返し作成でき、料金が発生する場合があります。','Admins share access on this service. Until revoked, all groups with an assistant can create resources repeatedly and incur charges.'],
  newGroup:['从全员群或已有仓库的群发起时，系统会新建项目群。默认助手仅在授权范围内可用。','從全員群組或已有儲存庫的群組發起時，系統會建立專案群組。預設助理僅限授權範圍內使用。','全員グループやリポジトリ連携済みのグループから開始するとプロジェクトグループを新設します。既定のアシスタントは許可範囲内でのみ使えます。','Requests from Everyone or a group with a repository open a new project group. The default assistant is available only within its granted scope.'],
  accountNote:['AI 按需使用以下平台。授权长期有效，可随时撤销。正式上线仍需确认。','AI 按需使用以下平台。授權持續有效，可隨時撤銷。正式上線仍需確認。','AI は以下のサービスを必要に応じて使います。承認は取り消すまで有効です。本番公開は別途承認してください。','AI may use the following services as needed. Access lasts until revoked. Production requires separate approval.'],
  edit:['管理授权','管理授權','承認を管理','Manage access'],
  replace:['更新授权','更新授權','承認を更新','Update access'],
  replaceNote:['更新会替换全局授权。未完成的项目可能需要重新核对后继续。','更新將取代全域授權。未完成的專案可能需要重新核對後再繼續。','全体の承認を置き換えます。進行中のプロジェクトは再確認が必要な場合があります。','This replaces access for the whole service. Unfinished projects may need review before continuing.'],
  disconnect:['撤销平台授权','撤銷平台授權','サービス承認を取り消す','Revoke platform access'],
  revokeNote:['所有群停止自动立项，进行中的初始化将停在下一步之前。已发出的请求、已关联的仓库和部署凭据、远程资源都会保留，费用可能继续产生。请在各平台单独吊销令牌。','所有群組停止自動立項，進行中的初始化會在下一步前停止。已發出的請求、已關聯的儲存庫和部署憑證、遠端資源都會保留，可能繼續收費。請在各平台另行撤銷權杖。','全グループの自動作成を停止し、進行中の処理は次のステップに進みません。送信済みの要求、既存の連携と外部リソースは残り、料金が続く場合があります。各サービスでトークンを無効化してください。','Stops automatic setup across all groups before the next step. Sent requests, linked repositories, deployment credentials and cloud resources remain. Charges may continue. Invalidate tokens at each provider separately.'],
  restore:['重新授权原平台范围后，可返回此处继续','重新授權原平台範圍後，可返回此處繼續','元の範囲で再承認してから再開','Reconnect the original scope to resume'],

  intro:['先关联本群的 AI 账号，再选择要创建的资源。授权后，在群里说一句话就能开工。','先關聯本群組的 AI 帳號，再選擇要建立的資源。授權後，在群組中說一句話即可開始。','グループの AI アカウントを接続して、必要なリソースを選択します。承認後にチャットで開始できます。','Connect the group assistant first. Choose resources and authorize once, then start from chat.'],
  cancelSetup:['停止本项目初始化','停止本專案初始化','この設定を停止','Stop this setup'],
  clearAuto:['清除此项目的初始化记录。平台授权和已创建的资源仍会保留，费用可能继续产生。','清除此專案的初始化記錄。平台授權和已建立的資源仍會保留，可能繼續產生費用。','このプロジェクトの設定記録を消去します。サービスの承認と作成されたリソースは残り、費用が続く場合があります。','Clear this project’s setup record. Platform access and existing resources remain. Charges may continue.'],
  git:['代码平台','程式碼平台','Git サービス','Git service'],
  path:['新仓库路径','新儲存庫路徑','新規リポジトリのパス','New repository path'],
  slug:['名称用 2–48 位小写字母、数字或短横线。','名稱用 2–48 位小寫字母、數字或連字號。','名前は英小文字・数字・ハイフンで 2～48 文字。','Use 2–48 lowercase letters, digits or hyphens for the name.'],
  gitScope:['需创建私有仓库、写入文件与分支的权限。','需建立私有儲存庫、寫入檔案及分支的權限。','非公開リポジトリ・ファイル・ブランチの作成が必要です。','Allow private repository creation and file and branch writes.'],
  host:['环境与部署','環境與部署','環境とデプロイ','Environments'],
  hostNote:['新建项目，分开配置测试和生产。可选数据库、域名和测试预览。','建立專案，分別設定測試和正式環境。可選資料庫、網域和測試預覽。','テストと本番を分離します。DB、ドメイン、プレビューは任意です。','Separate test and production in a new project. Optionally add a database, domain and preview.'],
  hostScope:['需项目、环境变量及部署权限。部署前请为 Vercel 开通仓库访问。','需專案、環境變數及部署權限。部署前請授予 Vercel 儲存庫存取權。','プロジェクト・環境変数・デプロイ権限が必要です。デプロイ前に Vercel に Git アクセスを付与してください。','Allow projects, environment variables and deployments. Grant Vercel Git access before deploying.'],
  preview:['自动提交测试首页预览，链接可能公开','自動提交測試首頁預覽，連結可能公開','テストページのプレビュー申請（公開の可能性あり）','Request a starter preview automatically. It may be public.'],
  db:['PostgreSQL 数据库','PostgreSQL 資料庫','PostgreSQL データベース','PostgreSQL databases'],
  dbNote:['创建两个独立的空库，分别写入对应环境的 DATABASE_URL。','建立兩個獨立空資料庫，分別寫入對應環境的 DATABASE_URL。','空の DB を 2 つ作成し、各環境の DATABASE_URL に設定します。','Create two independent empty databases and set DATABASE_URL for each environment.'],
  org:['组织 ID','組織 ID','組織 ID','Organization ID'],
  region:['区域','區域','リージョン','Region'],
  dbScope:['需创建项目和读取连接信息的权限。','需建立專案和讀取連線資訊的權限。','プロジェクトの作成と接続情報の読み取りが必要です。','Allow project creation and access to connection details.'],
  dns:['生产域名','正式網域','本番ドメイン','Production domain'],
  dnsNote:['向 Vercel 添加空闲子域名，并在 Cloudflare 写入公开 CNAME。','向 Vercel 新增未使用的子網域，並在 Cloudflare 寫入公開 CNAME。','未使用のサブドメインを Vercel に追加し、公開 CNAME を作成します。','Add an unused subdomain to Vercel and create a public CNAME in Cloudflare.'],
  dnsScope:['仅授权目标区域的读取及 DNS 编辑权限。','僅授權目標區域讀取及 DNS 編輯權限。','対象ゾーンの読み取りと DNS 編集のみ許可してください。','Limit Zone Read and DNS Edit to the intended zone.'],
  safe:['令牌加密保存，不发送给模型。正式上线需另行确认。','權杖加密儲存，不傳給模型。正式上線需另行確認。','トークンは暗号化され、モデルに送信されません。本番公開は別途確認します。','Tokens are encrypted and kept out of model prompts. Production release requires separate confirmation.'],
  authorize:['核对并授权','核對並授權','確認して承認','Review access'],
  one:['授权一次立项','授權一次立項','1 回の作成を許可','Authorize one setup'],
  cost:['本群在 24 小时内发送明确立项指令即可创建以下资源，平台可能收费。仅在受信任的群和设备上授权。','本群組在 24 小時內發送明確立項指令即可建立以下資源，平台可能收費。僅在可信任的群組和裝置授權。','24 時間以内のグループでの開始指示で次のリソースを作成します。課金の可能性があります。信頼できるグループと端末に限ってください。','A project request in this group within 24 hours can create these resources and incur charges. Only authorize a trusted group and devices.'],
  when:['返回本群，直接说「我要做一个商城」或发送「/立项 项目目标」。发送前可选择仅讨论。','返回本群組，直接說「我要做一個商城」或使用「/project 專案目標」。傳送前可選擇僅討論。','チャットに戻り「/project 目標」を送信します。送信前に会話のみに変更できます。','Return to chat and say “I want to build a shop” or “/project my goal”. You can switch to discussion only before sending.'],
  expires:['发起截止','發起截止','開始期限','Start by'],
  stop:['暂停','暫停','一時停止','Pause'],
  resume:['继续初始化','繼續初始化','再開','Resume setup'],
  check:['核对后继续','核對後繼續','照合して再開','Verify and resume'],
  revoke:['解除授权','解除授權','承認を解除','Revoke setup'],
  clear:['清除记录','清除紀錄','記録を削除','Clear record'],
  remove:['清除本群立项记录和剩余初始化令牌。已关联的仓库、部署凭据和远程资源都会保留，费用可能继续产生。','清除本群組立項紀錄及剩餘初始化權杖。已關聯的儲存庫、部署憑證和遠端資源都會保留，可能持續計費。','グループの設定記録と未使用のトークンを削除します。連携したリポジトリ、デプロイ認証情報、外部リソースは残り、料金が継続する場合があります。','Remove this setup record and remaining setup tokens. Linked repositories, deployment credentials and external resources remain. Billing may continue.'],
  ready:['资源已配置。请在对应环境核对部署结果。生产发布仍需手动确认。','資源已設定。請在對應環境核對部署結果。正式發佈仍需手動確認。','リソース設定済みです。デプロイ結果は各環境で確認できます。本番公開は別途承認してください。','Resources configured. Check deployment results in each environment. Production still needs approval.'],
  noUndo:['暂停不会撤销已发出的请求。','暫停不會撤銷已發出的請求。','一時停止しても送信済みのリクエストは取り消されません。','Pausing does not undo requests already sent.'],
} as const

const indexes = {zh:0,'zh-Hant':1,ja:2,en:3} as const
export function setupStatus(status:string) {
  return statuses[status as keyof typeof statuses]?.[indexes[useI18n.getState().lang]] || status
}
export function setupStep(step:string) {
  return steps[step as keyof typeof steps]?.[indexes[useI18n.getState().lang]] || step
}
export function useSetupText() {
  const index = indexes[useI18n(s=>s.lang)]
  return (key:keyof typeof words)=>words[key][index]
}
