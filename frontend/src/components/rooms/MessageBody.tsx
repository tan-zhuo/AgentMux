import { Check, ChevronDown, CodeXml, Copy, TriangleAlert } from 'lucide-react'
import { memo, useEffect, useState, type ReactNode } from 'react'
import { CodeText } from './CodeText'
import { codeSpans, type ChatCode } from '../../lib/chatCode'
import { copyText } from '../../lib/clipboard'
import { emojiOnly } from '../../lib/expressions'
import { useI18n, useT } from '../../store/useI18n'
import './chatCode.css'

const labels = {
  zh: {code:'代码', copy:'复制代码', done:'已复制', failed:'复制失败'},
  'zh-Hant': {code:'程式碼', copy:'複製程式碼', done:'已複製', failed:'複製失敗'},
  en: {code:'Code', copy:'Copy code', done:'Copied', failed:'Copy failed'},
  ja: {code:'コード', copy:'コードをコピー', done:'コピー済み', failed:'コピー失敗'},
}

function CodeBlock({ code, language }: ChatCode) {
  const label = labels[useI18n(s => s.lang)]
  const [status, set] = useState<'done' | 'failed'>()
  useEffect(() => {
    if (!status) return
    const timer = window.setTimeout(() => set(undefined), 1800)
    return () => window.clearTimeout(timer)
  }, [status])
  return <section className="rw-code-block" data-language={language}>
    <header>
      <CodeXml size={15} aria-hidden="true"/>
      <span title={language}>{language || label.code}</span>
      <button type="button" className="rw-code-copy" title={label.copy} aria-label={label.copy}
        data-status={status} disabled={!code} onClick={async () => set(await copyText(code) ? 'done' : 'failed')}>
        {status === 'done' ? <Check size={14}/> : status === 'failed' ? <TriangleAlert size={14}/> : <Copy size={14}/>}
        <span aria-live="polite">{label[status ?? 'copy']}</span>
      </button>
    </header>
    <pre tabIndex={0} aria-label={language || label.code}><code><CodeText code={code} language={language}/></code></pre>
  </section>
}

// Only apply the existing emphasis formats to prose. All code and language
// labels remain text nodes, with no HTML, external media or executable URLs.
function prose(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*)/g).map((part, i) => {
    if (i % 2 === 0) return part
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
    if (part.startsWith('~~')) return <s key={i}>{part.slice(2, -2)}</s>
    return <em key={i}>{part.slice(1, -1)}</em>
  })
}

function Paragraph({ text, children }: { text: string; children: ReactNode }) {
  const t = useT()
  const [expanded, expand] = useState(false)
  const long = text.length > 640 || text.split('\n').length > 9
  return <>
    <p className={!expanded && long ? 'line-clamp-6' : ''} data-emoji-only={emojiOnly(text)}>{children}</p>
    {long && <button className="rw-link" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      {t(expanded ? 'desk.collapse' : 'desk.expand')}<ChevronDown size={14}/></button>}
  </>
}

// Keep <pre> outside <p>. Long paragraphs can be collapsed independently
// without clipping the code copy action or hiding later paragraphs.
export const MessageBody = memo(function MessageBody({ text }: { text: string }) {
  const rows: ReactNode[] = []
  let inline: ReactNode[] = []
  let at = 0, start = 0
  function paragraph(end: number) {
    if (end > at) inline.push(prose(text.slice(at, end)))
    if (inline.length) rows.push(<Paragraph key={'p'+start} text={text.slice(start,end)}>{inline}</Paragraph>)
    inline = []
  }
  for (const span of codeSpans(text)) {
    if (span.kind === 'block' && (span.closed || span.code)) {
      const before = text.slice(at, span.start).replace(/\r?\n[ \t]*$/, '')
      paragraph(at + before.length)
      rows.push(<CodeBlock key={'b'+span.start} {...span}/>)
      start = at = span.end + (text.startsWith('\r\n',span.end) ? 2 : text[span.end] === '\n' ? 1 : 0)
    } else {
      if (at < span.start) inline.push(prose(text.slice(at,span.start)))
      inline.push(span.closed ? <code className="rw-inline-code" key={span.start}><CodeText code={span.code} language=""/></code> :
        text.slice(span.start,span.end))
      at = span.end
    }
  }
  paragraph(text.length)
  return rows
})
