import { AlertCircle, CheckCircle2, ChevronDown, CloudUpload, LoaderCircle, RotateCcw, Settings2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { libraryExtensions, libraryFiles, maxUploadCount, type LibraryScope } from '../../lib/libraryFiles'
import { useI18n, useT } from '../../store/useI18n'
import { libraryError, libraryText } from './libraryFilesText'

interface Upload {
  file: File
  state: 'queued' | 'reading' | 'indexing' | 'done' | 'failed'
  error?: string
  missingVector?: boolean
}

type Props = {
  scope: LibraryScope
  openLLM: () => void
  refresh: () => void
}

export function LibraryUpload({ scope, openLLM, refresh }: Props) {
  const lang = useI18n(s => s.lang)
  const t = useT()
  const tx = libraryText(lang)
  const input = useRef<HTMLInputElement>(null)
  const [semantic, setSemantic] = useState(false)
  const [queue, update] = useState<Upload[]>([])
  const [dragging, drag] = useState(false)
  const [error, warn] = useState('')
  const running = useRef(false)
  const completed = queue.filter(j => j.state === 'done' || j.state === 'failed').length
  const busy = completed !== queue.length
  const missingVector = queue.some(j => j.missingVector)
  const order = queue.map((job, i) => ({ job, i }))
  // Surface individual failures even when a long queue has scrolled.
  if (!busy) order.sort((a, b) => Number(b.job.state === 'failed') - Number(a.job.state === 'failed'))
  const failed = queue.filter(j => j.state === 'failed').length

  // Capture one destination and embedding choice for the whole selection.
  // File bytes enter memory one at a time. A malformed file never cancels
  // later jobs and retrying a single row never re-uploads its neighbors.
  async function process(jobs: Upload[], retryIndex?: number) {
    if (running.current || !jobs.length) return
    if (jobs.length > maxUploadCount) return warn(tx('countError'))
    running.current = true
    warn('')
    update(jobs)
    function patch(i: number, change: Partial<Upload>) {
      update(prev => prev.map((item, j) => i === j ? { ...item, ...change } : item))
    }
    try {
      for (const [i, job] of jobs.entries()) {
        if (retryIndex !== undefined && retryIndex !== i) continue
        patch(i, { state: 'reading', error: undefined })
        try {
          const doc = await libraryFiles.upload(scope, job.file, semantic, () => patch(i, { state: 'indexing' }))
          patch(i, { state: 'done', missingVector: semantic && !doc.model })
        } catch (e) {
          patch(i, { state: 'failed', error: libraryError(e, lang) })
        }
      }
    } finally {
      running.current = false
      refresh()
    }
  }
  function add(files: FileList | null) {
    if (!files?.length || running.current) return
    if (files.length > maxUploadCount) return warn(tx('countError'))
    void process(Array.from(files, file => ({ file, state: 'queued' })))
  }
  return <div className="rl-upload-area">
    <input type="file" multiple hidden ref={input} className="rl-input" disabled={busy}
      accept={libraryExtensions.map(ext => '.' + ext).join(',')}
      onChange={e => { add(e.currentTarget.files); e.currentTarget.value = '' }}/>
    <button type="button" className="rl-drop" data-hover={dragging} disabled={busy}
      onClick={() => input.current?.click()}
      onDragOver={e => {
        e.preventDefault()
        if (!busy && e.dataTransfer.types.includes('Files')) { e.dataTransfer.dropEffect = 'copy'; drag(true) }
      }}
      onDragLeave={() => drag(false)}
      onDrop={e => { e.preventDefault(); drag(false); add(e.dataTransfer.files) }}>
      <span className="rl-drop-icon"><CloudUpload size={23}/></span>
      <span className="rl-drop-info"><strong>{tx('drop')}</strong><small>{tx('limits')}</small></span>
      <span className="rl-browse">{tx('newFiles')}</span>
    </button>
    <div className="rl-import-options">
      <label><input type="checkbox" className="rl-semantic" checked={semantic} disabled={busy}
        onChange={e => setSemantic(e.target.checked)}/>{tx('semantic')}</label>
      <details>
        <summary>{tx('formats')}<ChevronDown size={14}/></summary>
        <p>{libraryExtensions.join(' · ')}</p>
        <p>{tx('formatHelp')}</p>
      </details>
    </div>
    {(semantic || missingVector) && <div className="rl-hint">
      {semantic && <p>{tx('external')}</p>}
      {missingVector && <p role="status">{tx('unavailableVector')}</p>}
      <button type="button" className="rw-link rl-llm" onClick={openLLM}><Settings2 size={14}/>{tx('llm')}</button>
    </div>}
    {error && <p className="rl-error" role="alert">{error}</p>}
    {!!queue.length && <section className="rl-queue" aria-label={tx('progress')}>
      <header>
        <strong aria-live="polite">{tx('batch', { n: completed, total: queue.length })}{failed ? ' · ' + tx('failed') + ' ' + failed : ''}</strong>
        <progress value={completed} max={queue.length} aria-label={tx('progress')}/>
        {!busy && <button className="rw-icon rl-clear" title={tx('closeBatch')} aria-label={tx('closeBatch')}
          onClick={() => { update([]); warn('') }}><X/></button>}
      </header>
      <ol>{order.map(({ job: j, i }) =>
        <li className="rl-upload" data-state={j.state} key={i}>
          {j.state === 'done' ? <CheckCircle2 size={16}/> : j.state === 'failed' ? <AlertCircle size={16}/> :
            j.state === 'queued' ? <span/> : <LoaderCircle size={16} className="animate-spin"/>}
          <span>{j.file.name}{j.error && <small>{j.error}</small>}</span>
          {j.state === 'failed' ?
            <button className="rw-link rl-retry" disabled={busy} onClick={() => void process(queue, i)}>
              <RotateCcw size={14}/>{t('common.retry')}
            </button> : <small>{tx(j.state)}</small>}
        </li>)}</ol>
    </section>}
  </div>
}
