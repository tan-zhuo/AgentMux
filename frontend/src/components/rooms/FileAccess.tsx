import { BookOpenText, FileSearch, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { call, on } from '../../lib/api'
import type { LibraryHit } from '../../lib/libraryFiles'
import type { Person } from '../../lib/rooms'
import type { TeamTask } from '../../lib/team'
import { useI18n, useT } from '../../store/useI18n'
import { sourceLocation } from './libraryFilesText'
import './fileAccess.css'

export function FileAccess({ person }: { person: Person }) {
  const t = useT()
  if (!person.files.length) return null
  return <details className="kfa">
    <summary><FileSearch size={14}/>{t('room.fileAccess', { n: person.files.length })}</summary>
    <ul>{person.files.map(f => <li key={f.id}>{f.name} · v{f.version}</li>)}</ul>
  </details>
}

export function LookupChoice({people, selected, change, disabled, compact}: {
  people: Person[]; selected: boolean; change: (v: boolean) => void; disabled?: boolean; compact?: boolean
}) {
  const t = useT()
  const count = people.filter(p => p.files.length).length
  if (!count) return null
  const hint = selected ? t('room.lookupCost', { n: count }) : t('room.autoFind')
  return <div className="kfa-choice" data-compact={!!compact}>
    <label title={hint}>
      <input type="checkbox" className="kfa-check" checked={selected} disabled={disabled} onChange={e => change(e.target.checked)}/>
      {t('room.lookup')}
      {compact && <small>{selected ? t('room.extraCall', { n: count }) : t('room.fileAccess', {n: people[0].files.length})}</small>}
    </label>
    {!compact && <p className="rw-note">{hint}</p>}
  </div>
}

// The group record stores references only. Open one passage on demand,
// dropping it when the roster, scope or document version changes.
export function FileSources({ runId, task, person }: {runId: string; task: TeamTask; person?: Person}) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const token = useRef(0)
  const [selected, pick] = useState(-1)
  const [result, show] = useState<LibraryHit | 'loading' | 'failed'>()
  function close() { token.current++; pick(-1); show(undefined) }
  useEffect(() => {
    if (selected < 0) return
    const off = on<string>('rooms:changed', room => { if (!room) close() })
    window.addEventListener('agentmux:stream-resumed', close)
    return () => { off(); window.removeEventListener('agentmux:stream-resumed', close) }
  }, [selected])
  async function open(index: number) {
    if (selected === index) return close()
    const next = ++token.current
    pick(index)
    show('loading')
    try {
      const hit = await call<LibraryHit>('OrchService', 'KnowledgeCitation', {
        runId, index, agentId: task.agentId, stage: task.stage, attempt: task.attempt,
      })
      if (token.current === next) show(hit)
    } catch { if (token.current === next) show('failed') }
  }
  const source = task.sources?.[selected]
  const available = source && person?.files.some(f => f.id === source.id && f.version === source.version)
  return <div className="kfa-sources">
    <div><BookOpenText size={14}/><span>{t('room.found')}</span>
      {task.sources?.map((source, i) => <button key={i} className="kfa-ref" aria-expanded={selected === i}
        onClick={() => void open(i)} title={t('room.fragment', { n: source.number })}>K{i + 1}</button>)}
    </div>
    {selected >= 0 && <section className="kfa-excerpt" aria-live="polite">
      <button className="rw-icon" onClick={close} aria-label={t('common.close')}><X size={15}/></button>
      {!available || result === 'failed' ? t('room.unavailableSource') : !result || result === 'loading' ?
        t('common.loading') : <>
          <strong>{result.name}</strong><small>v{result.version} · {sourceLocation(result.location, lang)} · {t('room.fragment', { n: result.number })}</small>
          <p>{result.text}</p>
        </>}
    </section>}
  </div>
}
