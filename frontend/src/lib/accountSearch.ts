import { create } from 'zustand'

export const accountCategories = ['chat','git','extras','design','generation','docs'] as const
export type AccountCategory = typeof accountCategories[number]

// The search index contains only static service metadata. Keep account names,
// credentials, private endpoint URLs and search terms out of persisted state.
const catalog = [
  ['codex','ChatGPT · Codex','chat','OpenAI API ChatGPT AI 对话 對話 助手 アシスタント'],
  ['claude','Claude Code','chat','Anthropic API AI 对话 對話 助手 アシスタント'],
  ['gemini','Gemini','chat','Google AI API 对话 對話 助手 アシスタント'],
  ['deepseek','DeepSeek','chat','深度求索 AI API 对话 對話 助手 アシスタント'],
  ['github','GitHub','git','git repo repository code 代码 仓库 倉庫 儲存庫 リポジトリ'],
  ['gitlab','GitLab','git','git repo repository code 代码 仓库 倉庫 儲存庫 リポジトリ'],
  ['railway','Railway','extras','deploy hosting 部署 上线 上線 デプロイ'],
  ['vercel','Vercel','extras','deploy hosting 部署 上线 上線 デプロイ'],
  ['neon','Neon','extras','database PostgreSQL 数据库 資料庫 データベース'],
  ['cloudflare','Cloudflare','extras','DNS domain 域名 網域 ドメイン'],
  ['figma','Figma','design','REST design prototype UI pages 设计 原型 设计稿 設計 圖層 デザイン 画面'],
  ['v0','v0','design','Vercel REST AI generation prototype UI 原型 设计 生成 設計 デザイン'],
  ['penpot','Penpot','design','MCP design prototype UI 设计 原型 設計 デザイン'],
  ['framer','Framer','design','MCP design prototype web 设计 原型 設計 デザイン'],
  ['replicate','Replicate','generation','REST AI models inference image generation 模型 推理 生成 图片 圖片 画像'],
  ['huggingface','Hugging Face','generation','REST HF AI models datasets Hub 模型 数据集 資料集 モデル'],
  ['github-mcp','GitHub MCP','docs','GitHub issue pull request code 代码 程式碼 コード'],
  ['context7','Context7','docs','MCP library docs 文档 文件 ライブラリ'],
  ['deepwiki','DeepWiki','docs','MCP Devin repository docs 仓库 倉庫 文档 代码 程式碼 リポジトリ'],
  ['learn','Microsoft Learn','docs','MCP Microsoft docs 文档 文件 ドキュメント'],
  ['mcp','MCP','docs','model context protocol custom plugin HTTPS 自定义 自訂 插件 外掛 カスタム'],
] as const satisfies readonly [string,string,AccountCategory,string][]
export type AccessPlatform = typeof catalog[number][0]
export const accountPlatforms = catalog.map(([id, name, category, keywords]) => ({id, name, category, keywords}))

export function platformMatches(query: string, ...values: string[]) {
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s_.·-]/g,'')
  const text = values.map(normalize).join(' ')
  return query.trim().split(/\s+/).every(word => text.includes(normalize(word)))
}

type Request = { query: string; platform?: string }
export const useAccountRequest = create<{pending?: Request}>(() => ({}))
export function focusAccountAccess(query: string, platform?: string) {
  useAccountRequest.setState({pending:{query,platform}})
}
