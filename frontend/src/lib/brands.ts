// Only these provider IDs and display names resolve to a bundled image.
// In particular, a custom MCP endpoint or command line is never an image URL.
const marks = {
  github: [], gitlab: [], vercel: [], railway: [], render: [], neon: [], cloudflare: [],
  figma: [], framer: [], penpot: [], v0: [], huggingface: ['hugging face'], replicate: [],
  context7: [], microsoft: ['learn', 'microsoft learn'], devin: ['deepwiki'], mcp: [],
  openai: ['chatgpt'], anthropic: ['anthropic claude'], claude: [], 'claude-code': ['claude code'],
  codex: ['codex cli', 'chatgpt · codex'], gemini: ['google gemini', 'gemini-cli', 'gemini cli'],
  deepseek: [], ollama: [], opencode: [], grok: ['grok cli'], aider: [],
  cursor: ['cursor-agent', 'cursor cli'], tmux: [], node: ['node.js', 'nodejs'],
  npm: [], docker: [], uv: [], pipx: [], python: ['python3'],
} as const

export type Brand = keyof typeof marks

const names = new Map<string, Brand>()
for (const id of Object.keys(marks) as Brand[]) {
  names.set(id, id)
  for (const alias of marks[id]) names.set(alias, id)
}

export function brandId(value?: string | null): Brand | undefined {
  return value ? names.get(value.trim().toLowerCase()) : undefined
}

// Keep full-colour artwork intact in dark mode. These marks have neutral ink.
export const monochrome = new Set<Brand>([
  'github', 'vercel', 'railway', 'render', 'mcp', 'openai', 'anthropic', 'ollama',
  'opencode', 'cursor', 'replicate', 'v0', 'framer', 'penpot', 'grok', 'context7', 'pipx',
])
