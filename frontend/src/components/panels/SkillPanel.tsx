import type { Hit } from '../../lib/globalIndex'
import { useSearchText } from '../searchText'
import { useLibraryDisclosure, useLibraryLocation } from './useLibraryLocation'
import { LoadingButton, ToolEmpty, ToolSearch } from './PanelParts'
import {
  AlertTriangle,
  Archive,
  Check,
  Download,
  FlaskConical,
  History,
  Pause,
  Pencil,
  Play,
  Plus,
  ChevronRight,
  Trash2,
  Upload,
  BookOpen,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, skills as skillApi } from '../../lib/api'
import type { MsgKey } from '../../lib/i18n'
import type { Skill, SkillMatch, SkillStats, SkillStatus } from '../../lib/types'
import { useAppStore } from '../../store/useAppStore'
import { confirmAction } from '../../store/useConfirm'
import { useDialogs } from '../../store/useDialogs'
import { t as tr, useFmt, useT } from '../../store/useI18n'
import { Badge, Button, Segmented, textareaClass } from '../ui'

const statusTone: Record<SkillStatus, 'ok' | 'accent' | 'neutral' | 'warn' | 'danger'> = {
  active: 'ok',
  draft: 'accent',
  disabled: 'neutral',
  archived: 'neutral',
  rejected: 'danger',
}

const statusKey: Record<SkillStatus, MsgKey> = {
  active: 'skill.status.active',
  draft: 'skill.status.draft',
  disabled: 'skill.status.disabled',
  archived: 'skill.status.archived',
  rejected: 'skill.status.rejected',
}

type Tab = 'active' | 'draft' | 'other'

const tabFilter: Record<Tab, string[]> = {
  active: ['active'],
  draft: ['draft'],
  other: ['disabled', 'archived', 'rejected'],
}

/**
 * The skill library: procedures the orchestrator may follow, and the queue of
 * ones it has proposed but nobody has approved.
 *
 * Skills are managed here before anything can generate them, which is the order
 * the whole feature was built in: a person has to be able to write, read and
 * revoke this material before a model is allowed to add to it.
 */
export function SkillPanel() {
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  const openDialog = useDialogs((s) => s.open)
  const dialog = useDialogs((s) => s.dialog)

  const [tab, setTab] = useState<Tab>('active')
  const [rows, setRows] = useState<Skill[]>([])
  const [stats, setStats] = useState<SkillStats | null>(null)
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [testing, setTesting] = useState(false)
  const [scenario, setScenario] = useState('')
  const [matches, setMatches] = useState<SkillMatch[] | null>(null)

  const request = useRef(0)
  const changed = useSearchText()('changed')
  const {root, target, clear} = useLibraryLocation('skill', () => {
    setRows([])
    setLoading(true)
    setText('')
  })
  // Opening a saved result follows the current lifecycle state, even if
  // someone archived the skill while the search was open.
  const filter = target ? undefined : tab
  const load = useCallback(async () => {
    const mine = ++request.current
    setLoading(true)
    void skillApi.stats().then(s => {
      if (mine === request.current) setStats(s)
    }).catch(e => { if (mine === request.current) toast('error', errText(e)) })
    try {
      if (target) {
        const skill = target.id ? await skillApi.get(target.id) : undefined
        if (mine !== request.current) return
        if (!skill || skill.id !== target.id) {
          setRows([])
          return
        }
        setTab(skill.status === 'active' || skill.status === 'draft' ? skill.status : 'other')
        setRows([skill])
      } else if (filter) {
        const list = await skillApi.list({statuses:tabFilter[filter], text})
        if (mine === request.current) setRows(list ?? [])
      }
    } catch (e) {
      if (mine !== request.current) return
      if (target) setRows([])
      if (!target || !/not found/i.test(errText(e))) toast('error', errText(e))
    } finally {
      if (mine === request.current) setLoading(false)
    }
  }, [filter, text, toast, target])

  useEffect(() => {
    if (dialog) return
    request.current++ // Invalidate in-flight results before the debounce.
    const timer = setTimeout(() => void load(), target ? 0 : 180)
    return () => clearTimeout(timer)
  }, [dialog, load, target])

  async function act(id: string, event: string, label: string) {
    try {
      await skillApi.apply(id, event)
      toast('ok', label)
      await load()
    } catch (e) {
      toast('error', errText(e))
    }
  }

  return (
    <div ref={root} className="am-stack">
      <div className="am-toolbar">
        <div className="am-actions">
          <Button variant="primary" onClick={() => openDialog({ kind: 'skill' })}>
            <Plus size={16} /> {t('skill.new')}
          </Button>
          <Button
            variant={testing ? 'primary' : 'subtle'}
            onClick={() => {
              setTesting((v) => !v)
              setMatches(null)
            }}
            title={t('skill.testBench')}
          >
            <FlaskConical size={16} /> {t('skill.match')}
          </Button>
        </div>
        <div className="am-actions">
          <Button
            variant="subtle"
            onClick={() => void importBundle(toast, load)}
            title={t('skill.import')}
          >
            <Upload size={16} />
          </Button>
          <Button
            variant="subtle"
            onClick={() => void exportBundle(toast)}
            title={t('skill.export')}
          >
            <Download size={16} />
          </Button>
          <LoadingButton loading={loading} load={load} />
        </div>
      </div>
      <div className="am-toolbar">
        <Segmented<Tab>
          value={tab}
          onChange={next => { clear(); setTab(next) }}
          options={[
            { value: 'active', label: t('skill.tab.active') },
            {
              value: 'draft',
              label: (
                <>
                  {t('skill.tab.draft')}
                  {!!stats?.draft && <Badge tone="accent">{stats.draft}</Badge>}
                </>
              ),
            },
            { value: 'other', label: t('skill.tab.retired') },
          ]}
        />
        <ToolSearch value={target?.title || target?.id || text} change={next => { clear(); setText(next) }}
          placeholder={t('skill.find')} />
      </div>
      {testing && (
        <TestBench
          scenario={scenario}
          setScenario={setScenario}
          matches={matches}
          setMatches={setMatches}
        />
      )}

      {/* The banner is about active skills, so it belongs on the tab where it
          can be acted on. On the draft queue it would just be noise about
          something else. */}
      {tab === 'active' && stats && stats.pending > 0 && (
        <div className="am-surface am-warning flex items-start gap-2">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" />
          <div className="min-w-0 flex-1">
            <p className="am-copy leading-relaxed text-ink-200">
              {stats.pending === 1
                ? t('skill.pendingOne', { model: stats.model })
                : t('skill.pending', { n: stats.pending, model: stats.model })}
            </p>
            <Button
              variant="primary"
              className="mt-1.5"
              onClick={async () => {
                try {
                  await skillApi.embed()
                  toast('ok', t('skill.embedded'))
                  await load()
                } catch (e) {
                  toast('error', errText(e))
                }
              }}
            >
              {t('skill.embedNow')}
            </Button>
          </div>
        </div>
      )}

      <div className="am-library">
        {rows.length === 0 && !loading && (
          <ToolEmpty
            icon={BookOpen}
            title={target ? changed : tab === 'draft' ? t('skill.noDrafts') : t('skill.none')}
            hint={target ? undefined : tab === 'draft' ? t('skill.noDrafts.hint') : t('skill.none.hint')}
          />
        )}
        {rows.map((s) => (
          <SkillRow key={s.id} skill={s} target={target} onAct={act}
            onChanged={target ? async () => { clear(); setRows([]) } : load} />
        ))}
      </div>
    </div>
  )
}

function SkillRow({
  skill,
  target,
  onAct,
  onChanged,
}: {
  skill: Skill
  target?: Hit
  onAct: (id: string, event: string, label: string) => Promise<void>
  onChanged: () => Promise<void>
}) {
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  const fmt = useFmt()
  const openDialog = useDialogs((s) => s.open)
  const {open, setOpen, button} = useLibraryDisclosure(target)

  return (
    <div className="am-surface" data-skill={skill.id}>
      <div className="flex items-center gap-1.5">
        <button ref={button} aria-expanded={open} onClick={() => setOpen((v) => !v)} className="am-disclose">
          <ChevronRight size={16} className={open ? 'rotate-90' : undefined} />
          <span>{skill.name}</span>
        </button>
      </div>
      <div className="am-actions mt-2">
        <Badge tone={statusTone[skill.status]}>
          {t(statusKey[skill.status] ?? 'skill.status.active')}
        </Badge>
        {skill.createdBy === 'orchestrator' && <Badge tone="accent">{t('skill.proposed')}</Badge>}
        {skill.status === 'active' && !skill.hasVector && (
          <Badge tone="warn">{t('skill.noVector')}</Badge>
        )}
        <span className="am-note am-faint">v{skill.version}</span>
      </div>

      <p className={open ? 'mt-3' : 'mt-3 line-clamp-2'}>{skill.trigger}</p>

      {open && (
        <div className="mt-2 space-y-2">
          {skill.description && (
            <p className="am-copy leading-relaxed text-ink-300">{skill.description}</p>
          )}
          <ol className="am-steps">
            {skill.steps.map((st) => (
              <li key={st.order} className="flex gap-1.5 am-copy text-ink-300">
                <span className="shrink-0 am-faint">{st.order}.</span>
                <span className="min-w-0">
                  {st.description}
                  {st.recommendedTools.length > 0 && (
                    <span className="ml-1 font-mono am-note am-faint">
                      {st.recommendedTools.join(' ')}
                    </span>
                  )}
                  {st.notes && <span className="block am-note am-faint">{st.notes}</span>}
                </span>
              </li>
            ))}
          </ol>
          {skill.constraints.length > 0 && (
            <ul className="space-y-0.5">
              {skill.constraints.map((c) => (
                <li key={c} className="flex gap-1.5 am-copy text-warn">
                  <span className="shrink-0">·</span>
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="am-note am-faint">
            {skill.scope}
            {skill.usageCount > 0 && ` · ${t('skill.used', { n: skill.usageCount })}`}
            {skill.confidence !== null &&
              ` · ${t('skill.confidence', { score: skill.confidence.toFixed(2) })}`}
            {` · ${t('skill.updated', { date: fmt.date(skill.updatedAt) })}`}
          </p>

          <div className="flex flex-wrap gap-1.5">
            {skill.status === 'draft' && (
              <>
                <Button
                  variant="primary"
                  onClick={() => void onAct(skill.id, 'approve', t('skill.approved'))}
                >
                  <Check size={16} /> {t('skill.approve')}
                </Button>
                <Button onClick={() => void onAct(skill.id, 'reject', t('skill.rejected'))}>
                  <X size={16} /> {t('skill.reject')}
                </Button>
              </>
            )}
            {skill.status === 'active' && (
              <Button onClick={() => void onAct(skill.id, 'disable', t('skill.disabled'))}>
                <Pause size={16} /> {t('skill.disable')}
              </Button>
            )}
            {skill.status === 'disabled' && (
              <Button onClick={() => void onAct(skill.id, 'enable', t('skill.enabled'))}>
                <Play size={16} /> {t('skill.enable')}
              </Button>
            )}
            {skill.status === 'archived' && (
              <Button onClick={() => void onAct(skill.id, 'restore', t('skill.restored'))}>
                <Play size={16} /> {t('skill.restore')}
              </Button>
            )}
            {(skill.status === 'active' || skill.status === 'disabled') && (
              <Button onClick={() => void onAct(skill.id, 'archive', t('skill.archived'))}>
                <Archive size={16} /> {t('skill.archive')}
              </Button>
            )}
            <Button onClick={() => openDialog({ kind: 'skill', skill })}>
              <Pencil size={16} /> {t('skill.edit')}
            </Button>
            <Button onClick={() => openDialog({ kind: 'skillHistory', skill })}>
              <History size={16} /> v{skill.version}
            </Button>
            <Button
              variant="danger"
              title={t('common.delete')}
              onClick={async () => {
                const ok = await confirmAction({
                  title: t('skill.delete.title', { name: skill.name }),
                  message: t('skill.delete.message'),
                  points: [t('skill.delete.point')],
                  confirmLabel: t('common.delete'),
                })
                if (!ok) return
                try {
                  await skillApi.remove(skill.id)
                  await onChanged()
                } catch (e) {
                  toast('error', errText(e))
                }
              }}
            >
              <Trash2 size={16} />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Describe a situation, see what would be matched and why.
 *
 * Without this, a trigger's real meaning is only discovered the first time it
 * fires — or fails to — inside a plan, which is the worst possible place to
 * find out that it says something other than what its author meant.
 */
function TestBench({
  scenario,
  setScenario,
  matches,
  setMatches,
}: {
  scenario: string
  setScenario: (v: string) => void
  matches: SkillMatch[] | null
  setMatches: (m: SkillMatch[] | null) => void
}) {
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  const [busy, setBusy] = useState(false)

  async function run() {
    if (busy || !scenario.trim()) return
    setBusy(true)
    try {
      setMatches(await skillApi.match({ text: scenario, topK: 5 }))
    } catch (e) {
      toast('error', errText(e))
      setMatches(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="am-surface">
      <textarea
        value={scenario}
        onChange={(e) => setScenario(e.target.value)}
        rows={2}
        placeholder={t('skill.scenarioPlaceholder')}
        className={textareaClass}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey))
            void run()
        }}
      />
      <div className="am-actions mt-3">
        <Button variant="primary" disabled={busy || !scenario.trim()} onClick={() => void run()}>
          {t('skill.match')}
        </Button>
        <span className="am-note am-faint">{t('skill.matchOnly')}</span>
      </div>

      {matches !== null && (
        <div className="mt-2 space-y-1.5">
          {matches.length === 0 && <p className="am-copy am-faint">{t('skill.noMatch')}</p>}
          {matches.map((m) => (
            <div
              key={m.skill.id}
              className="rounded-control border hairline bg-ink-850 px-2.5 py-1.5"
            >
              <div className="flex items-center gap-1.5">
                <span className="min-w-0 flex-1 truncate am-copy font-medium text-ink-100">
                  {m.skill.name}
                </span>
                <Badge tone="accent">{m.score.toFixed(2)}</Badge>
              </div>
              <p className="mt-0.5 am-note leading-relaxed am-faint">{m.reason}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// Export and import go through the clipboard rather than the filesystem: the
// app has no file dialog of its own, and a bundle is small enough to paste into
// a gist, a pull request or a chat window.
async function exportBundle(toast: (tone: 'ok' | 'error', text: string) => void) {
  try {
    const json = await skillApi.exportJson([])
    await navigator.clipboard.writeText(json)
    toast('ok', tr('skill.exported'))
  } catch (e) {
    toast('error', errText(e))
  }
}

async function importBundle(
  toast: (tone: 'ok' | 'error', text: string) => void,
  reload: () => Promise<void>,
) {
  try {
    const text = await navigator.clipboard.readText()
    if (!text.trim()) {
      toast('error', tr('skill.clipboardEmpty'))
      return
    }
    const res = await skillApi.importJson(text)
    if (res.skipped.length > 0) {
      // Naming what was refused is the difference between a fixable file and a
      // mystery. The count alone would say nothing about which skill to fix.
      toast(
        'error',
        tr('skill.importedSome', {
          n: res.imported,
          skipped: res.skipped.length,
          first: res.skipped[0],
        }),
      )
    } else {
      toast(
        'ok',
        res.imported === 1 ? tr('skill.importedOne') : tr('skill.imported', { n: res.imported }),
      )
    }
    await reload()
  } catch (e) {
    toast('error', errText(e))
  }
}
