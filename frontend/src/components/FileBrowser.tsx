import { Dialogs } from '@wailsio/runtime'
import clsx from 'clsx'
import {
  ArrowUp,
  Boxes,
  ChevronRight,
  ClipboardCopy,
  CornerUpLeft,
  Download,
  Ellipsis,
  File as FileIcon,
  FileCode2,
  Folder,
  FolderPlus,
  Home,
  Link2,
  Pencil,
  RefreshCw,
  Rocket,
  Search,
  TerminalSquare,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { errText, files as filesApi, on, tree as treeApi, windows as windowsApi } from '../lib/api'
import { copyText } from '../lib/clipboard'
import type { MsgKey, TFunc } from '../lib/i18n'
import type { FileEntry, Listing, QuickLaunch, SearchHit, Transfer } from '../lib/types'
import { useTouchDevice } from '../lib/useCompact'
import { useAppStore, type Tab } from '../store/useAppStore'
import { confirmAction } from '../store/useConfirm'
import { anchorBelow, openContextMenu, separator, type MenuAnchor } from '../store/useContextMenu'
import { useFmt, useT } from '../store/useI18n'
import { AgentPicker, LaunchHere } from './LaunchHere'
import { Button, Empty, iconButtonClass, inputClass } from './ui'

function bytes(n: number): string {
  if (!n) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1)
  const v = n / Math.pow(1024, i)
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

const transferStatusKey: Record<string, MsgKey> = {
  done: 'files.transfer.done',
  error: 'files.transfer.error',
  cancelled: 'files.transfer.cancelled',
  running: 'files.transfer.running',
}

/** A transfer's state in words; an unknown one is shown as it arrived. */
function transferStatus(t: TFunc, status: string): string {
  const key = transferStatusKey[status]
  return key ? t(key) : status
}

/** Quotes a path for a /bin/sh command line on the host. */
function shellQuote(p: string): string {
  return `'${p.replaceAll("'", `'\\''`)}'`
}

/** Splits a POSIX path into clickable breadcrumb segments. */
function crumbs(p: string): Array<{ label: string; path: string }> {
  const parts = p.split('/').filter(Boolean)
  const out = [{ label: '/', path: '/' }]
  let acc = ''
  for (const part of parts) {
    acc += '/' + part
    out.push({ label: part, path: acc })
  }
  return out
}

/**
 * File browser for one host, remote or this computer.
 *
 * It lives in the centre area rather than the side panel because a file manager
 * needs width: a path, a name, a size and a time do not fit in 384 pixels
 * without truncating the only column that matters.
 */
export function FileBrowser({ tab }: { tab: Tab }) {
  const toast = useAppStore((s) => s.toast)
  const setTabState = useAppStore((s) => s.setTabState)
  const t = useT()
  const fmt = useFmt()
  // The row buttons show on hover, which a finger cannot do; on a touch screen
  // each row has one button that opens its menu instead.
  const touch = useTouchDevice()

  const [listing, setListing] = useState<Listing | null>(null)
  const [cwd, setCwd] = useState(tab.command ?? '')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string>('')
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [newDir, setNewDir] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ path: string; name: string } | null>(null)
  // The search box: null closed, otherwise its text. Typing narrows the
  // current directory instantly; Enter asks the host to look underneath it.
  const [query, setQuery] = useState<string | null>(null)
  const [deep, setDeep] = useState<{
    q: string
    hits: SearchHit[]
    truncated: boolean
    busy: boolean
  } | null>(null)
  // Set when the rocket on a row is clicked or a folder's menu asks to run an
  // agent: the picker targets that folder instead of the one currently open, and
  // opens where the pointer already is.
  const [launch, setLaunch] = useState<{ dir: string; x: number; y: number } | null>(null)
  // On this computer there is nothing to transfer: the file is already here, and
  // copying it to another local path is a file manager's job. Both flavours of
  // this computer — the POSIX one and the native Windows one — are "here".
  const isLocalHost = useAppStore((s) => {
    const kind = s.snapshot.servers.find((x) => x.id === tab.serverId)?.kind
    return kind === 'local' || kind === 'localwin'
  })

  const openTab = useAppStore((s) => s.openTab)
  const detached = useAppStore((s) => s.detached)

  /** Attach to the session the launcher just started. */
  function openAgentTab(result: QuickLaunch) {
    const { session, name: title, agentId, workspaceId } = result
    setLaunch(null)
    if (detached) {
      // This window shows one tab and has no strip to add another to, so the
      // new session gets a window of its own.
      void windowsApi
        .detach(
          {
            title,
            kind: 'agent',
            serverId: tab.serverId,
            workspaceId,
            agentId,
            tmuxSession: session,
            command: '',
            shellId: '',
          },
          Math.round(window.screenX + 60),
          Math.round(window.screenY + 60),
          1000,
          680,
        )
        .catch((e) => toast('error', errText(e)))
      return
    }
    openTab({
      title,
      kind: 'agent',
      serverId: tab.serverId,
      workspaceId,
      agentId,
      tmuxSession: session,
    })
  }

  /** Open a file in the editor. A detached window has no tab strip, so the file
   *  gets a window of its own there instead. */
  function openEditor(entry: FileEntry) {
    const spec = {
      title: entry.name,
      kind: 'editor' as const,
      serverId: tab.serverId,
      workspaceId: tab.workspaceId,
      agentId: '',
      tmuxSession: '',
      command: entry.path,
    }
    if (detached) {
      void windowsApi
        .detach(
          { ...spec, shellId: '' },
          Math.round(window.screenX + 60),
          Math.round(window.screenY + 60),
          1000,
          680,
        )
        .catch((e) => toast('error', errText(e)))
      return
    }
    openTab(spec)
  }

  const load = useCallback(
    async (dir: string) => {
      setLoading(true)
      // Arriving somewhere is leaving the search: results pointed here, and a
      // filter from the old directory has nothing to say about the new one.
      setDeep(null)
      setQuery((q) => (q === null ? null : ''))
      try {
        const l = await filesApi.list(tab.serverId, dir)
        setListing(l)
        setCwd(l.path)
        setError('')
        // Remember where we were so the tab title and a later reopen make sense.
        setTabState(tab.id, { command: l.path, title: l.path.split('/').pop() || l.path })
      } catch (e) {
        setError(errText(e))
      } finally {
        setLoading(false)
      }
    },
    [tab.serverId, tab.id, setTabState],
  )

  /** Asks the host to look for the query everywhere under this directory. */
  async function deepSearch() {
    const q = (query ?? '').trim()
    if (!q) return
    setDeep({ q, hits: [], truncated: false, busy: true })
    try {
      const res = await filesApi.search(tab.serverId, cwd, q)
      setDeep({ q, hits: res.hits ?? [], truncated: res.truncated, busy: false })
    } catch (e) {
      setDeep(null)
      toast('error', errText(e))
    }
  }

  function closeSearch() {
    setQuery(null)
    setDeep(null)
  }

  useEffect(() => {
    void load(tab.command ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.serverId])

  useEffect(() => {
    let cancelled = false
    filesApi
      .transfers()
      .then((t) => !cancelled && setTransfers(t))
      .catch(() => {})
    const off = on<Transfer>('transfer:update', (t) => {
      setTransfers((list) => {
        const i = list.findIndex((x) => x.id === t.id)
        if (i === -1) return [t, ...list]
        const copy = [...list]
        copy[i] = t
        return copy
      })
    })
    return () => {
      cancelled = true
      off()
    }
  }, [])

  const entries = listing?.entries ?? []
  // The box filters what is on screen as it is typed; folders surface first
  // because finding one is the usual reason for typing at all.
  const filter = (query ?? '').trim().toLowerCase()
  const shown = filter
    ? entries.filter((e) => e.name.toLowerCase().includes(filter))
    : entries
  const active = transfers.filter((t) => t.status === 'running')

  async function upload() {
    try {
      const picked = await Dialogs.OpenFile({
        Title: t('files.uploadTo', { path: cwd }),
        AllowsMultipleSelection: true,
        CanChooseFiles: true,
      })
      const list = Array.isArray(picked) ? picked : picked ? [picked] : []
      for (const local of list) {
        await filesApi.upload(tab.serverId, local, cwd)
      }
      if (list.length) toast('info', t('files.uploading', { n: list.length, path: cwd }))
    } catch (e) {
      toast('error', errText(e))
    }
  }

  async function download(entry: FileEntry) {
    try {
      const local = await Dialogs.SaveFile({
        Title: t('files.saveAs', { name: entry.name }),
        Filename: entry.name,
      })
      if (!local) return
      await filesApi.download(tab.serverId, entry.path, local)
      toast('info', t('files.downloading', { name: entry.name }))
    } catch (e) {
      toast('error', errText(e))
    }
  }

  /** Creates the folder named in the new-folder bar. */
  async function createDir() {
    const name = (newDir ?? '').trim()
    if (!name) return
    try {
      await filesApi.mkdir(tab.serverId, `${cwd}/${name}`)
      setNewDir(null)
      await load(cwd)
    } catch (e) {
      toast('error', errText(e))
    }
  }

  /**
   * Registers a folder as a project with a workspace in it.
   *
   * The two dialogs ask for what is already on screen — the name is the folder,
   * the path is the path, the server is the one being browsed — so the honest
   * amount of typing here is none. Adding the same folder twice selects what is
   * already there instead of duplicating it, and a folder whose name matches an
   * existing project joins that project rather than standing up a rival copy,
   * which is what the same checkout on a second host should do.
   */
  async function addAsProject(path: string) {
    const { snapshot, refreshSnapshot, select } = useAppStore.getState()
    const name = path.split('/').filter(Boolean).pop() || path
    const already = snapshot.workspaces.find(
      (w) => w.serverId === tab.serverId && w.remotePath === path,
    )
    if (already) {
      select({ kind: 'workspace', id: already.id })
      toast('info', t('files.alreadyProject', { name: already.name }))
      return
    }
    try {
      const twin = snapshot.projects.find((p) => p.name === name)
      const project =
        twin ??
        (await treeApi.saveProject({
          id: '',
          name,
          description: '',
          folderId: null,
          sort: 0,
          createdAt: 0,
        }))
      const ws = await treeApi.saveWorkspace({
        id: '',
        projectId: project.id,
        serverId: tab.serverId,
        name,
        remotePath: path,
        defaultTmuxSession: '',
        defaultAgentCommand: '',
        env: {},
        sort: 0,
      })
      await refreshSnapshot()
      select({ kind: 'workspace', id: ws.id })
      toast(
        'ok',
        twin
          ? t('files.joinedProject', { name, project: project.name })
          : t('files.newProject', { name }),
      )
    } catch (e) {
      toast('error', errText(e))
    }
  }

  /**
   * Applies the inline rename, which only Enter does.
   *
   * Escape and clicking away abandon it instead: a rename is a change to a file
   * an agent may be working in, and a stray click somewhere else is not somebody
   * asking for it. Typed-and-discarded says so, because silence there reads as
   * having been saved.
   */
  async function commitRename() {
    if (!renaming) return
    const name = renaming.name.trim()
    if (!name || name === renaming.path.split('/').pop()) {
      setRenaming(null)
      return
    }
    try {
      await filesApi.rename(tab.serverId, renaming.path, `${cwd}/${name}`)
      setRenaming(null)
      await load(cwd)
    } catch (e) {
      // Left open with the name still in it, so it can be corrected.
      toast('error', errText(e))
    }
  }

  function cancelRename() {
    if (!renaming) return
    if (renaming.name.trim() !== renaming.path.split('/').pop()) {
      toast('info', t('files.notRenamed', { name: renaming.path.split('/').pop() ?? '' }))
    }
    setRenaming(null)
  }

  async function remove(entry: FileEntry) {
    const isDir = entry.isDir
    const ok = await confirmAction({
      title: t('files.delete.title', { name: entry.name }),
      message: isDir ? t('files.delete.dirMessage') : t('files.delete.fileMessage'),
      points: [t('files.delete.onServer', { path: entry.path }), t('files.delete.noUndo')],
      confirmLabel: isDir ? t('files.deleteDir') : t('files.deleteFile'),
      requireText: isDir ? entry.name : undefined,
    })
    if (!ok) return
    try {
      await filesApi.remove(tab.serverId, entry.path, entry.isDir)
      await load(cwd)
    } catch (e) {
      toast('error', errText(e))
    }
  }

  return (
    <div className="flex h-full w-full flex-col bg-ink-950">
      {/* Path + actions */}
      {/* The buttons here keep their size on touch and gain halos, which need
          the gap to open a little so a halo does not reach the next button;
          the crumbs, being plain text, simply grow to the touch height. */}
      <div className="flex items-center gap-1.5 border-b hairline bg-ink-900 px-2.5 py-1.5 touch:gap-2.5">
        <Button
          size="sm"
          variant="subtle"
          tip={t('files.home')}
          onClick={() => void load('')}
        >
          <Home size={12} />
        </Button>
        <Button
          size="sm"
          variant="subtle"
          tip={t('files.up')}
          disabled={!listing?.parent}
          onClick={() => listing?.parent && void load(listing.parent)}
        >
          <ArrowUp size={12} />
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {crumbs(cwd).map((c, i) => (
            <span key={c.path} className="flex shrink-0 items-center">
              {i > 0 && <ChevronRight size={11} className="text-ink-600" />}
              <button
                onClick={() => void load(c.path)}
                className="flex h-[22px] items-center rounded-control px-1.5 font-mono text-[11px] text-ink-300 hover:bg-ink-800 hover:text-ink-100 touch:h-9 touch:px-2.5 touch:text-xs"
              >
                {c.label}
              </button>
            </span>
          ))}
        </div>
        <Button
          size="sm"
          variant="subtle"
          tip={t('files.search')}
          onClick={() => (query === null ? setQuery('') : closeSearch())}
        >
          <Search size={12} className={query !== null ? 'text-accent' : undefined} />
        </Button>
        <Button size="sm" variant="subtle" tip={t('files.newFolder')} onClick={() => setNewDir('')}>
          <FolderPlus size={12} />
        </Button>
        <Button
          size="sm"
          variant="subtle"
          tip={t('files.addAsProject.title', {
            name: cwd.split('/').filter(Boolean).pop() || cwd,
          })}
          onClick={() => void addAsProject(cwd)}
        >
          <Boxes size={12} />
        </Button>
        <Button size="sm" variant="subtle" tip={t('common.refresh')} onClick={() => void load(cwd)} disabled={loading}>
          <RefreshCw size={12} className={loading ? 'animate-spin' : undefined} />
        </Button>
        {!isLocalHost && (
          <Button size="sm" onClick={() => void upload()}>
            <Upload size={11} /> {t('files.upload')}
          </Button>
        )}
        <LaunchHere serverId={tab.serverId} dir={cwd} onLaunched={openAgentTab} />
      </div>

      {query !== null && (
        <div className="flex items-center gap-1.5 border-b hairline bg-ink-900 px-2.5 py-2">
          <Search size={12} className="shrink-0 text-ink-500" />
          <input
            autoFocus
            className={inputClass}
            value={query}
            placeholder={t('files.search.placeholder')}
            onChange={(e) => {
              setQuery(e.target.value)
              setDeep(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') closeSearch()
              if (e.key === 'Enter') void deepSearch()
            }}
          />
          <Button
            size="sm"
            variant="primary"
            disabled={!query.trim() || deep?.busy}
            onClick={() => void deepSearch()}
          >
            {deep?.busy ? t('files.search.searching') : t('files.search.deep')}
          </Button>
          <Button size="sm" tip={t('common.close')} onClick={closeSearch}>
            <X size={11} />
          </Button>
        </div>
      )}

      {newDir !== null && (
        <div className="flex gap-1.5 border-b hairline bg-ink-900 px-2.5 py-2">
          <input
            autoFocus
            className={inputClass}
            value={newDir}
            placeholder={t('files.newFolder.placeholder')}
            onChange={(e) => setNewDir(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setNewDir(null)
              if (e.key === 'Enter') void createDir()
            }}
          />
          <Button size="sm" variant="primary" onClick={() => void createDir()}>
            {t('files.create')}
          </Button>
          <Button size="sm" onClick={() => setNewDir(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      )}

      {/* Asking which agent to run belongs at the folder that was clicked, not
          in a bar above the listing that has to be found and then cancelled. */}
      {launch && (
        <AgentPicker
          key={`${tab.serverId}:${launch.dir}`}
          serverId={tab.serverId}
          dir={launch.dir}
          x={launch.x}
          y={launch.y}
          onClose={() => setLaunch(null)}
          onLaunched={openAgentTab}
        />
      )}

      {error && (
        <p className="border-b hairline px-3 py-2 text-[11px] leading-relaxed text-danger">{error}</p>
      )}

      {/* Listing — or, mid-search, what the host found underneath here. */}
      <div className="min-h-0 flex-1 overflow-auto">
        {deep && (
          <div>
            {deep.busy && (
              <p className="px-3 py-2 text-[11px] text-ink-400">{t('files.search.searching')}</p>
            )}
            {!deep.busy && deep.hits.length === 0 && (
              <Empty title={t('files.search.none', { q: deep.q })} hint={t('files.search.none.hint')} />
            )}
            {deep.hits.map((h) => {
              const base = cwd.replace(/\/+$/, '')
              const rel = h.path.startsWith(base + '/') ? h.path.slice(base.length + 1) : h.path
              return (
                <button
                  key={h.path}
                  onClick={() =>
                    h.dir
                      ? void load(h.path)
                      : openEditor({
                          name: h.path.split('/').pop() ?? h.path,
                          path: h.path,
                        } as FileEntry)
                  }
                  className="flex w-full items-center gap-2 border-b hairline px-3 py-1.5 text-left hover:bg-ink-900 touch:py-3"
                >
                  {h.dir ? (
                    <Folder size={13} className="shrink-0 text-accent" />
                  ) : (
                    <FileIcon size={13} className="shrink-0 text-ink-500" />
                  )}
                  <span className="min-w-0 truncate font-mono text-[11px] text-ink-200 touch:text-xs">{rel}</span>
                </button>
              )
            })}
            {!deep.busy && deep.truncated && (
              <p className="px-3 py-2 text-[11px] text-ink-500">{t('files.search.truncated')}</p>
            )}
          </div>
        )}
        {!deep && !error && entries.length === 0 && !loading && (
          <Empty title={t('files.empty')} hint={t('files.empty.hint')} />
        )}
        {!deep && !error && entries.length > 0 && filter !== '' && shown.length === 0 && (
          <Empty title={t('files.search.noMatch', { q: query ?? '' })} hint={t('files.search.noMatch.hint')} />
        )}
        {!deep && (
        // Below the compact width the date and mode columns go, and the table lays
        // out fixed, so a long name is cut short instead of pushing the end of the
        // row, more button and all, off the screen.
        <table className="w-full table-fixed text-xs md:table-auto touch:text-[13px]">
          <tbody>
            {shown.map((e) => {
              const isDir = e.isDir || e.targetIsDir
              // The row's menu: by right-click, or on a touch screen from the
              // more button at the end of the row.
              const openRowMenu = (ev: MenuAnchor) => {
                setSelected(e.path)
                // Where the menu was opened, so anything it opens in turn
                // appears in the same place rather than jumping.
                const at = { x: ev.clientX, y: ev.clientY }
                openContextMenu(ev, [
                  isDir
                    ? {
                        label: t('files.menu.open'),
                        icon: Folder,
                        onSelect: () => void load(e.path),
                      }
                    : {
                        label: t('files.menu.edit'),
                        icon: FileCode2,
                        onSelect: () => openEditor(e),
                      },
                  isDir || isLocalHost
                    ? {}
                    : {
                        label: t('files.menu.download'),
                        icon: Download,
                        onSelect: () => void download(e),
                      },
                  isDir
                    ? {
                        label: t('files.menu.runAgent'),
                        icon: Rocket,
                        onSelect: () => setLaunch({ dir: e.path, ...at }),
                      }
                    : {},
                  isDir
                    ? {
                        label: t('files.menu.addProject'),
                        icon: Boxes,
                        hint: t('files.menu.addProject.hint'),
                        onSelect: () => void addAsProject(e.path),
                      }
                    : {},
                  isDir
                    ? {
                        label: t('files.menu.terminalHere'),
                        icon: TerminalSquare,
                        onSelect: () => {
                          openTab({
                            title: e.name,
                            kind: 'command',
                            serverId: tab.serverId,
                            workspaceId: '',
                            agentId: '',
                            tmuxSession: '',
                            command: `cd ${shellQuote(e.path)} && exec "\${SHELL:-/bin/sh}" -l`,
                          })
                        },
                      }
                    : {},
                  separator,
                  {
                    label: t('files.menu.copyPath'),
                    icon: ClipboardCopy,
                    onSelect: () => void copyText(e.path),
                  },
                  {
                    label: t('files.menu.copyName'),
                    icon: ClipboardCopy,
                    onSelect: () => void copyText(e.name),
                  },
                  separator,
                  {
                    label: t('files.menu.rename'),
                    icon: Pencil,
                    onSelect: () => setRenaming({ path: e.path, name: e.name }),
                  },
                  {
                    label: isDir ? t('files.deleteDir') : t('files.deleteFile'),
                    icon: Trash2,
                    danger: true,
                    onSelect: () => void remove(e),
                  },
                ])
              }
              return (
                <tr
                  key={e.path}
                  onClick={() => setSelected(e.path)}
                  onDoubleClick={() => (isDir ? void load(e.path) : openEditor(e))}
                  onContextMenu={openRowMenu}
                  className={clsx(
                    // On a table row a height is a floor, which is all a
                    // finger needs of it.
                    'group cursor-default border-b hairline touch:h-10',
                    // Finder fills the selected row and turns everything in it
                    // white. The cells carry their own greys, so they are
                    // overridden by descendant rules rather than by hoping each
                    // one happens to be legible on system blue.
                    selected === e.path
                      ? 'bg-accent [&_button:hover]:bg-white/20 [&_svg]:text-current ' +
                        '[&_span]:text-white [&_td]:text-white'
                      : 'hover:bg-ink-900',
                  )}
                >
                  <td className="w-6 py-1 pl-3">
                    {e.isLink ? (
                      <Link2 size={13} className="text-ink-500" />
                    ) : isDir ? (
                      <Folder size={13} className="text-accent" />
                    ) : (
                      <FileIcon size={13} className="text-ink-500" />
                    )}
                  </td>
                  <td className="truncate py-1 pl-1.5">
                    {renaming?.path === e.path ? (
                      <input
                        autoFocus
                        className={inputClass}
                        value={renaming.name}
                        onClick={(ev) => ev.stopPropagation()}
                        onChange={(ev) => setRenaming({ path: e.path, name: ev.target.value })}
                        // Clicking anywhere else is how a rename is taken back.
                        // Losing the window is not a decision, though, so
                        // switching apps and back finds the field as it was.
                        onBlur={() => {
                          if (document.hasFocus()) cancelRename()
                        }}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Escape') setRenaming(null)
                          if (ev.key === 'Enter') void commitRename()
                        }}
                      />
                    ) : (
                      <span className={clsx('truncate', isDir ? 'text-ink-100' : 'text-ink-200')}>
                        {e.name}
                        {e.isLink && e.target && (
                          <span className="ml-1.5 font-mono text-[10.5px] text-ink-600">→ {e.target}</span>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="w-24 py-1 pr-2 text-right tabular-nums text-ink-500">
                    {isDir ? '' : bytes(e.size)}
                  </td>
                  <td className="hidden w-36 py-1 pr-2 text-right tabular-nums text-ink-600 md:table-cell">
                    {e.modTime ? fmt.dateTime(e.modTime) : ''}
                  </td>
                  <td className="hidden w-24 py-1 pr-2 font-mono text-[10.5px] text-ink-600 md:table-cell">{e.mode}</td>
                  <td className={clsx('py-1 pr-3', touch ? 'w-10 text-right' : 'w-28')}>
                    {touch ? (
                      <button
                        aria-label={t('common.more')}
                        onClick={(ev) => {
                          ev.stopPropagation()
                          openRowMenu(anchorBelow(ev.currentTarget))
                        }}
                        className={clsx(iconButtonClass, 'min-w-7 text-ink-400 hover:bg-ink-800 hover:text-ink-100')}
                      >
                        <Ellipsis size={12} />
                      </button>
                    ) : (
                      <span className="flex items-center justify-end gap-0.5 opacity-0 group-hover:opacity-100">
                        {isDir && (
                          <button
                            title={t('files.addProjectRow', { name: e.name })}
                            onClick={(ev) => {
                              ev.stopPropagation()
                              void addAsProject(e.path)
                            }}
                            className={clsx(iconButtonClass, 'text-ink-400 hover:bg-ink-800 hover:text-accent')}
                          >
                            <Boxes size={12} />
                          </button>
                        )}
                        {isDir && (
                          <button
                            title={t('files.runAgentRow', { name: e.name })}
                            onClick={(ev) => {
                              ev.stopPropagation()
                              setLaunch({ dir: e.path, x: ev.clientX, y: ev.clientY })
                            }}
                            className={clsx(iconButtonClass, 'text-ink-400 hover:bg-ink-800 hover:text-accent')}
                          >
                            <Rocket size={12} />
                          </button>
                        )}
                        {!isDir && (
                          <button
                            title={t('files.menu.edit')}
                            onClick={(ev) => {
                              ev.stopPropagation()
                              openEditor(e)
                            }}
                            className={clsx(iconButtonClass, 'text-ink-400 hover:bg-ink-800 hover:text-accent')}
                          >
                            <FileCode2 size={12} />
                          </button>
                        )}
                        {!isDir && !isLocalHost && (
                          <button
                            title={t('files.menu.download')}
                            onClick={(ev) => {
                              ev.stopPropagation()
                              void download(e)
                            }}
                            className={clsx(iconButtonClass, 'text-ink-400 hover:bg-ink-800 hover:text-ink-100')}
                          >
                            <Download size={12} />
                          </button>
                        )}
                        <button
                          title={t('files.rename')}
                          onClick={(ev) => {
                            ev.stopPropagation()
                            setRenaming({ path: e.path, name: e.name })
                          }}
                          className={clsx(iconButtonClass, 'text-ink-400 hover:bg-ink-800 hover:text-ink-100')}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          title={t('files.delete')}
                          onClick={(ev) => {
                            ev.stopPropagation()
                            void remove(e)
                          }}
                          className={clsx(iconButtonClass, 'text-ink-400 hover:bg-ink-800 hover:text-danger')}
                        >
                          <Trash2 size={12} />
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        )}
      </div>

      {/* Transfers */}
      {transfers.length > 0 && (
        <div className="max-h-40 shrink-0 overflow-y-auto border-t hairline bg-ink-900">
          <div className="flex items-center justify-between px-3 py-1.5">
            <span className="text-[11px] font-semibold text-ink-300">
              {t('files.transfers')}{' '}
              {active.length > 0 && t('files.transfersRunning', { n: active.length })}
            </span>
            <Button
              size="sm"
              variant="subtle"
              onClick={async () => {
                await filesApi.clearFinished()
                setTransfers(await filesApi.transfers())
              }}
            >
              {t('files.clearFinished')}
            </Button>
          </div>
          {transfers.map((tr) => {
            const pct = tr.size > 0 ? (100 * tr.done) / tr.size : 0
            return (
              <div key={tr.id} className="px-3 py-1">
                <div className="flex items-center gap-2 text-[11px]">
                  {tr.kind === 'upload' ? (
                    <Upload size={11} className="shrink-0 text-ink-500" />
                  ) : (
                    <Download size={11} className="shrink-0 text-ink-500" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-mono text-ink-300">
                    {tr.kind === 'upload' ? tr.remote : tr.local}
                  </span>
                  <span className="shrink-0 tabular-nums text-ink-500">
                    {bytes(tr.done)} / {bytes(tr.size)}
                  </span>
                  <span
                    className={clsx(
                      'w-16 shrink-0 text-right',
                      tr.status === 'done' && 'text-ok',
                      tr.status === 'error' && 'text-danger',
                      tr.status === 'cancelled' && 'text-ink-500',
                      tr.status === 'running' && 'text-ink-300',
                    )}
                  >
                    {tr.status === 'running' ? `${pct.toFixed(0)}%` : transferStatus(t, tr.status)}
                  </span>
                  {tr.status === 'running' && (
                    <button
                      title={t('files.cancel')}
                      onClick={() => void filesApi.cancel(tr.id)}
                      className={clsx(iconButtonClass, 'text-ink-500 hover:bg-ink-800 hover:text-danger')}
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
                {tr.status === 'running' && (
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-capsule bg-accent/20">
                    <div className="h-full rounded-capsule bg-accent" style={{ width: `${pct}%` }} />
                  </div>
                )}
                {tr.error && <p className="mt-0.5 text-[10.5px] text-danger">{tr.error}</p>}
              </div>
            )
          })}
        </div>
      )}

      <div className="flex shrink-0 items-center gap-2 border-t hairline bg-ink-900 px-3 py-1 text-[10.5px] text-ink-600">
        <CornerUpLeft size={10} />
        {t('files.footer')}
      </div>
    </div>
  )
}
