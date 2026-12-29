// Offsets (including the delimiters) use the same UTF-16 units as a textarea.
// The editor, mention resolver and renderer must agree on what is code.
export type ChatCode = {
  kind: 'inline' | 'block'
  start: number
  end: number
  code: string
  language: string
  closed: boolean
}

export function codeSpans(text: string): ChatCode[] {
  const spans: ChatCode[] = []
  if (!text.includes('`')) return spans
  let block: {start: number; content: number; width: number; language: string} | undefined
  for (let at = 0; at < text.length;) {
    const lf = text.indexOf('\n', at)
    const next = lf < 0 ? text.length : lf + 1
    const end = lf < 0 ? text.length : text[lf - 1] === '\r' ? lf - 1 : lf
    const line = text.slice(at, end)
    if (block) {
      const close = /^[ \t]*(\x60{3,})[ \t]*$/.exec(line)
      if (close && close[1].length >= block.width) {
        // Only the delimiter's newline is structural. Keep all indentation,
        // CRLFs, blank lines and trailing spaces inside the snippet.
        const code = text.slice(block.content, at).replace(/\r?\n$/, '')
        spans.push({kind:'block', start:block.start, end, code, language:block.language, closed:true})
        block = undefined
      }
    } else {
      let inline: {start: number; width: number} | undefined
      for (const tick of line.matchAll(/\x60+/g)) {
        const start = at + tick.index
        const width = tick[0].length
        if (inline) {
          if (width !== inline.width) continue
          const code = text.slice(inline.start + width, start)
          spans.push({kind:'inline', start:inline.start, end:start+width, code, language:'', closed:true})
          inline = undefined
        } else if (width >= 3 && !line.includes('`', tick.index + width)) {
          // A pasted fence may follow "@recipient " on the opening line.
          const info = line.slice(tick.index + width).trim().split(/\s+/, 1)[0]
          const language = /^[\w.+#-]{1,48}$/.test(info) ? info : ''
          block = {start, content:next, width, language}
        } else inline = {start, width}
      }
      // During typing, an unmatched opener protects the rest of its line
      // from @ routing. Leave its literal text visible until it is closed.
      if (inline) spans.push({kind:'inline', start:inline.start, end,
        code:text.slice(inline.start + inline.width, end), language:'', closed:false})
    }
    at = next
  }
  if (block) spans.push({kind:'block', start:block.start, end:text.length,
    code:text.slice(block.content), language:block.language, closed:false})
  return spans
}

export function codeAt(text: string, position: number): ChatCode['kind'] | undefined {
  return codeSpans(text).find(s => position > s.start && (position < s.end || !s.closed && position === s.end))?.kind
}

export function wrapCodeBlock(text: string, start: number, end: number, language = '') {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length || text.length > 4000) return
  const selection = text.slice(start, end)
  let width = 3
  for (const tick of selection.matchAll(/\x60+/g)) width = Math.max(width, tick[0].length + 1)
  const fence = '`'.repeat(width)
  const before = text.slice(0, start)
  const after = text.slice(end)
  const label = /^[a-zA-Z0-9+#.-]{1,20}$/.test(language) ? language : ''
  const prefix = before + (before && !before.endsWith('\n') ? '\n' : '') + fence + label + '\n'
  const suffix = '\n' + fence + (after && !/^\r?\n/.test(after) ? '\n' : '') + after
  const next = prefix + selection + suffix
  if (next.length > 4000) return
  return {text:next, start:prefix.length, end:prefix.length + selection.length}
}
