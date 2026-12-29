import { memo, useEffect, useState, type ReactNode } from 'react'
import type { SyntaxRange } from '../../lib/chatSyntax'
import SyntaxWorker from '../../lib/chatSyntax.worker?worker'

interface Snippet { code: string; language: string }
type Job = Snippet & { receive: (ranges: SyntaxRange[]) => void }
const queue: Job[] = []
let worker: Worker | undefined
let active: Job | undefined
let unavailable = false

// One worker shared by the timeline and composer. Only one request is in
// flight so edits can supersede queued drafts and skip unloaded messages.
function next() {
  if (active || unavailable) return
  const job = queue.shift()
  if (!job) return
  const first = !worker
  try {
    const instance = worker ??= new SyntaxWorker()
    active = job
    const timer = setTimeout(() => {
      if (instance !== worker) return
      instance.terminate()
      worker = active = undefined
      next()
    }, first ? 6000 : 1200)
    instance.onmessage = ({data}: MessageEvent<SyntaxRange[]>) => {
      if (worker !== instance || active !== job) return
      clearTimeout(timer)
      active = undefined
      instance.onmessage = null
      job.receive(data)
      next()
    }
    instance.onerror = () => {
      clearTimeout(timer)
      instance.terminate()
      unavailable = true
      queue.length = 0
      worker = active = undefined
    }
    instance.postMessage({code:job.code, language:job.language})
  } catch {
    // Some restricted webviews do not allow workers. Keep the source visible.
    unavailable = true
    queue.length = 0
    worker?.terminate()
    worker = active = undefined
  }
}

export const CodeText = memo(function CodeText({code, language, draft}: Snippet & {draft?: boolean}) {
  const [result, set] = useState<Snippet & {ranges: SyntaxRange[]}>()
  useEffect(() => {
    if (unavailable || !code || code.length > 32768 || !code.trim()) return
    const job: Job = {code,language,receive:ranges => set({code,language,ranges})}
    if (draft) queue.unshift(job)
    else queue.push(job)
    next()
    return () => {
      const position = queue.indexOf(job)
      if (position !== -1) queue.splice(position,1)
      else job.receive = () => {}
    }
  }, [code,language,draft])

  if (!result || result.language !== language || !result.ranges.length) return code
  // Keep the unchanged prefix colored during typing, always using the
  // current value for the text itself.
  let limit = code.length
  if (result.code !== code) {
    if (!draft) return code
    limit = 0
    while (limit < code.length && code[limit] === result.code[limit]) limit++
  }
  const children: ReactNode[] = []
  let at = 0
  for (const [start,end,tone] of result.ranges) {
    if (end > limit) break
    if (start > at) children.push(code.slice(at,start))
    children.push(<span data-syntax={tone} key={start}>{code.slice(start,end)}</span>)
    at = end
  }
  if (at < code.length) children.push(code.slice(at))
  return children
})
