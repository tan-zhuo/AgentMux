import { errText } from '../../lib/api'
import type { Lang, Params } from '../../lib/i18n'

const labels = {
  page: ['第 {n} 页', '第 {n} 頁', '{n} ページ', 'Page {n}'],
  text: ['正文', '內文', '本文', 'Text'],
  slide: ['幻灯片 {n}', '投影片 {n}', 'スライド {n}', 'Slide {n}'],
  sheet: ['工作表 {n}', '工作表 {n}', 'シート {n}', 'Sheet {n}'],
  lines: ['第 {n} 行', '第 {n} 行', '{n} 行', 'Lines {n}'],
  rows: ['第 {n} 行', '第 {n} 列', '{n} 行', 'Rows {n}'],
  files: ['资料文件', '資料檔案', '資料ファイル', 'Reference files'],
  notes: ['文字文档', '文字文件', 'テキスト文書', 'Text notes'],
  noNotes: ['暂无文字文档', '暫無文字文件', 'テキスト文書はありません', 'No text notes yet'],
  newFiles: ['批量上传', '批次上傳', '一括追加', 'Upload files'],
  drop: [
    '拖放文件到这里，自动解析并建立关键词索引',
    '拖放檔案到這裡，自動解析並建立關鍵字索引',
    'ファイルをドロップして自動解析とキーワード登録',
    'Drop files to extract text and index keywords',
  ],
  limits: [
    '每批最多 20 个，每个 12 MiB。上传后默认停用。',
    '每批最多 20 個，每個 12 MiB。上傳後預設停用。',
    '一度に 20 件、各 12 MiB まで。追加後は無効です。',
    'Up to 20 files, 12 MiB each. Disabled on upload.',
  ],
  formats: ['支持格式', '支援格式', '対応形式', 'File types'],
  formatHelp: [
    '每个文件最多 50 万字、1000 段。图片识别需服务端安装 Tesseract。纯扫描 PDF 还需 pdftoppm，最多 4 MiB、6 页。图文混排 PDF 仅提取文字层。',
    '每個檔案最多 50 萬字、1000 段。圖片辨識需在伺服器安裝 Tesseract。純掃描 PDF 另需 pdftoppm，最多 4 MiB、6 頁。圖文混合 PDF 只擷取文字層。',
    '各 50 万文字、1000 節まで。画像認識にはサーバー側の Tesseract が必要です。全ページがスキャン画像の PDF は pdftoppm も必要で、4 MiB・6 ページまで。画像と文字が混在する PDF は文字層のみ抽出します。',
    'Up to 500,000 characters and 1,000 passages per file. Images need Tesseract on the server. Fully scanned PDFs also need pdftoppm and are limited to 4 MiB and 6 pages. Mixed PDFs use the text layer only.',
  ],
  semantic: ['同时建立语义索引', '同時建立語意索引', '意味検索用の索引も作成', 'Also index for semantic search'],
  external: [
    '建语义索引时，文件正文会发送到设置中的 Ollama。搜索时也会发送检索词。',
    '建立語意索引時，檔案內文會傳送至設定中的 Ollama。搜尋時也會傳送搜尋詞。',
    '意味検索の索引作成時は、設定した Ollama に本文を送ります。検索時には検索語も送ります。',
    'Indexing sends file text to the configured Ollama server. Searches also send the query.',
  ],
  llm: ['Ollama 设置', 'Ollama 設定', 'Ollama 設定', 'Ollama settings'],
  reading: ['读取中', '讀取中', '読み込み中', 'Reading'],
  queued: ['等待上传', '等待上傳', '待機中', 'Queued'],
  indexing: ['上传并建立索引中', '上傳並建立索引中', 'アップロード・索引作成中', 'Uploading and indexing'],
  done: ['已导入', '已匯入', '追加済み', 'Imported'],
  failed: ['失败', '失敗', '失敗', 'Failed'],
  batch: ['已处理 {n}/{total} 个', '已處理 {n}/{total} 個', '{n}/{total} 件処理', 'Processed {n} of {total}'],
  progress: ['导入进度', '匯入進度', 'インポートの進捗', 'Import progress'],
  closeBatch: ['清除上传记录', '清除上傳記錄', '履歴を閉じる', 'Dismiss import history'],
  countError: [
    '本批未上传。每次最多选择 20 个文件，请分批选择。',
    '本批未上傳。每次最多選擇 20 個檔案，請分批選擇。',
    '未送信です。一度に選択できるファイルは 20 件までです。',
    'Nothing uploaded. Please select up to 20 files at a time.',
  ],
  indexed: ['关键词', '關鍵字', 'キーワード', 'Keywords'],
  hybrid: ['关键词 + 语义', '關鍵字 + 語意', 'キーワード＋意味', 'Keywords + semantic'],
  unavailableVector: [
    '已保存并建立关键词索引，语义索引未建立。检查 Ollama 后可重建。',
    '已儲存並建立關鍵字索引，語意索引未建立。檢查 Ollama 後可重建。',
    '保存とキーワード登録は完了。意味検索は Ollama を確認して索引を再作成してください。',
    'Saved with keyword search. Check Ollama and rebuild the semantic index.',
  ],
  preview: ['查看原文片段', '檢視原文片段', '本文を表示', 'Preview passages'],
  more: ['加载更多片段', '載入更多片段', '続きを読み込む', 'Load more passages'],
  count: ['{n} 段', '{n} 段', '{n} 節', '{n} passages'],
  chars: ['{n} 字', '{n} 字', '{n} 文字', '{n} characters'],
  select: ['选择文件', '選擇檔案', 'ファイルを選択', 'Select file'],
  selectAll: ['全选', '全選', 'すべて選択', 'Select all'],
  enable: ['启用', '啟用', '有効化', 'Enable'],
  disable: ['停用', '停用', '無効化', 'Disable'],
  enableSelected: ['启用所选 ({n})', '啟用所選 ({n})', '{n} 件を有効化', 'Enable selected ({n})'],
  disableSelected: ['停用所选 ({n})', '停用所選 ({n})', '{n} 件を無効化', 'Disable selected ({n})'],
  enableConfirm: ['允许员工检索所选文件', '允許員工檢索所選檔案', '担当者に検索を許可', 'Allow employees to retrieve selected files'],
  deleteConfirm: ['删除文件及索引', '刪除檔案及索引', 'ファイルと索引を削除', 'Delete file and index'],
  deleteHint: ['已发送的内容无法撤回。', '已傳送的內容無法撤回。', '送信済みの内容は取り消せません。', 'This cannot recall material already sent.'],
  reindex: ['重建语义索引', '重建語意索引', '意味検索の索引を再作成', 'Rebuild semantic index'],
  company: ['全体员工可检索已启用的公司文件。', '全體員工可檢索已啟用的公司檔案。', '全員が有効な会社資料を検索できます。', 'All employees can retrieve enabled company files.'],
  project: ['仅本项目的员工可检索已启用的项目文件。', '僅本專案的員工可檢索已啟用的專案檔案。', 'このプロジェクトの担当者だけが有効な資料を検索できます。', 'Only employees in this project can retrieve its enabled files.'],
  department: ['仅直属该部门的员工可检索，不包含下级部门。', '僅直屬此部門的員工可檢索，不含下級部門。', 'この部門の直属メンバーだけが検索できます。下位部門は含みません。', 'Only direct department members can retrieve these files. Subdepartments are excluded.'],
  admin: [
    '同一服务端的用户可管理资料。启用后，相关片段可能发送给获授权员工的 CLI 并在回复中转述。请勿上传密钥。',
    '同一伺服器的使用者可管理資料。啟用後，相關片段可能傳給獲授權員工的 CLI 並在回覆中轉述。請勿上傳金鑰。',
    '同一サーバーの利用者は資料を管理できます。有効な資料の抜粋は担当者の CLI に渡り、回答に反映されることがあります。秘密情報を含めないでください。',
    'Users of this server can manage the library. Authorized employees may receive excerpts through their CLI and repeat them in replies. Keep secrets out.',
  ],
  query: ['搜索文字文档和文件正文', '搜尋文字文件和檔案內容', '文書とファイルの本文を検索', 'Search notes and file contents'],
  searchSubmit: ['搜索文件正文', '搜尋檔案內容', 'ファイル本文を検索', 'Search file contents'],
  queryHint: [
    '检索含已停用文件。若已配置语义索引，检索词会发送到 Ollama。',
    '檢索包含停用的檔案。若已設定語意索引，搜尋詞會傳送至 Ollama。',
    '無効なファイルも検索します。意味索引がある場合は検索語を Ollama に送ります。',
    'Includes disabled files. When a semantic index is available, the query goes to Ollama.',
  ],
  searchResults: ['匹配片段', '符合的片段', '一致する箇所', 'Matching passages'],
  noHit: ['未检索到匹配的文件片段', '未檢索到符合的檔案片段', '一致する抜粋はありません', 'No matching passages'],
  employee: ['员工试搜', '員工試搜', '担当者で検索', 'Test employee access'],
  employeeTitle: ['按员工权限检索', '依員工權限檢索', '担当者の権限で検索', 'Search as an employee'],
  back: ['返回管理', '返回管理', '管理に戻る', 'Back to library'],
  employeeSelect: ['选择群成员', '選擇群組成員', 'メンバーを選択', 'Choose a room member'],
  employeeQuery: ['输入员工要查的问题', '輸入員工要查的問題', '調べたい内容を入力', 'Enter the employee’s question'],
  employeeHint: [
    '按员工职责检索已启用的公司、直属部门及当前项目文件。不会启动员工。已有语义索引时，查询会发送到 Ollama。',
    '依員工職責檢索已啟用的公司、直屬部門及目前專案檔案。不會啟動員工。已有語意索引時，查詢會傳送至 Ollama。',
    '職務に応じて、会社・所属部門・現在のプロジェクトの有効な資料を検索します。担当者を実行しません。意味索引がある場合は検索語を Ollama に送ります。',
    'Search enabled company, direct department and current project files using this employee’s duties. No employee is started. With a semantic index, queries go to Ollama.',
  ],
  role: ['岗位职责', '崗位職責', '職務', 'Responsibilities'],
  fallback: ['此次使用关键词检索', '本次使用關鍵字檢索', '今回はキーワードで検索', 'Keyword results for this search'],
}

const errors = {
  duplicate: ['当前范围已存在相同文件。', '目前範圍已有相同檔案。', 'この範囲には同じファイルがあります。', 'This file already exists in this library.'],
  too_large: ['超出文件、解压或文本索引上限，请拆分文件。', '超出檔案、解壓或文字索引上限，請拆分檔案。', '容量、展開、文字数の上限を超えました。分割してください。', 'The file, extracted data or text exceeds the limit. Split the file.'],
  unsupported: ['不支持此格式，请先转换。', '不支援此格式，請先轉換。', '未対応の形式です。変換してください。', 'Unsupported format. Convert this file before uploading.'],
  invalid: ['无法解析，请检查格式和内容。', '無法解析，請檢查格式和內容。', '解析できません。形式と内容を確認してください。', 'Cannot parse this file. Check its format and contents.'],
  no_text: ['没有可提取的文字。请检查内容。', '沒有可擷取的文字。請檢查內容。', '抽出できる文字がありません。内容を確認してください。', 'No readable text. Check the file contents.'],
  encrypted: ['请先解除文档加密再上传。', '請先解除文件加密再上傳。', '暗号化を解除してから追加してください。', 'Remove file encryption before uploading.'],
  ocr_unavailable: [
    '请在服务端安装 Tesseract 及语言包。纯扫描 PDF 还需 pdftoppm，限 4 MiB、6 页。',
    '請在伺服器安裝 Tesseract 與語言套件。純掃描 PDF 另需 pdftoppm，限 4 MiB、6 頁。',
    'サーバーに Tesseract と言語パックを入れてください。スキャン PDF は pdftoppm も必要で、4 MiB・6 ページまでです。',
    'Install Tesseract and language data on the server. Scanned PDFs need pdftoppm too. Maximum 4 MiB and 6 pages.',
  ],
  ocr_failed: ['图片识别失败，请改用清晰的图片。', '圖片辨識失敗，請改用清晰的圖片。', '認識に失敗しました。鮮明な画像を使用してください。', 'Image recognition failed. Use a clearer image.'],
  changed: ['资料已变更，请刷新后重试。', '資料已變更，請重新整理再試。', '資料が更新されました。更新して再試行してください。', 'The document changed. Refresh and retry.'],
  invalid_scope: ['资料范围不可用，请重新选择。', '資料範圍不可用，請重新選擇。', '参照範囲を選び直してください。', 'This library is no longer available. Select it again.'],
  unsafe: ['检测到可疑指令或敏感内容，请检查原文件。', '偵測到可疑指令或敏感內容，請檢查原檔案。', '指示や機密情報の可能性があります。元ファイルを確認してください。', 'Potential instructions or sensitive content detected. Check the source file.'],
  limit: ['已达到此范围的资料上限，请清理后重试。', '已達此範圍的資料上限，請清理後重試。', 'この範囲の上限に達しました。整理して再試行してください。', 'This library reached its limit. Remove unneeded files and retry.'],
  timeout: ['操作超时，请检查连接后重试。', '操作逾時，請檢查連線後重試。', 'タイムアウトしました。接続を確認してください。', 'Timed out. Check the connection and retry.'],
  embedding: ['语义索引不可用，请检查 Ollama。', '語意索引無法使用，請檢查 Ollama。', '意味索引を使用できません。Ollama を確認してください。', 'Semantic index unavailable. Check Ollama.'],
  unavailable: ['服务暂时不可用，请稍后重试。', '服務暫時無法使用，請稍後重試。', 'サービスに接続できません。再試行してください。', 'Service temporarily unavailable. Try again later.'],
  read_failed: ['读取文件失败，请重新选择。', '讀取檔案失敗，請重新選擇。', '読み込みに失敗しました。選び直してください。', 'File could not be read. Select it again.'],
}

export function libraryText(lang: Lang) {
  const i = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  return (key: keyof typeof labels, params: Params = {}) =>
    labels[key][i].replace(/\{(\w+)\}/g, (slot, name: string) => name in params ? String(params[name]) : slot)
}

export function libraryError(err: unknown, lang: Lang) {
  const text = errText(err) || ''
  const code = text.match(/knowledge:\s*(\w+)/)?.[1]
  const i = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }[lang]
  return code && Object.hasOwn(errors, code) ? errors[code as keyof typeof errors][i] : text || errors.unavailable[i]
}

// Translate structural labels only. Preserve the original worksheet name.
export function sourceLocation(raw: string, lang: Lang) {
  const tx = libraryText(lang)
  if (raw === 'text') return tx('text')
  if (!raw) return ''
  return raw.replace(/^(page|slide|sheet) (\d+)\b/, (_, kind: 'page' | 'slide' | 'sheet', n: string) => tx(kind, { n }))
    .replace(/(^| · )(lines|rows) (\d+–\d+)$/, (_, sep: string, kind: 'lines' | 'rows', n: string) => sep + tx(kind, { n }))
}
