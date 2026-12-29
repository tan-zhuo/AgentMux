import { memo, useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { codeSpans } from '../../lib/chatCode'
import { CodeText } from './CodeText'

// Preserve all prose, Markdown fences and whitespace. The native textarea
// owns input, selection, IME, undo, accessibility and the clipboard.
function draftParts(text: string) {
  const rows: ReactNode[] = []
  let at = 0
  for (const span of codeSpans(text)) {
    if (span.kind !== 'block' || !span.code) continue
    const from = text.indexOf('\n', span.start) + 1
    rows.push(text.slice(at, from))
    rows.push(<CodeText key={span.start} draft code={span.code} language={span.language}/>)
    at = from + span.code.length
  }
  rows.push(text.slice(at))
  return rows
}

export const DraftCode = memo(function DraftCode({text, textarea}: {
  text: string; textarea: RefObject<HTMLTextAreaElement | null>
}) {
  const layer = useRef<HTMLPreElement>(null)
  const sync = useRef<() => void>(undefined)
  // The textarea is a later sibling. Its ref is assigned after this
  // component's layout effects when a saved draft mounts with the room.
  useEffect(() => {
    const input = textarea.current
    const mirror = layer.current
    if (!input || !mirror) return
    let composing = false
    const scroll = () => { mirror.scrollTop = input.scrollTop }
    const align = () => {
      // Fall back to native text if the WebView uses different line metrics.
      mirror.dataset.aligned = String(!composing && !!input.clientWidth &&
        Math.abs(mirror.scrollHeight - input.scrollHeight) <= 1)
      scroll()
    }
    const resize = () => {
      const styles = getComputedStyle(input)
      const style = mirror.style
      style.width = input.clientWidth + 'px'
      style.height = input.clientHeight + 'px'
      style.padding = styles.padding
      style.fontFamily = styles.fontFamily
      style.fontSize = styles.fontSize
      style.fontWeight = styles.fontWeight
      style.lineHeight = styles.lineHeight
      style.letterSpacing = styles.letterSpacing
      align()
    }
    const start = () => { composing = true; mirror.dataset.aligned = 'false' }
    const end = () => { composing = false; align() }
    const observer = new ResizeObserver(resize)
    observer.observe(input)
    input.addEventListener('scroll',scroll)
    input.addEventListener('compositionstart',start)
    input.addEventListener('compositionend',end)
    sync.current = align
    resize()
    return () => {
      sync.current = undefined
      observer.disconnect()
      input.removeEventListener('scroll',scroll)
      input.removeEventListener('compositionstart',start)
      input.removeEventListener('compositionend',end)
    }
  }, [textarea])
  useLayoutEffect(() => { sync.current?.() }, [text])
  return <pre ref={layer} aria-hidden="true" className="rw-draft-code" data-newline={text.endsWith('\n')}>{draftParts(text)}</pre>
})
