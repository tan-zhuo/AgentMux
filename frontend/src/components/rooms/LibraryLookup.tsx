import { ArrowLeft, BookOpenText, FileSearch, LoaderCircle, Search, ShieldCheck, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { libraryFiles, useLibraryInvalidation, type LibraryHit, type LibraryResults, type LibraryScope } from '../../lib/libraryFiles'
import type { Person } from '../../lib/rooms'
import { employeeCode } from '../../lib/staff'
import { useI18n, useT } from '../../store/useI18n'
import { Avatar } from './RoomParts'
import { libraryError, libraryText, sourceLocation } from './libraryFilesText'

function visibleTo(hit: LibraryHit, person: Person) {
  // The server authorizes each query. Also check the visible roster's
  // approved scopes and versions while another device is editing them.
  return person.files.some(f => f.enabled && f.id === hit.id && f.scope === hit.scope &&
    f.scopeId === hit.scopeId && f.version === hit.version)
}

export function Passage({ hit, source = false }: { hit: LibraryHit; source?: boolean }) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  return <article className={source ? 'rl-hit' : 'rl-page'} data-id={hit.id} data-scope={hit.scope} data-number={hit.number}>
    {source && <header><BookOpenText size={16}/><strong>{hit.name}</strong>
      <small>{t(`room.${hit.scope}`)}</small></header>}
    <small>{['v' + hit.version, sourceLocation(hit.location, lang), t('room.fragment', { n: hit.number })].filter(Boolean).join(' · ')}</small>
    <p>{hit.text}</p>
  </article>
}

type LookupProps = {
  target: { employee: Person } | { scope: LibraryScope }
  term: string
  search: (value: string) => void
  children?: ReactNode
}

// Keep the result local to this search and discard outstanding responses on
// any edit. Submitting explicitly avoids sending partial queries to Ollama.
export function LibraryLookup({ target, term, search, children }: LookupProps) {
  const t = useT()
  const lang = useI18n(s => s.lang)
  const tx = libraryText(lang)
  const [result, show] = useState<LibraryResults>()
  const [error, warn] = useState('')
  const [loading, wait] = useState(false)
  const version = useRef(0)
  const employee = 'employee' in target
  const hint = tx(employee ? 'employeeQuery' : 'query')
  function reset(text: string) {
    ++version.current
    wait(false)
    show(undefined)
    warn('')
    search(text)
  }
  async function submit() {
    const query = term.trim()
    if (!query || loading) return
    const index = ++version.current
    wait(true)
    warn('')
    show(undefined)
    try {
      const data = 'employee' in target
        ? await libraryFiles.forAgent(target.employee.id, query)
        : await libraryFiles.search(target.scope, query)
      if (index !== version.current) return
      const hits = (data.hits ?? []).filter(hit => 'employee' in target ? visibleTo(hit, target.employee)
        : hit.scope === target.scope.scope && (hit.scopeId || '') === target.scope.scopeId)
      show({ semantic: data.semantic, hits })
    } catch (e) {
      if (index === version.current) warn(libraryError(e, lang))
    } finally { if (index === version.current) wait(false) }
  }
  return <>
    <form className="rk-tools rl-search-tools" onSubmit={e => { e.preventDefault(); void submit() }}>
      <label className="rw-filter"><Search size={16}/><input type="search" className="rl-query" maxLength={300}
        aria-label={hint} placeholder={hint} value={term} onChange={e => reset(e.target.value)}/></label>
      <button type="submit" className="rw-btn rl-search" aria-label={tx('searchSubmit')} title={tx('searchSubmit')}
        disabled={!term.trim() || loading}>{loading ? <LoaderCircle className="animate-spin"/> : t('files.search')}</button>
      {children}
    </form>
    {!employee && !!term.trim() && <p className="rl-hint">{tx('queryHint')}</p>}
    {error && <p className="rl-error" role="alert">{error}</p>}
    {result && <section className="rl-results" aria-label={tx('searchResults')}>
      <header aria-live="polite"><strong>{tx('searchResults')} · {result.hits.length}</strong>
        <small>{tx(result.semantic ? 'hybrid' : 'fallback')}</small>
        <button className="rw-icon" type="button" onClick={() => reset('')} aria-label={t('common.close')}><X/></button>
      </header>
      {result.hits.map(hit => <Passage key={hit.id + '-' + hit.number} hit={hit} source/>)}
      {!result.hits.length && <p className="rl-hint">{tx('noHit')}</p>}
    </section>}
  </>
}

function EmployeeSearch({ person }: { person: Person }) {
  const t = useT()
  const tx = libraryText(useI18n(s => s.lang))
  const [term, search] = useState('')
  const [revision] = useLibraryInvalidation()
  const grants = person.files.map(f => f.id + '/' + f.version).join(',')
  return <>
    <div className="rl-profile">
      <Avatar person={person} size={42}/>
      <div>
        <strong>{person.name} <small>{employeeCode(person.agent.employeeNo)}</small></strong>
        <small>{[person.profile?.title, person.host.name, person.workspace.name].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="rl-grants">
        <span>{t('room.company')}</span>
        {person.profile?.departmentId && <span>{t('room.department')} · {person.department}</span>}
        <span>{t('room.project')} · {person.project.name} · {person.project.id.slice(0, 8)}</span>
      </div>
      {!!person.profile?.duty && <details><summary>{tx('role')}</summary><p>{person.profile.duty}</p></details>}
    </div>
    <p className="rl-hint"><ShieldCheck size={15}/> {tx('employeeHint')}</p>
    <LibraryLookup target={{ employee: person }} key={revision + grants} term={term} search={search}/>
  </>
}

export function EmployeePreview({ people, back, revision }: { people: Person[]; back: () => void; revision: number }) {
  const tx = libraryText(useI18n(s => s.lang))
  const [chosen, select] = useState('')
  const person = people.find(p => p.id === chosen)
  useEffect(() => {
    function dismiss(event: Event) {
      if (event.defaultPrevented) return
      event.preventDefault()
      back()
    }
    window.addEventListener('phone:back', dismiss, true)
    return () => window.removeEventListener('phone:back', dismiss, true)
  }, [back])
  return <div className="rk-library rw-scroll rl-as" onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) back() }}>
    <button className="rw-link rl-back" onClick={back}><ArrowLeft size={16}/>{tx('back')}</button>
    <h2><FileSearch size={19}/>{tx('employeeTitle')}</h2>
    <label className="rk-department">
      {tx('employeeSelect')}
      <select className="rl-employee" value={person?.id ?? ''} onChange={e => select(e.target.value)}>
        <option value="" disabled>{tx('employeeSelect')}</option>
        {people.map(p => <option key={p.id} value={p.id}>{[p.name, employeeCode(p.agent.employeeNo), p.profile?.title, p.host.name].filter(Boolean).join(' · ')}</option>)}
      </select>
    </label>
    {person ? <EmployeeSearch key={[revision, person.id, person.project.id, person.profile?.departmentId].join('/')} person={person}/> :
      <p className="rl-hint">{tx('employeeHint')}</p>}
  </div>
}
