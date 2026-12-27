import clsx from 'clsx'
import { FileCode2, FileWarning, FolderOpen, LoaderCircle, RotateCcw, Save } from 'lucide-react'
import type * as Monaco from 'monaco-editor'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, files as filesApi } from '../lib/api'
import type { Theme } from '../lib/themes'
import type { FileContent } from '../lib/types'
import { useAppStore, type Tab } from '../store/useAppStore'
import { confirmAction } from '../store/useConfirm'
import { t as tr, useT } from '../store/useI18n'
import { useTheme } from '../store/useTheme'
import './fileViews.css'

/** The lazily-loaded editor module. Monaco is four megabytes of JavaScript; it
 *  is fetched the first time a file is opened rather than at startup, so the
 *  app still comes up in a blink for people who never edit anything. */
type EditorModule = typeof import('../lib/monaco')

// Monaco paints its own surface. Read the pane's resolved ink ramp so that
// it follows the workspace even when the terminal has a custom palette.
function editorTheme(theme: Theme, host: HTMLElement) {
  const style = getComputedStyle(host)
  const colors = { ...theme.colors }
  for (const key of Object.keys(colors) as (keyof typeof colors)[]) {
    const value = style.getPropertyValue('--color-' + key).trim()
    if (/^#[0-9a-f]{6}$/i.test(value)) colors[key] = value
  }
  colors['ink-600'] = colors['ink-500']
  const terminal = { ...theme.terminal, blue: colors.accent, green: colors.ok, yellow: colors.warn }
  return { ...theme, colors, terminal }
}

/**
 * A remote file open in the VS Code editor core.
 *
 * The file is read over the same SFTP connection the browser uses, edited
 * locally, and written back atomically. Saving checks the modification time
 * first: an agent working in the same directory is a normal thing here, and
 * silently overwriting its change would be the worst kind of data loss —
 * the invisible kind.
 */
export function EditorPane({ tab, active }: { tab: Tab; active: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
  const modelRef = useRef<Monaco.editor.ITextModel | null>(null)
  /** The last version known to be on the server; the baseline for "dirty". */
  const savedRef = useRef<FileContent | null>(null)
  /** Monaco's version id at the last save. Comparing ids is how you ask "has
   *  this changed" in constant time — comparing the document text on every
   *  keystroke would mean copying the whole file out of the model to answer a
   *  yes/no question, which on a large file is felt as lag while typing. */
  const savedVersionRef = useRef(0)
  const writing = useRef(false)
  const browser = useAppStore(s => s.tabs.find(other =>
    other.kind === 'files' && other.serverId === tab.serverId && other.workspaceId === tab.workspaceId)?.id)

  const theme = useTheme((s) => s.theme)
  const toast = useAppStore((s) => s.toast)
  const setTabState = useAppStore((s) => s.setTabState)
  const t = useT()

  const [mod, setMod] = useState<EditorModule | null>(null)
  const [file, setFile] = useState<FileContent | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [lines, setLines] = useState(0)

  const ready = !!mod && !!file
  const path = tab.command ?? ''
  const name = baseName(path)

  const save = useCallback(async () => {
    const model = modelRef.current
    const saved = savedRef.current
    if (!model || !saved || writing.current || reloading || model.getAlternativeVersionId() === savedVersionRef.current) return
    writing.current = true
    setSaving(true)
    const write = async (expected: number) => {
      // The user can keep typing during the request. Only the version that
      // was actually sent to the host becomes the new saved baseline.
      const version = model.getAlternativeVersionId()
      const written = await filesApi.write(tab.serverId, saved.path, model.getValue(), expected, saved.crlf)
      if (modelRef.current !== model) return
      savedRef.current = written
      savedVersionRef.current = version
      setFile(written)
      setDirty(model.getAlternativeVersionId() !== version)
    }
    try {
      await write(saved.modTime)
      if (modelRef.current !== model) return
      toast('ok', t('editor.saved', { name: baseName(saved.path) }))
    } catch (e) {
      if (modelRef.current !== model) return
      const msg = errText(e)
      // A conflict is not a failure to write, it is a decision to make.
      if (!msg.includes('changed on the server')) {
        toast('error', msg)
        return
      }
      const overwrite = await confirmAction({
        title: t('editor.conflict.title', { name: baseName(saved.path) }),
        message: t('editor.conflict.message'),
        points: [t('editor.conflict.save'), t('editor.conflict.reload')],
        tone: 'warning',
        confirmLabel: t('editor.conflict.overwrite'),
        cancelLabel: t('editor.conflict.keepEditing'),
      })
      if (!overwrite || modelRef.current !== model) return
      try {
        // modTime 0 skips the check on the way back down.
        await write(0)
        toast('warn', t('editor.overwrote', { name: baseName(saved.path) }))
      } catch (e2) {
        toast('error', errText(e2))
      }
    } finally {
      writing.current = false
      setSaving(false)
    }
  }, [tab.serverId, toast, t, reloading])

  // The save closure changes as state does, so the keybinding reads it from a
  // ref rather than being torn down and rebuilt on every render.
  const saveRef = useRef(save)
  saveRef.current = save

  // A retry starts a fresh initial open. Once mounted, the editor and its
  // model live for this tab's lifetime. Saving, reloading and switching tabs
  // never take the initialization path or replace an unsaved buffer.
  useEffect(() => {
    if (!hostRef.current) return
    const host = hostRef.current
    let cancelled = false
    let observer: ResizeObserver | undefined

    function dispose() {
      observer?.disconnect()
      editorRef.current?.dispose()
      modelRef.current?.dispose()
      editorRef.current = null
      modelRef.current = null
      savedRef.current = null
      // An exception in Monaco's constructor can leave partial markup.
      host.replaceChildren()
    }

    async function open() {
      if (cancelled) return
      setFile(null)
      setError(null)
      setTabState(tab.id, { status: 'opening', error: undefined })
      try {
        const [module, initial] = await Promise.all([
          import('../lib/monaco'),
          filesApi.read(tab.serverId, path),
        ])
        if (cancelled) return
        const { monaco } = module
        const model = monaco.editor.createModel(initial.content, module.languageFor(initial.path))
        modelRef.current = model
        const editor = monaco.editor.create(host, {
          model,
          theme: module.defineTheme(editorTheme(useTheme.getState().theme, host)),
          automaticLayout: true,
          fontFamily:
            "'JetBrains Mono', 'Cascadia Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          fontSize: host.closest('.phone-root') ? 16 : 14,
          lineHeight: 22,
          lineNumbersMinChars: 3,
          minimap: { enabled: true, renderCharacters: false },
          scrollBeyondLastLine: false,
          renderWhitespace: 'selection',
          smoothScrolling: true,
          tabSize: 2,
          detectIndentation: true,
          bracketPairColorization: { enabled: true },
          padding: { top: 8, bottom: 8 },
          scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
        })
        editorRef.current = editor
        let narrow: boolean | undefined
        observer = new ResizeObserver(([entry]) => {
          const width = entry.contentRect.width
          if (cancelled || !width || narrow === (width < 640)) return
          narrow = width < 640
          editor.updateOptions({
            minimap: { enabled: !narrow },
            wordWrap: narrow ? 'on' : 'off',
            folding: !narrow,
            glyphMargin: !narrow,
          })
        })
        observer.observe(host)
        editor.addAction({
          id: 'agentmux.save',
          label: tr('editor.saveAction'),
          keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
          run: () => void saveRef.current(),
        })
        savedRef.current = initial
        savedVersionRef.current = model.getAlternativeVersionId()
        // The model owns this listener until dispose(). Undoing back to the
        // saved version restores the clean state, including after a retry.
        model.onDidChangeContent(() => {
          setDirty(model.getAlternativeVersionId() !== savedVersionRef.current)
          setLines(model.getLineCount())
        })
        setLines(model.getLineCount())
        setMod(module)
        setFile(initial)
        setTabState(tab.id, { status: 'open', error: undefined })
      } catch (e) {
        if (cancelled) return
        dispose()
        const message = errText(e)
        setError(message)
        setTabState(tab.id, { status: 'error', error: message })
      }
    }

    // Skip requests for a tab removed in the same commit.
    queueMicrotask(() => void open())
    return () => {
      cancelled = true
      dispose()
    }
  }, [attempt, path, tab.id, tab.serverId, setTabState])

  useEffect(() => {
    if (mod && editorRef.current && hostRef.current) {
      mod.monaco.editor.setTheme(mod.defineTheme(editorTheme(theme, hostRef.current)))
    }
  }, [mod, theme])

  // Background tabs stay in the DOM at full size, just hidden, so Monaco's
  // resize observer never fires for them. Measuring once on the way to the
  // front covers the case where the window was resized while this tab was
  // behind another one.
  useEffect(() => {
    if (!active || !ready || !editorRef.current) return
    editorRef.current.layout()
    if (!hostRef.current?.closest('.phone-root')) editorRef.current.focus()
  }, [active, ready])

  // The tab title carries the dirty mark, so an unsaved file is visible even
  // when its tab is in the background — and the flag lets closeTab ask before
  // throwing the edits away.
  useEffect(() => {
    setTabState(tab.id, { title: dirty ? `${name} •` : name, dirty })
  }, [dirty, name, tab.id, setTabState])

  async function reload() {
    if (dirty) {
      const ok = await confirmAction({
        title: t('editor.discard.title', { name }),
        message: t('editor.discard.message'),
        tone: 'warning',
        confirmLabel: t('editor.discard.confirm'),
      })
      if (!ok) return
    }
    const model = modelRef.current
    if (!model || writing.current || reloading) return
    setReloading(true)
    editorRef.current?.updateOptions({ readOnly: true })
    try {
      const fresh = await filesApi.read(tab.serverId, path)
      if (model !== modelRef.current) return
      savedRef.current = fresh
      model.setValue(fresh.content)
      savedVersionRef.current = model.getAlternativeVersionId()
      setFile(fresh)
      setDirty(false)
    } catch (e) {
      toast('error', errText(e))
    } finally {
      editorRef.current?.updateOptions({ readOnly: false })
      setReloading(false)
    }
  }

  return (
    <div className="fv-view fv-editor">
      <div className="fv-titlebar">
        {browser ? (
          <button className="fv-icon fv-folder" title={t('phone.files')} aria-label={t('phone.files')}
            onClick={() => useAppStore.getState().setActiveTab(browser)}><FolderOpen size={19} /></button>
        ) : <span className="fv-glyph" data-kind="source"><FileCode2 size={18} /></span>}
        <div className="fv-name">
          <strong className="truncate">{dirty && <span className="fv-warning">● </span>}{name}</strong>
          <small className="truncate" title={path}>{path}</small>
        </div>
        {ready && <>
          <button className="fv-btn fv-reload" disabled={saving || reloading} onClick={() => void reload()}
            aria-label={t('editor.reload')} title={t('editor.reload.title')}>
            <RotateCcw size={16} className={reloading ? 'animate-spin' : undefined} /><span>{t('editor.reload')}</span>
          </button>
          <button className="fv-btn fv-primary" disabled={!dirty || saving || reloading}
            onClick={() => void save()} title={t('editor.save.title')}>
            <Save size={16} /> {saving ? t('common.saving') : t('common.save')}
          </button>
        </>}
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={hostRef} className={clsx('h-full w-full', !ready && 'invisible')} />
        {!ready && <div className="fv-editor-placeholder">
          {error !== null ? (
            <section>
              <div role="alert">
                <FileWarning size={27} aria-hidden />
                <strong>{t('editor.cannotOpen', { name })}</strong>
                {error && <p>{error}</p>}
              </div>
              <button className="fv-btn fv-primary" onClick={() => setAttempt(n => n + 1)}>
                <RotateCcw size={16} /> {t('common.retry')}
              </button>
            </section>
          ) : (
            <section role="status">
              <LoaderCircle className="animate-spin" size={25} aria-hidden />
              <span>{t('editor.opening', { name })}</span>
            </section>
          )}
        </div>}
      </div>
      {ready && <footer className="fv-editor-info">
        <span className="min-w-0 flex-1 truncate">{mod.languageFor(path)}</span>
        <span>{t('editor.lines', { n: lines })}</span>
        <span>{file.crlf ? 'CRLF' : 'LF'}</span>
        <code>{file.mode}</code>
      </footer>}
    </div>
  )
}

function baseName(p: string): string {
  return p.split('/').filter(Boolean).pop() ?? p
}
