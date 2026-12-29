import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { brandId, monochrome } from '../src/lib/brands.ts'
import { cliName } from '../src/lib/overview.ts'

const directory = new URL('../src/assets/brands/', import.meta.url)
const assets = new Set(readdirSync(directory).map(file => file.replace(/\.svg$/, '')))

test('platform presets, hosting and executable labels map to shipped marks', () => {
  const expected = 'github gitlab vercel railway render neon cloudflare context7 deepwiki learn mcp openai anthropic claude codex gemini deepseek ollama claude-code gemini-cli grok opencode cursor-agent aider node docker uv pipx tmux python npm'
  for (const name of expected.split(' ')) assert(assets.has(brandId(name)), name)
  assert.equal(brandId(' GitHub '), 'github')
  assert.equal(brandId('Google Gemini'), 'gemini')
  assert.equal(brandId('Microsoft Learn'), 'microsoft')
  assert.equal(brandId('DeepWiki'), 'devin')
  assert.equal(brandId(cliName('/opt/bin/claude --help')), 'claude-code')
  assert.equal(brandId(cliName('cursor-agent --help')), 'cursor')
  for (const id of monochrome) assert(assets.has(id), id)
})

test('free-form endpoints and command text cannot select a brand or load a URL', () => {
  for (const name of [null, undefined, '', '__proto__', 'constructor', 'toString', '../github',
    'https://example.org/icon.svg', 'github.example.org', 'claude --help', 'custom MCP']) {
    assert.equal(brandId(name), undefined)
  }
})

test('every local SVG is registered and self-contained', () => {
  for (const id of assets) {
    assert.equal(brandId(id), id)
    const svg = readFileSync(new URL(id + '.svg', directory), 'utf8')
    assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ \d+"/)
    assert.doesNotMatch(svg, /<(?:script|foreignObject|image|style|use|animate|set)\b|\b(?:on\w+|href)\s*=|url\((?!#)/i, id)
  }
})
