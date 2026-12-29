import type { Hit } from '../../lib/globalIndex'
import { useSearchText } from '../searchText'
import { useLibraryDisclosure, useLibraryLocation } from './useLibraryLocation'
import { BrandIcon } from '../BrandIcon'
import { LoadingButton, ToolEmpty, ToolSearch } from './PanelParts'
import clsx from 'clsx'
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Plus,
  ChevronRight,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useReducer, useState } from 'react'
import { usePhoneLayout } from '../../lib/useCompact'
import { STREAM_RESUMED } from '../../lib/webTransport'
import { errText, llm, memory as memoryApi, on } from '../../lib/api'
import type { LLMStatus, Memory, MemoryKind, MemoryStats, ReindexStatus } from '../../lib/types'
import type { MsgKey } from '../../lib/i18n'
import { useAppStore } from '../../store/useAppStore'
import { confirmAction } from '../../store/useConfirm'
import { useFmt, useT } from '../../store/useI18n'
import { Badge, Button, Segmented, iconButtonClass, inputClass, textareaClass } from '../ui'

/** The backend's enum, in words — the list is also the order of the picker. */
const kindKeys: Record<MemoryKind, MsgKey> = {
  project_fact: 'memory.kind.project',
  agent_event: 'memory.kind.agent',
  user_pref: 'memory.kind.preference',
  session_ctx: 'memory.kind.session',
  system_log: 'memory.kind.log',
}

type Issue = { kind: 'saved' | 'failed' | 'stopped'; details: string }

export function MemoryPanel() {
  const toast = useAppStore(s => s.toast)
  const t = useT()
  const [rows, setRows] = useState<Memory[]>([])
  const [scores, setScores] = useState<Record<string, number>>({})
  const [stats, setStats] = useState<MemoryStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [semantic, setSemantic] = useState(false)
  const [submitted, setSubmitted] = useState('')
  const [adding, setAdding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [issue, setIssue] = useState<Issue | null>(null)
  const [reindex, setReindex] = useState<ReindexStatus | null>(null)
  const [revision, refresh] = useReducer((n: number) => n + 1, 0)
  const changed = useSearchText()('changed')
  const {root, target, clear} = useLibraryLocation('memory', () => {
    setSemantic(false)
    setSubmitted('')
    setQuery('')
    setRows([])
  })
  const search = semantic && !!query.trim()
  const waiting = search && query.trim() !== submitted

  // Listing saved text must never depend on Ollama or a successful stats call.
  useEffect(() => {
    let active = true
    void memoryApi.stats().then(s => {
      if (!active) return
      setStats(s)
      if (!s.pending) setIssue(null)
    }).catch(e => { if (active) toast('error', errText(e)) })
    return () => { active = false }
  }, [revision, toast])

  useEffect(() => {
    let active = true
    setError('')
    setLoading(!waiting)
    setRows([])
    setScores({})
    if (waiting) return
    // In semantic mode only a submitted query can produce scored results.
    // Invalidate the previous request immediately, before the debounce.
    const timer = setTimeout(async () => {
      try {
        if (target) {
          // Never send a global-search title to an embedding model or guess
          // which record was meant from the most recent page of results.
          const list = target.id ? await memoryApi.list({id:target.id, visible:true, limit:1}) : []
          if (!active) return
          const entry = list?.[0]
          setRows(entry && entry.id === target.id ? [entry] : [])
        } else if (search) {
          const hits = (await memoryApi.search({ text: submitted, topK: 20 })) ?? []
          if (!active) return
          setRows(hits.map(h => h.memory))
          setScores(Object.fromEntries(hits.map(h => [h.memory.id, h.score])))
        } else {
          const list = await memoryApi.list({ text: query, limit: 200 })
          if (active) setRows(list ?? [])
        }
      } catch (e) {
        if (active) setError(errText(e))
      } finally {
        if (active) setLoading(false)
      }
    }, search || !query ? 0 : 200)
    return () => { active = false; clearTimeout(timer) }
  }, [query, search, submitted, waiting, revision, target])

  function submit() {
    if (!query.trim()) return
    if (submitted === query.trim()) refresh()
    else setSubmitted(query.trim())
  }

  function changeMode(next: 'text' | 'meaning') {
    clear()
    setSemantic(next === 'meaning')
    setSubmitted(next === 'meaning' ? query.trim() : '')
  }

  const progress = useCallback((s: ReindexStatus) => {
    if (s.running) {
      setReindex(s)
      return
    }
    setReindex(null)
    if (s.canceled) setIssue({ kind: 'stopped', details: '' })
    else if (s.error) setIssue({ kind: 'failed', details: s.error })
    else {
      setIssue(null)
      toast('ok', t('memory.rebuilt'))
    }
    refresh()
  }, [toast, t])

  useEffect(() => {
    const off = on<ReindexStatus>('memory:reindex', progress)
    const offStats = on<MemoryStats>('memory:stats', () => refresh())
    window.addEventListener('agentmux:settings-closed', refresh)
    return () => {
      off()
      offStats()
      window.removeEventListener('agentmux:settings-closed', refresh)
    }
  }, [progress])

  // Recover progress when returning from Settings or missing an event.
  // An instant failure may finish before the Reindex RPC itself returns.
  const running = !!reindex
  useEffect(() => {
    let active = true
    const check = async () => {
      try {
        const status = await memoryApi.reindexState()
        if (!active || !status) return
        if (running || status.running) progress(status)
      } catch { /* Older servers report progress only via events. */ }
    }
    const timer = running ? window.setInterval(check, 2500) : undefined
    if (!running) void check()
    window.addEventListener(STREAM_RESUMED, check)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener(STREAM_RESUMED, check)
    }
  }, [running, progress])

  async function rebuild() {
    if (running) return
    setReindex({ running: true, canceled: false, done: 0, total: stats?.pending ?? 0, error: '' })
    try {
      await memoryApi.reindex()
    } catch (e) {
      setReindex(null)
      setIssue({ kind: 'failed', details: errText(e) })
      refresh()
    }
  }

  const searchError = search && !waiting ? error : ''
  const recovery = issue || !!stats?.pending || !!searchError
  return (
    <div ref={root} className="am-stack">
      <div className="am-toolbar">
        <div className="am-actions">
          <Button disabled={saving} variant={adding ? 'subtle' : 'primary'} onClick={() => setAdding(v => !v)}>
            {adding ? <X size={16} /> : <Plus size={16} />} {t('memory.add')}
          </Button>
          {stats && <Badge>{stats.total}</Badge>}
          <LoadingButton loading={loading} load={waiting ? submit : refresh} />
        </div>
        <Segmented<'text' | 'meaning'>
          value={semantic ? 'meaning' : 'text'}
          onChange={changeMode}
          options={[
            { value: 'text', label: t('memory.mode.text'), title: t('memory.mode.text.title') },
            {
              value: 'meaning',
              label: <><Sparkles size={16} /> {t('memory.mode.meaning')}</>,
              title: t('memory.mode.meaning.title'),
            },
          ]}
        />
      </div>
      {adding && (
        <AddForm saving={saving} setSaving={setSaving} onCancel={() => setAdding(false)}
          onSaved={embedError => {
            setAdding(false)
            setIssue(embedError ? { kind: 'saved', details: embedError } : null)
            if (!embedError) toast('ok', t('memory.saved'))
            changeMode('text')
            setQuery('')
            refresh()
          }} />
      )}
      <ToolSearch
        value={target?.title || target?.id || query}
        change={next => { clear(); setQuery(next); setSubmitted('') }}
        submit={semantic ? submit : undefined}
        placeholder={semantic ? t('memory.search.meaning') : t('memory.search.text')}
      />

      {reindex ? (
        <div className="am-surface" role="status">
          <div className="am-toolbar">
            <span className="am-copy">
              {t('memory.rebuilding', { done: reindex.done, total: reindex.total || stats?.pending || 0 })}
            </span>
            <Button variant="subtle" onClick={() => void memoryApi.cancelReindex().catch(e => toast('error', errText(e)))}>
              <X size={16} /> {t('memory.stop')}
            </Button>
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-capsule bg-ink-800">
            <div className="h-full bg-accent transition-[width]" style={{
              width: `${reindex.total ? Math.round((reindex.done / reindex.total) * 100) : 0}%`,
            }} />
          </div>
        </div>
      ) : recovery && (
        <IndexRecovery issue={issue} stats={stats} revision={revision} searchError={searchError}
          textMode={semantic ? () => changeMode('text') : undefined} retry={submit} rebuild={rebuild} />
      )}

      {error && !search && <ToolEmpty icon={AlertTriangle} title={t('memoryFlow.listError')} hint={error}>
        <Button onClick={refresh}>{t('common.retry')}</Button>
      </ToolEmpty>}
      <div className="am-library" aria-busy={loading}>
        {loading && <p className="am-note am-faint" role="status">{t('common.loading')}</p>}
        {waiting && <ToolEmpty icon={Sparkles} title={t('memoryFlow.wait')} />}
        {!rows.length && !loading && !waiting && !error && !(search && stats?.pending && !stats.embedded) && (
          <ToolEmpty icon={Brain}
            title={target ? changed : query ? t('memory.noMatch') : t('memory.empty')}
            hint={target ? undefined : query ? t('memory.noMatch.hint') : t('memory.empty.hint')} />
        )}
        {rows.map(m => (
          <Row key={m.id} memory={m} model={stats?.model} score={scores[m.id]} target={target}
            onDeleted={() => { clear(); refresh() }} />
        ))}
      </div>
    </div>
  )
}

function IndexRecovery({ issue, stats, revision, searchError, textMode, retry, rebuild }: {
  issue: Issue | null
  stats: MemoryStats | null
  revision: number
  searchError: string
  textMode?: () => void
  retry: () => void
  rebuild: () => void
}) {
  const t = useT()
  const phone = usePhoneLayout()
  const [runtime, setRuntime] = useState<LLMStatus | null>()
  useEffect(() => {
    let active = true
    setRuntime(undefined)
    void llm.status().then(
      status => { if (active) setRuntime(status) },
      () => { if (active) setRuntime(null) },
    )
    return () => { active = false }
  }, [revision, searchError])

  const model = runtime?.embedModel ?? stats?.model ?? ''
  const state = runtime === undefined ? 'checking'
    : !runtime ? 'unknown' : !model ? 'choose'
    : !runtime.reachable ? 'offline' : runtime.error ? 'unknown'
    : !runtime.embedModelReady ? 'missing' : 'ready'
  const diagnosis = state === 'offline' ? t('llm.notReachable') : state === 'missing' ? t('memoryFlow.absent')
    : state === 'ready' ? t('memoryFlow.available') : state === 'checking' ? t('common.loading') : t('memoryFlow.unchecked')
  const details = searchError || issue?.details || runtime?.error
  const pending = !!stats?.pending || issue?.kind === 'saved'
  const headline = searchError ? 'unavailable' : issue?.kind ?? 'pending'
  return (
    <section className="am-surface am-stack">
      <div role="status">
        <h3 className="am-heading">
          {headline === 'saved' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
          {t(`memoryFlow.${headline}`)}
        </h3>
        {!!stats?.pending && <p className="am-copy mt-1">{t('memoryFlow.indexed', {
          indexed: stats.embedded, total: stats.total, pending: stats.pending,
        })}</p>}
      </div>
      <details className="rounded-lg bg-ink-900 px-3 py-1" open={!phone}>
        <summary className="am-copy font-medium">
          <BrandIcon brand="ollama" size={16} className="mr-1.5 align-middle"/>
          {['Ollama', model, diagnosis].filter(Boolean).join(' · ')}
        </summary>
        {runtime?.baseUrl && <code className="am-note select-text">{runtime.baseUrl}</code>}
        <p className="am-copy mt-1 text-ink-300">{t(`memoryFlow.${state}`)}</p>
        {state === 'missing' && /^[\w][\w./:-]*$/.test(model) &&
          <code className="mt-1 block select-text">ollama pull {model}</code>}
        {pending && <p className="am-copy mt-1">{t('memoryFlow.recovery')}</p>}
        {details && <details className="am-note am-faint">
          <summary>{t('memoryFlow.details')}</summary>
          <code className="block max-h-24 select-text overflow-auto whitespace-pre-wrap">{details}</code>
        </details>}
      </details>
      <div className="am-actions">
        {pending && <Button variant={searchError ? 'subtle' : 'primary'} onClick={rebuild}>{t('memory.rebuild')}</Button>}
        {textMode && <Button variant={searchError ? 'primary' : 'subtle'} onClick={textMode}>{t('memoryFlow.switch')}</Button>}
        {searchError && <Button variant="subtle" onClick={retry}>{t('memoryFlow.retry')}</Button>}
        <Button variant="subtle" onClick={() => window.dispatchEvent(new Event('agentmux:model-settings'))}>
          {t('memoryFlow.settings')}
        </Button>
      </div>
    </section>
  )
}

function Row({
  memory,
  model,
  score,
  target,
  onDeleted,
}: {
  memory: Memory
  model?: string
  score?: number
  target?: Hit
  onDeleted: () => void
}) {
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  const fmt = useFmt()
  const {open, setOpen, button} = useLibraryDisclosure(target)

  return (
    <div className="am-surface" data-memory={memory.id}>
      <div className="flex items-center gap-1.5">
        <Brain size={16} className="shrink-0 am-faint" />
        <button ref={button} aria-expanded={open} onClick={() => setOpen((v) => !v)} className="am-disclose">
          <ChevronRight size={16} className={open ? 'rotate-90' : undefined} />
          <span>{memory.title || (memory.body.length > 80 ? memory.body.slice(0, 80) + '…' : memory.body)}</span>
        </button>
        <button
          title={t('memory.forget')}
          onClick={async () => {
            const ok = await confirmAction({
              title: t('memory.forget.title'),
              message: t('memory.forget.message'),
              confirmLabel: t('memory.forget.confirm'),
            })
            if (!ok) return
            try {
              await memoryApi.remove(memory.id)
              onDeleted()
            } catch (e) {
              toast('error', errText(e))
            }
          }}
          className={clsx(iconButtonClass, 'text-ink-400 hover:bg-ink-750 hover:text-danger')}
        >
          <Trash2 size={16} />
        </button>
      </div>
      <div className="am-actions mt-2">
        {score !== undefined && <Badge tone="accent">{score.toFixed(2)}</Badge>}
        <Badge>{kindKeys[memory.kind] ? t(kindKeys[memory.kind]) : memory.kind}</Badge>
        {(!memory.hasVector || (model !== undefined && memory.embeddingModel !== model)) && (
          <span title={t('memory.noVector.title')}>
            <Badge tone="warn">{t('memory.noVector')}</Badge>
          </span>
        )}
        {memory.redacted && (
          <span title={t('memory.redacted.title')}>
            <ShieldCheck size={16} className="shrink-0 text-ok" />
          </span>
        )}
      </div>
      {(open || memory.title) && <p
        className={clsx(
          'mt-3 am-copy select-text leading-relaxed whitespace-pre-wrap text-ink-400',
          !open && 'line-clamp-2',
        )}
      >
        {memory.body}
      </p>}
      {open && (
        <p className="mt-3 am-note am-faint">
          {fmt.dateTime(memory.createdAt)}
          {memory.source && ` · ${memory.source}`}
          {memory.useCount > 0 && ` · ${t('memory.used', { n: memory.useCount })}`}
          {memory.embeddingModel && ` · ${memory.embeddingModel}`}
        </p>
      )}
    </div>
  )
}

function AddForm({ saving, setSaving, onCancel, onSaved }: {
  saving: boolean
  setSaving: (value: boolean) => void
  onCancel: () => void
  onSaved: (error: string) => void
}) {
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [kind, setKind] = useState<MemoryKind>('user_pref')
  return (
    <fieldset disabled={saving} className="am-stack am-surface">
      <div className="am-facts">
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as MemoryKind)}
          className={inputClass}
        >
          {Object.entries(kindKeys).map(([k, key]) => (
            <option key={k} value={k}>
              {t(key)}
            </option>
          ))}
        </select>
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('memory.form.title')}
          className={inputClass}
        />
      </div>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        placeholder={t('memory.form.body')}
        className={textareaClass}
      />
      <div className="flex justify-end gap-1.5">
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
        <Button
          variant="primary"
          disabled={saving || !body.trim()}
          onClick={async () => {
            setSaving(true)
            try {
              const res = await memoryApi.add({ kind, title: title.trim(), body: body.trim() })
              onSaved(res.embedError)
            } catch (e) {
              toast('error', errText(e))
            } finally {
              setSaving(false)
            }
          }}
        >
          {t(saving ? 'common.saving' : 'memory.form.save')}
        </Button>
      </div>
    </fieldset>
  )
}
