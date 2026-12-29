import { BookOpen, ChevronDown, FileCode2, FileImage, FileSpreadsheet, FileText, LoaderCircle, Presentation, RefreshCw, RotateCw, Trash2, UserSearch } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { libraryFiles, useLibraryInvalidation, type LibraryFile, type LibraryHit, type LibraryScope } from '../../lib/libraryFiles'
import { confirmAction } from '../../store/useConfirm'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { LibraryLookup, Passage } from './LibraryLookup'
import { LibraryUpload } from './LibraryUpload'
import { libraryError, libraryText } from './libraryFilesText'
import { missingResult, type RoomSearchTarget } from './roomSearch'
import './libraryFiles.css'

function FileIcon({ name }: { name: string }) {
  const type = name.split('.').at(-1)?.toLowerCase() ?? ''
  const Icon = ['xlsx', 'ods', 'csv', 'tsv'].includes(type) ? FileSpreadsheet
    : ['pptx', 'odp'].includes(type) ? Presentation
    : ['png', 'jpg', 'jpeg'].includes(type) ? FileImage
    : ['pdf', 'txt', 'docx', 'odt', 'md', 'markdown', 'rst', 'log'].includes(type) ? FileText
    : FileCode2
  return <span className="rl-format" data-type={type}><Icon size={19}/></span>
}

function FilePreview({ file, part }: { file: LibraryFile; part?: number }) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const tx = libraryText(lang)
  const [start, begin] = useState((part ?? 1) - 1)
  const [offset, next] = useState(start)
  const container = useRef<HTMLDivElement>(null)
  const positioned = useRef(false)
  const [retry, refresh] = useState(0)
  const [pages, show] = useState<LibraryHit[]>([])
  const [error, warn] = useState('')
  const [busy, wait] = useState(true)
  const { scope, scopeId, id, version } = file
  useEffect(() => {
    let active = true
    wait(true)
    warn('')
    void libraryFiles.preview({ scope, scopeId, id, version }, offset).then(hits => {
      if (!active) return
      if (!hits?.length || hits.some((hit, i) => hit.number !== offset + i + 1 || hit.id !== id || hit.version !== version ||
        hit.scope !== scope || hit.scopeId !== scopeId)) throw new Error('knowledge: changed')
      show(prev => [...prev.slice(0, offset - start), ...hits])
    }).catch(e => { if (active) warn(libraryError(e, lang)) })
      .finally(() => { if (active) wait(false) })
    return () => { active = false }
  }, [scope, scopeId, id, version, offset, retry, lang, start])
  useLayoutEffect(() => {
    if (!part || positioned.current || (!error && !pages.length)) return
    const el = container.current?.querySelector<HTMLElement>('.rl-page, [role="alert"]')
    if (!el) return
    positioned.current = true
    el.tabIndex = -1
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
  }, [part, pages, error])
  return <div className="rl-pages" ref={container}>
    {start > 0 && <button className="rw-link" disabled={busy} onClick={() => {
      begin(0)
      next(0)
      show([])
    }}>{tx('preview')} · {t('room.fragment', { n: 1 })}</button>}
    {pages.map(hit => <Passage key={hit.number} hit={hit}/>)}
    {error && <p className="rl-error" role="alert">{error}</p>}
    {busy ? <p role="status" className="rl-hint">{t('common.loading')}</p> :
      error ? <button className="rw-link" onClick={() => refresh(v => v + 1)}>{t('common.retry')}</button> :
        start + pages.length < file.chunks && <button className="rw-link rl-more" onClick={() => next(start + pages.length)}>
          <ChevronDown size={16}/>{tx('more')} · {start + pages.length}/{file.chunks}
        </button>}
  </div>
}

type Action = 'enable' | 'disable' | 'reindex' | 'remove'
type Props = {
  initial?: RoomSearchTarget
  scope: LibraryScope
  label: string
  openLLM: () => void
  asEmployee?: () => void
  term: string
  search: (value: string) => void
  children: ReactNode
}

// Select a file version, not just an ID. A simultaneous edit or a move
// between libraries must never grant new material to the previous audience.
const fileKey = (file: LibraryFile) => file.id + '/' + file.version

export function LibraryFiles({ initial, scope, label, openLLM, asEmployee, term, search, children }: Props) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const fmt = useFmt()
  const tx = libraryText(lang)
  const [files, setFiles] = useState<LibraryFile[]>([])
  const [revision, refresh] = useLibraryInvalidation()
  const [loading, load] = useState(true)
  const [unavailable, fail] = useState('')
  const [processing, process] = useState('')
  const [checked, check] = useState<string[]>([])
  const [preview, expand] = useState<string | undefined>(initial ? undefined : '')
  const located = initial && files.find(f => f.id === initial.id && (initial.version == null || f.version === initial.version)
    && (initial.part ?? 1) <= f.chunks)
  const [errors, warn] = useState<string[]>([])
  const [embedding, configure] = useState(false)
  const { scope: kind, scopeId } = scope
  useEffect(() => {
    let active = true
    load(true)
    void libraryFiles.list({ scope: kind, scopeId }).then(list => {
      if (!active) return
      const current = (list ?? []).filter(file => file.scope === kind && file.scopeId === scopeId)
      setFiles(current)
      check(previous => previous.filter(key => current.some(f => fileKey(f) === key)))
      fail('')
    }).catch(e => {
      if (!active) return
      setFiles([])
      fail(libraryError(e, lang))
    }).finally(() => { if (active) load(false) })
    return () => { active = false }
  }, [revision, kind, scopeId, lang])

  const selected = files.filter(file => checked.includes(fileKey(file)))
  const inactive = selected.filter(file => !file.enabled)
  const enabled = selected.filter(file => file.enabled)
  const all = files.length > 0 && files.length === selected.length
  const busy = !!processing
  async function run(action: Action, items: LibraryFile[]) {
    if (busy || !items.length) return
    if (action !== 'disable') {
      const approved = await confirmAction({
        title: tx(action === 'remove' ? 'deleteConfirm' : action === 'enable' ? 'enableConfirm' : 'reindex'),
        message: [label, tx(action === 'enable' ? kind : action === 'remove' ? 'deleteHint' : 'external')].join(' · '),
        points: items.map(file => file.name + ' · v' + file.version),
        confirmLabel: action === 'remove' ? t('common.delete') : tx(action),
        tone: action === 'remove' ? 'danger' : action === 'enable' && kind === 'company' ? 'warning' : 'info',
      })
      if (!approved) return
    }
    warn([])
    configure(false)
    const failures: string[] = []
    for (const file of items) {
      process(file.id)
      try {
        if (action === 'remove') await libraryFiles.remove(file)
        else if (action === 'reindex') {
          const updated = await libraryFiles.reindex(file)
          if (!updated.model) throw new Error('knowledge: embedding')
        } else await libraryFiles.enable(file, action === 'enable')
        check(keys => keys.filter(key => key !== fileKey(file)))
      } catch (e) {
        if (action === 'reindex') configure(true)
        failures.push(file.name + ' · ' + libraryError(e, lang))
      }
    }
    warn(failures)
    process('')
    refresh()
  }
  return <>
    <LibraryLookup key={revision} target={{ scope }} term={term} search={search}>
      {asEmployee && <button type="button" className="rw-btn rl-as-agent" onClick={asEmployee}>
        <UserSearch/>{tx('employee')}</button>}
      {children}
    </LibraryLookup>
    <section className="rl-files" aria-label={tx('files')}>
      <div className="rl-heading">
        <h3>{tx('files')}</h3>
        <small>{files.length} / 100</small>
        <button className="rw-icon rl-refresh" onClick={refresh} aria-label={t('common.refresh')}
          title={t('common.refresh')} disabled={loading || busy}><RefreshCw className={loading ? 'animate-spin' : ''}/></button>
      </div>
      {unavailable ? <p role="alert" className="rl-error">{unavailable}
        <button onClick={refresh} disabled={loading} className="rw-link">{t('common.retry')}</button></p> :
        <LibraryUpload scope={scope} refresh={refresh} openLLM={openLLM}/>}
      {!!errors.length && <div className="rl-error" role="alert">
        {errors.map((error, index) => <p key={index}>{error}</p>)}
        {embedding && <button className="rw-link rl-llm" onClick={openLLM}>{tx('llm')}</button>}
      </div>}
      {!!files.length && <div className="rl-selection">
        <label><input type="checkbox" className="rl-all" checked={all} disabled={busy}
          ref={el => { if (el) el.indeterminate = selected.length > 0 && !all }}
          onChange={e => check(e.target.checked ? files.map(fileKey) : [])}/>{tx('selectAll')}</label>
        {selected.length ? <>
          {!!inactive.length && <button className="rw-link rl-enable-selected" disabled={busy}
            onClick={() => void run('enable', inactive)}>{tx('enableSelected', { n: inactive.length })}</button>}
          {!!enabled.length && <button className="rw-link rl-disable-selected" disabled={busy}
            onClick={() => void run('disable', enabled)}>{tx('disableSelected', { n: enabled.length })}</button>}
        </> : <small>{t('room.docOn')} · {files.filter(f => f.enabled).length}</small>}
      </div>}
      {initial && preview == null && !loading && !unavailable && !located &&
        <p className="rl-error" role="alert">{missingResult(lang)}</p>}
      <div className="rl-file-list">
      {files.map(file => {
        const key = fileKey(file)
        const open = preview == null ? located === file : key === preview
        const toggle = file.enabled ? 'disable' : 'enable'
        return <article key={key} className="rl-file" data-id={file.id} data-enabled={file.enabled}>
          <div className="rl-file-row">
            <input type="checkbox" className="rl-check" disabled={busy} checked={checked.includes(key)}
              aria-label={tx('select') + ' · ' + file.name}
              onChange={e => check(e.target.checked ? [...checked, key] : checked.filter(k => k !== key))}/>
            <button className="rl-preview" aria-expanded={open} title={tx('preview')}
              onClick={() => expand(open ? '' : key)}>
              <FileIcon name={file.name}/>
              <span className="rl-details">
                <strong>{file.name}</strong>
                <small>{['v' + file.version, tx('count', { n: file.chunks }), tx('chars', { n: file.chars }),
                  fmt.shortDate(file.createdAt)].join(' · ')}</small>
                <small className="rl-index"><BookOpen size={13}/>{tx(file.model ? 'hybrid' : 'indexed')}{file.model && ' · ' + file.model}</small>
              </span>
              <ChevronDown size={16}/>
            </button>
            <div className="rl-file-controls">
              <small className="rl-state">{t(file.enabled ? 'room.docOn' : 'room.docOff')}</small>
              <button className="rw-link rl-toggle" disabled={busy} aria-label={tx(toggle) + ' · ' + file.name}
                onClick={() => void run(toggle, [file])}>
                {processing === file.id ? <LoaderCircle size={15} className="animate-spin"/> : tx(toggle)}
              </button>
              <button className="rw-icon rl-reindex" title={tx('reindex')} aria-label={tx('reindex') + ' · ' + file.name}
                disabled={busy} onClick={() => void run('reindex', [file])}><RotateCw/></button>
              <button className="rw-icon rl-remove" title={t('common.delete')} aria-label={t('common.delete') + ' · ' + file.name}
                disabled={busy} onClick={() => void run('remove', [file])}><Trash2/></button>
            </div>
          </div>
          {open && <FilePreview file={file} part={preview == null ? initial?.part ?? 1 : undefined}/>}
        </article>
      })}
      </div>
    </section>
  </>
}
