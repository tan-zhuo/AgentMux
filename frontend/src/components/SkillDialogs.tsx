import './editorForms.css'
import { AlertTriangle, Check, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errText, skills as skillApi } from '../lib/api'
import type { Skill, SkillScope, SkillStep, SkillVersion, ToolMeta } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useDialogs, type Dialog } from '../store/useDialogs'
import { useFmt, useT } from '../store/useI18n'
import { Badge, Button, Field, Modal, inputClass, textareaClass } from './ui'

const blank: Partial<Skill> = {
  name: '',
  description: '',
  trigger: '',
  scope: 'global',
  projectIds: [],
  agentTypes: [],
  steps: [{ order: 1, description: '', recommendedTools: [], notes: '' }],
  constraints: [],
  examples: { success: '', failure: '' },
}

/**
 * The skill editor.
 *
 * The trigger gets the most space and the plainest label, because it is what a
 * situation is actually matched against — a skill with perfect steps and a
 * vague trigger will never be found, and nothing else in the interface would
 * explain why.
 */
export function SkillDialog({ held }: { held: NonNullable<Dialog> }) {
  // The descriptor this sheet was opened with — not the store's, which is
  // already null while the sheet plays its exit.
  const dialog = held
  const close = useDialogs((s) => s.close)
  const toast = useAppStore((s) => s.toast)
  const projects = useAppStore((s) => s.snapshot.projects)
  const t = useT()

  const existing = dialog?.kind === 'skill' ? dialog.skill : undefined
  const [form, setForm] = useState<Partial<Skill>>(existing ?? blank)
  // Keep separators while typing. Splitting on each keystroke discards a
  // trailing comma or newline before the next item can be entered.
  const [agentTypes, setAgentTypes] = useState((form.agentTypes ?? []).join(', '))
  const [constraints, setConstraints] = useState((form.constraints ?? []).join('\n'))
  const [note, setNote] = useState('')
  const [tools, setTools] = useState<ToolMeta[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void skillApi
      .tools()
      .then((list) => setTools(list ?? []))
      .catch(() => setTools([]))
  }, [])

  const set = <K extends keyof Skill>(k: K, v: Skill[K]) => setForm((f) => ({ ...f, [k]: v }))
  const steps = form.steps ?? []

  const setStep = (i: number, patch: Partial<SkillStep>) =>
    set(
      'steps',
      steps.map((s, j) => (j === i ? { ...s, ...patch } : s)),
    )

  return (
    <Modal
      title={existing ? t('skillDialog.edit', { name: existing.name }) : t('skill.new')}
      onClose={close}
      wide
      footer={
        <>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={saving}
            onClick={async () => {
              setSaving(true)
              try {
                const data = {
                  ...form,
                  agentTypes: agentTypes
                    .split(/[,，]/)
                    .map((value) => value.trim())
                    .filter(Boolean),
                  constraints: constraints
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean),
                  steps: steps.map((step, i) => ({ ...step, order: i + 1 })),
                }
                if (existing) {
                  await skillApi.update(
                    { ...existing, ...data } as Skill,
                    note || t('skillDialog.edited'),
                  )
                  toast('ok', t('skillDialog.updated'))
                } else {
                  await skillApi.create(data)
                  toast('ok', t('skillDialog.created'))
                }
                close()
              } catch (e) {
                toast('error', errText(e))
              } finally {
                setSaving(false)
              }
            }}
          >
            {saving
              ? t('common.saving')
              : existing
                ? t('skillDialog.saveVersion')
                : t('skillDialog.create')}
          </Button>
        </>
      }
    >
      <div className="am-editor">
        <div className="am-edit-pair">
          <Field label={t('skillDialog.name')}>
            <input
              autoFocus
              className={inputClass}
              value={form.name ?? ''}
              onChange={(e) => set('name', e.target.value)}
              placeholder={t('skillDialog.name.placeholder')}
            />
          </Field>
          <Field label={t('skillDialog.scope')}>
            <select
              className={inputClass}
              value={form.scope ?? 'global'}
              onChange={(e) => set('scope', e.target.value as SkillScope)}
            >
              <option value="global">{t('skillDialog.scope.global')}</option>
              <option value="project">{t('skillDialog.scope.project')}</option>
              <option value="agent_type">{t('skillDialog.scope.agentType')}</option>
            </select>
          </Field>
        </div>

        {form.scope === 'project' && (
          <fieldset className="min-w-0">
            <legend className="am-edit-title mb-2">{t('skillDialog.projects')}</legend>
            <div className="am-edit-row">
              {projects.map((p) => {
                const on = (form.projectIds ?? []).includes(p.id)
                return (
                  <button
                    key={p.id}
                    className="am-edit-tool"
                    aria-pressed={on}
                    onClick={() =>
                      set(
                        'projectIds',
                        on
                          ? (form.projectIds ?? []).filter((id) => id !== p.id)
                          : [...(form.projectIds ?? []), p.id],
                      )
                    }
                  >
                    {on && <Check size={15} />}
                    {p.name}
                  </button>
                )
              })}
              {projects.length === 0 && (
                <span className="am-edit-note">{t('skillDialog.noProjects')}</span>
              )}
            </div>
            <p className="am-edit-note mt-2">{t('skillDialog.projects.hint')}</p>
          </fieldset>
        )}

        {form.scope === 'agent_type' && (
          <Field label={t('skillDialog.scope.agentType')} hint={t('skillDialog.agentTypes.hint')}>
            <input
              className={inputClass}
              value={agentTypes}
              onChange={(e) => setAgentTypes(e.target.value)}
            />
          </Field>
        )}

        <Field label={t('skillDialog.trigger')} hint={t('skillDialog.trigger.hint')}>
          <textarea
            rows={2}
            className={textareaClass}
            value={form.trigger ?? ''}
            onChange={(e) => set('trigger', e.target.value)}
            placeholder={t('skillDialog.trigger.placeholder')}
          />
        </Field>

        <Field label={t('skillDialog.description')} hint={t('skillDialog.description.hint')}>
          <input
            className={inputClass}
            value={form.description ?? ''}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>

        <div>
          <h3 className="am-edit-title">{t('skillDialog.steps')}</h3>
          {tools.length > 0 && <p className="mt-1 am-edit-note">{t('skillDialog.toolsNote')}</p>}
          <div className="space-y-3 mt-3">
            {steps.map((s, i) => (
              <div key={i} className="am-edit-card am-edit-step">
                <div className="am-edit-row">
                  <span className="am-edit-title">
                    {t('skillDialog.steps')} {i + 1}
                  </span>
                  <Button
                    className="ml-auto"
                    variant="subtle"
                    title={t('common.delete')}
                    onClick={() =>
                      set(
                        'steps',
                        steps.filter((_, j) => j !== i),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </Button>
                </div>
                <textarea
                  rows={2}
                  className={textareaClass}
                  aria-label={`${t('skillDialog.steps')} ${i + 1}`}
                  value={s.description}
                  onChange={(e) => setStep(i, { description: e.target.value })}
                  placeholder={t('skillDialog.step.placeholder')}
                />
                {tools.length > 0 && (
                  <details>
                    <summary>
                      {t('skillDialog.tools')} · {s.recommendedTools.length}
                    </summary>
                    <div className="am-edit-row">
                      {tools.map((tool) => {
                        const on = s.recommendedTools.includes(tool.name)
                        return (
                          <button
                            key={tool.name}
                            className="am-edit-tool font-mono"
                            aria-pressed={on}
                            data-risk={tool.risk}
                            title={t('skillDialog.tool.title', {
                              description: tool.description,
                              risk: tool.risk,
                            })}
                            onClick={() =>
                              setStep(i, {
                                recommendedTools: on
                                  ? s.recommendedTools.filter((n) => n !== tool.name)
                                  : [...s.recommendedTools, tool.name],
                              })
                            }
                          >
                            {on && <Check size={15} />}
                            {tool.risk === 'destructive' && <AlertTriangle size={15} />}
                            {tool.name}
                          </button>
                        )
                      })}
                    </div>
                  </details>
                )}
              </div>
            ))}
          </div>
          <Button
            className="mt-3"
            onClick={() =>
              set('steps', [
                ...steps,
                { order: steps.length + 1, description: '', recommendedTools: [], notes: '' },
              ])
            }
          >
            <Plus size={16} /> {t('skillDialog.addStep')}
          </Button>
        </div>

        <Field label={t('skillDialog.constraints')} hint={t('skillDialog.constraints.hint')}>
          <textarea
            rows={2}
            className={textareaClass}
            value={constraints}
            onChange={(e) => setConstraints(e.target.value)}
            placeholder={t('skillDialog.constraints.placeholder')}
          />
        </Field>

        {existing && (
          <Field label={t('skillDialog.changed')} hint={t('skillDialog.changed.hint')}>
            <input
              className={inputClass}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('skillDialog.changed.placeholder')}
            />
          </Field>
        )}
      </div>
    </Modal>
  )
}

/** The version history of one skill, with a way back to any of it. */
export function SkillHistoryDialog({ held }: { held: NonNullable<Dialog> }) {
  // The descriptor this sheet was opened with — not the store's, which is
  // already null while the sheet plays its exit.
  const dialog = held
  const close = useDialogs((s) => s.close)
  const toast = useAppStore((s) => s.toast)
  const t = useT()
  const fmt = useFmt()
  const skill = dialog?.kind === 'skillHistory' ? dialog.skill : undefined

  const [versions, setVersions] = useState<SkillVersion[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!skill) return
    void skillApi
      .versions(skill.id)
      .then(setVersions)
      .catch((e) => toast('error', errText(e)))
  }, [skill, toast])

  if (!skill) return null

  return (
    <Modal
      title={t('skillHistory.title', { name: skill.name })}
      onClose={close}
      wide
      footer={<Button onClick={close}>{t('common.close')}</Button>}
    >
      <div className="am-editor">
        {versions.length === 0 && <p className="am-edit-note">{t('skillHistory.empty')}</p>}
        {versions.map((v) => (
          <div key={v.id} className="am-edit-card">
            <div className="am-edit-row">
              <span className="font-medium text-ink-100">v{v.version}</span>
              <Badge>{v.changedBy}</Badge>
              <span className="shrink-0 am-edit-note">{fmt.dateTime(v.createdAt)}</span>
              <Button
                className="ml-auto"
                disabled={busy || v.version === skill.version}
                title={
                  v.version === skill.version
                    ? t('skillHistory.current')
                    : t('skillHistory.restore.title')
                }
                onClick={async () => {
                  setBusy(true)
                  try {
                    await skillApi.rollback(skill.id, v.version)
                    toast('ok', t('skillHistory.rolledBack', { version: v.version }))
                    close()
                  } catch (e) {
                    toast('error', errText(e))
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                <RotateCcw size={17} /> {t('skillHistory.restore')}
              </Button>
            </div>
            {v.note && <p className="am-edit-title my-2">{v.note}</p>}
            <p className="mt-2">{v.snapshot.trigger}</p>
            <ol className="mt-3 space-y-2">
              {v.snapshot.steps.map((s) => (
                <li key={s.order} className="am-edit-note">
                  {s.order}. {s.description}
                </li>
              ))}
            </ol>
          </div>
        ))}
        <p className="am-edit-note">{t('skillHistory.note')}</p>
      </div>
    </Modal>
  )
}
