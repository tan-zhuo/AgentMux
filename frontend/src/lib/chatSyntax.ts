import { common, createLowlight } from 'lowlight'

// Loaded only in the local worker. A language hint can select a built-in
// grammar, never a module, URL, stylesheet, or attribute.
const syntax = createLowlight(common)
syntax.registerAlias({xml:['vue','svelte'], typescript:['mts','cts','d.ts'], javascript:['cjs'], json:['jsonl','jsonc']})
const candidates = ['javascript','typescript','python','bash','sql','json','xml','go','java','css','rust','yaml','diff']
type Tree = ReturnType<typeof syntax.highlight>
type Tone = 'keyword' | 'string' | 'literal' | 'type' | 'property' | 'function' | 'comment' | 'added' | 'removed'
export type SyntaxRange = [start: number, end: number, tone: Tone]

function tone(classes: string[]): Tone | undefined {
  switch (classes[0]) {
    case 'hljs-keyword': case 'hljs-selector-tag': case 'hljs-name': case 'hljs-doctag':
    case 'hljs-meta': case 'hljs-tag': case 'hljs-important': return 'keyword'
    case 'hljs-regexp': case 'hljs-string': case 'hljs-template-string': case 'hljs-link': return 'string'
    case 'hljs-number': case 'hljs-literal': case 'hljs-symbol': case 'hljs-bullet': return 'literal'
    case 'hljs-type': case 'hljs-built_in': case 'hljs-class': case 'hljs-selector-class': return 'type'
    case 'hljs-attr': case 'hljs-attribute': case 'hljs-property': case 'hljs-variable':
    case 'hljs-selector-id': case 'hljs-template-variable': return 'property'
    case 'hljs-title': return classes.includes('class_') ? 'type' : 'function'
    case 'hljs-section': return 'function'
    case 'hljs-comment': case 'hljs-quote': return 'comment'
    case 'hljs-addition': return 'added'
    case 'hljs-deletion': return 'removed'
  }
}

function grammar(code: string, hint: string) {
  const name = hint.toLowerCase()
  if (name === 'shell' && !/^\s*[$#>] /m.test(code)) return 'bash'
  if (syntax.registered(name)) return name
  // Sample just the start when guessing. Short expressions may have no
  // relevance score, but can still contain string and number literals.
  return syntax.highlightAuto(code.slice(0, 1500), { subset: candidates }).data?.language ?? 'javascript'
}

// Return offsets into the original UTF-16 source, never highlighted HTML.
// Reject overly complex output or mismatched text rather than changing even
// a single whitespace character in an editor, a copy, or a search result.
export function syntaxRanges(code: string, hint = ''): SyntaxRange[] {
  if (!code || code.length > 32768) return []
  const ranges: SyntaxRange[] = []
  let offset = 0
  function visit(nodes: Tree['children'], parent?: Tone, depth = 0): boolean {
    if (depth > 32) return false
    for (const node of nodes) {
      if (node.type === 'text') {
        if (!code.startsWith(node.value, offset)) return false
        const start = offset
        offset += node.value.length
        if (!parent || start === offset) continue
        const prev = ranges.at(-1)
        if (prev && prev[1] === start && prev[2] === parent) prev[1] = offset
        else ranges.push([start, offset, parent])
        if (ranges.length > 2048) return false
      } else if (node.type === 'element' && node.tagName === 'span') {
        const names = node.properties.className
        const next = Array.isArray(names) ? tone(names.map(String)) : undefined
        if (!visit(node.children, next ?? parent, depth + 1)) return false
      } else return false
    }
    return true
  }
  try {
    const tree = syntax.highlight(grammar(code, hint), code)
    if (visit(tree.children) && offset === code.length) return ranges
  } catch { /* Malformed or deeply nested input remains readable as-is. */ }
  return []
}
