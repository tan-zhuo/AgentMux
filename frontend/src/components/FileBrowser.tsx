import { Dialogs } from '@wailsio/runtime'
import {
  ArrowUp,
  FileText,
  Boxes,
  ChevronRight,
  ClipboardCopy,
  Check,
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
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { errText, isDesktop, files as filesApi, on, tree as treeApi, windows as windowsApi } from '../lib/api'
import { copyText } from '../lib/clipboard'
import type { MsgKey, TFunc } from '../lib/i18n'
import type { DetachedTab, FileEntry, Listing, QuickLaunch, SearchHit, Transfer } from '../lib/types'
import { useTouchDevice } from '../lib/useCompact'
import { useAppStore, type Tab } from '../store/useAppStore'
import { confirmAction } from '../store/useConfirm'
import { anchorBelow, openContextMenu, separator, type MenuAnchor } from '../store/useContextMenu'
import { useFmt, useT } from '../store/useI18n'
import { AgentPicker } from './LaunchHere'
import { Empty } from './ui'
import './fileViews.css'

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
  let acc = /^[A-Za-z]:$/.test(parts[0]) ? parts.shift()! : ''
  const out = [{ label: acc || '/', path: acc + '/' }]
  for (const part of parts) {
    acc += '/' + part
    out.push({ label: part, path: acc })
  }
  return out
}

function FileGlyph({ folder, link, name }: { folder: boolean; link?: boolean; name: string }) {
  const source = /\.(ts|tsx|js|jsx|go|py|rs|html|css|json|java|sh|yml|yaml)$/i.test(name)
  const Icon = link ? Link2 : folder ? Folder : source ? FileCode2 : /\.(md|txt)$/i.test(name) ? FileText : FileIcon
  return <span className="fv-glyph" data-kind={folder ? 'folder' : source ? 'source' : 'file'}><Icon size={18} /></span>
}

export function FileBrowser({ tab }: { tab: Tab }) {
  const toast = useAppStore((s) => s.toast)
  const setTabState = useAppStore((s) => s.setTabState)
  const t = useT()
  const fmt = useFmt()
  const touch = useTouchDevice()
  const route = useRef(0)
  const search = useRef(0)
  const pathBar = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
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
  const [launch, setLaunch] = useState<string | null>(null)
  // On this computer there is nothing to transfer: the file is already here, and
  // copying it to another local path is a file manager's job. Both flavours of
  // this computer — the POSIX one and the native Windows one — are "here".
  const isLocalHost = useAppStore((s) => {
    const kind = s.snapshot.servers.find((x) => x.id === tab.serverId)?.kind
    return kind === 'local' || kind === 'localwin'
  })

  // The Wails chooser returns paths on the same machine as FileService.
  // Browser and Android clients cannot hand it paths from their own devices.
  const transfersAvailable = isDesktop && !isLocalHost
  const openTab = useAppStore((s) => s.openTab)
  const detached = useAppStore((s) => s.detached)

  // A detached browser has no tab strip. All of its launch actions need
  // a visible destination, including “Open terminal here”.
  function openDestination(spec: Omit<DetachedTab, 'shellId'>) {
    if (!detached) {
      openTab(spec)
      return
    }
    void windowsApi.detach(
      { ...spec, shellId: '' }, Math.round(window.screenX + 60), Math.round(window.screenY + 60), 1000, 680,
    ).catch(e => toast('error', errText(e)))
  }

  function openAgentTab({ session, name: title, agentId, workspaceId }: QuickLaunch) {
    setLaunch(null)
    openDestination({
      title, kind: 'agent', serverId: tab.serverId, workspaceId, agentId, tmuxSession: session, command: '',
    })
  }

  function openEditor(entry: Pick<FileEntry, 'name' | 'path'>) {
    openDestination({
      title: entry.name, kind: 'editor', serverId: tab.serverId, workspaceId: tab.workspaceId,
      agentId: '', tmuxSession: '', command: entry.path,
    })
  }

  const load = useCallback(
    async (dir: string) => {
      const token = ++route.current
      ++search.current
      setLoading(true)
      setError('')
      setSelected('')
      setNewDir(null)
      setRenaming(null)
      // Arriving somewhere is leaving the search: results pointed here, and a
      // filter from the old directory has nothing to say about the new one.
      setDeep(null)
      setQuery(null)
      try {
        const l = await filesApi.list(tab.serverId, dir)
        if (token !== route.current) return
        setListing(l)
        setCwd(l.path)
        // Remember where we were so the tab title and a later reopen make sense.
        setTabState(tab.id, { status: 'open', command: l.path, title: l.path.split('/').pop() || l.path })
      } catch (e) {
        if (token === route.current) setError(errText(e))
      } finally {
        if (token === route.current) setLoading(false)
      }
    },
    [tab.serverId, tab.id, setTabState],
  )

  /** Asks the host to look for the query everywhere under this directory. */
  async function deepSearch() {
    const q = (query ?? '').trim()
    if (!q || deep?.busy) return
    const token = ++search.current
    setDeep({ q, hits: [], truncated: false, busy: true })
    try {
      const res = await filesApi.search(tab.serverId, cwd, q)
      if (token !== search.current) return
      setDeep({ q, hits: res.hits ?? [], truncated: res.truncated, busy: false })
    } catch (e) {
      if (token !== search.current) return
      setDeep(null)
      toast('error', errText(e))
    }
  }

  function closeSearch() {
    ++search.current
    setQuery(null)
    setDeep(null)
  }

  useLayoutEffect(() => {
    const bar = pathBar.current
    if (bar) bar.scrollLeft = bar.scrollWidth
    scroll.current?.scrollTo(0, 0)
  }, [cwd])

  useEffect(() => {
    void load(tab.command ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.serverId])

  useEffect(() => {
    if (!isDesktop) return
    let cancelled = false
    filesApi
      .transfers()
      .then((t) => !cancelled && setTransfers(t ?? []))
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
    if (!name || editing) return
    setEditing(true)
    const token = route.current
    try {
      await filesApi.mkdir(tab.serverId, `${cwd.replace(/\/$/, '')}/${name}`)
      if (token === route.current) await load(cwd)
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setEditing(false)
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

  // Keep the pending name visible across blur. Touch keyboards may close
  // before the user reaches the confirm action.
  async function commitRename() {
    if (!renaming || editing) return
    const name = renaming.name.trim()
    if (!name || name === renaming.path.split('/').pop()) {
      setRenaming(null)
      return
    }
    setEditing(true)
    const token = route.current
    try {
      await filesApi.rename(tab.serverId, renaming.path, `${cwd.replace(/\/$/, '')}/${name}`)
      if (token === route.current) await load(cwd)
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setEditing(false)
    }
  }

  async function remove(entry: FileEntry) {
    const isDir = entry.isDir
    const token = route.current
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
      if (token === route.current) await load(cwd)
    } catch (e) {
      toast('error', errText(e))
    }
  }

  function beginRename(entry: FileEntry) {
    setNewDir(null)
    setRenaming({ path: entry.path, name: entry.name })
  }

  function entryRow(e: FileEntry) {
    const isDir = e.isDir || e.targetIsDir
    const open = () => isDir ? void load(e.path) : openEditor(e)
    const openRowMenu = (ev: MenuAnchor) => {
      setSelected(e.path)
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
        isDir || !transfersAvailable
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
              onSelect: () => setLaunch(e.path),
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
                openDestination({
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
          onSelect: () => beginRename(e),
        },
        {
          label: isDir ? t('files.deleteDir') : t('files.deleteFile'),
          icon: Trash2,
          danger: true,
          onSelect: () => void remove(e),
        },
      ])
    }
    const date = e.modTime ? fmt.dateTime(e.modTime) : ''
    if (renaming?.path === e.path) return (
      <div className="fv-row fv-inline" key={e.path}>
        <FileGlyph folder={isDir} name={e.name} link={e.isLink} />
        <input autoFocus aria-label={t('files.rename')} value={renaming.name} disabled={editing}
          onChange={ev => setRenaming({ path: e.path, name: ev.target.value })}
          onKeyDown={ev => {
            if (ev.nativeEvent.isComposing) return
            if (ev.key === 'Escape') { ev.preventDefault(); setRenaming(null) }
            if (ev.key === 'Enter') void commitRename()
          }} />
        <button className="fv-icon fv-primary" disabled={editing || !renaming.name.trim()}
          title={t('files.rename')} aria-label={t('files.rename')} onClick={() => void commitRename()}><Check size={18} /></button>
        <button className="fv-icon" disabled={editing} title={t('common.cancel')} aria-label={t('common.cancel')}
          onClick={() => setRenaming(null)}><X size={18} /></button>
      </div>
    )
    return (
      <div className="fv-row" key={e.path} data-selected={selected === e.path} onContextMenu={openRowMenu}>
        <button className="fv-columns" title={e.path} onClick={ev => {
          setSelected(e.path)
          if (touch || ev.detail === 0 || ev.currentTarget.closest('.phone-root')) open()
        }} onDoubleClick={ev => { if (!touch && !ev.currentTarget.closest('.phone-root')) open() }}>
          <FileGlyph folder={isDir} link={e.isLink} name={e.name} />
          <span className="fv-name">
            <span className="truncate">{e.name}{e.isLink && e.target && <small> → {e.target}</small>}</span>
            <small className="fv-summary truncate">{[!isDir && bytes(e.size), date].filter(Boolean).join(' · ')}</small>
          </span>
          <span className="fv-size">{!isDir && bytes(e.size)}</span>
          <span className="fv-date truncate" title={date}>{date}</span>
          <span className="fv-mode">{e.mode}</span>
        </button>
        <div className="fv-actions">
          {isDir ? (
            <button className="fv-icon fv-fast" title={t('files.runAgentRow', { name: e.name })}
              onClick={() => setLaunch(e.path)}><Rocket size={16} /></button>
          ) : (
            <button className="fv-icon fv-fast" title={t('files.menu.edit')} onClick={open}><FileCode2 size={16} /></button>
          )}
          <button className="fv-icon fv-fast" title={t('files.rename')} onClick={() => beginRename(e)}><Pencil size={16} /></button>
          <button className="fv-icon" aria-label={t('common.more') + ' · ' + e.name} title={t('common.more')}
            aria-haspopup="menu" onClick={ev => openRowMenu(anchorBelow(ev.currentTarget))}><Ellipsis size={18} /></button>
        </div>
      </div>
    )
  }

  const dirName = cwd.split('/').filter(Boolean).pop() || cwd
  const ready = !loading && !!listing
  return (
    <div className="fv-view fv-browser">
      <div className="fv-toolbar">
        <div className="fv-location">
          <button className="fv-icon" title={t('files.home')} aria-label={t('files.home')} onClick={() => void load('')}>
            <Home size={17} />
          </button>
          <button className="fv-icon" title={t('files.up')} aria-label={t('files.up')} disabled={!listing?.parent}
            onClick={() => listing?.parent && void load(listing.parent)}><ArrowUp size={18} /></button>
          <nav className="fv-crumbs" ref={pathBar} aria-label={t('desk.directory')}>
            {crumbs(cwd).map((c, i) => (
              <span key={c.path}>
                {i > 0 && <ChevronRight size={14} />}
                <button title={c.path} onClick={() => void load(c.path)}>{c.label}</button>
              </span>
            ))}
          </nav>
          <button className="fv-icon" title={t('common.refresh')} aria-label={t('common.refresh')}
            disabled={loading} onClick={() => void load(cwd)}>
            <RefreshCw size={17} className={loading ? 'animate-spin' : undefined} />
          </button>
        </div>
        <div className="fv-buttons">
          <button className="fv-btn" disabled={!ready} aria-pressed={query !== null} aria-label={t('files.search')}
            title={t('files.search')} onClick={() => {
              if (query !== null) closeSearch()
              else { setNewDir(null); setQuery('') }
            }}><Search size={17} /><span>{t('files.search')}</span></button>
          <button className="fv-btn" disabled={!ready} aria-pressed={newDir !== null}
            title={t('files.newFolder')} aria-label={t('files.newFolder')} onClick={() => {
              closeSearch()
              setRenaming(null)
              setNewDir(newDir === null ? '' : null)
            }}><FolderPlus size={18} /><span>{t('files.newFolder')}</span></button>
          <button className="fv-btn" disabled={!ready} aria-label={t('files.menu.addProject')}
            title={t('files.addAsProject.title', { name: dirName })} onClick={() => void addAsProject(cwd)}>
            <Boxes size={17} /><span>{t('files.menu.addProject')}</span>
          </button>
          {transfersAvailable && (
            <button className="fv-btn" disabled={!ready} title={t('files.upload')} aria-label={t('files.upload')}
              onClick={() => void upload()}><Upload size={17} /><span>{t('files.upload')}</span></button>
          )}
          <button className="fv-btn fv-primary" disabled={!ready} title={t('launch.here.title', { folder: dirName })}
            aria-label={t('launch.here')} onClick={() => setLaunch(cwd)}><Rocket size={16} /><span>{t('launch.here')}</span></button>
        </div>
      </div>

      {query !== null && (
        <div className="fv-inline">
          <input autoFocus aria-label={t('files.search')} value={query} placeholder={t('files.search.placeholder')}
            onChange={e => { ++search.current; setQuery(e.target.value); setDeep(null) }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') { e.preventDefault(); closeSearch() }
              if (e.key === 'Enter') void deepSearch()
            }} />
          <button className="fv-btn fv-primary" disabled={!query.trim() || deep?.busy} onClick={() => void deepSearch()}>
            <Search size={16} />{t('files.search.deep')}
          </button>
          <button className="fv-icon" aria-label={t('common.close')} onClick={closeSearch}><X size={18} /></button>
        </div>
      )}
      {newDir !== null && (
        <div className="fv-inline">
          <input autoFocus aria-label={t('files.newFolder.placeholder')} value={newDir} disabled={editing}
            placeholder={t('files.newFolder.placeholder')} onChange={e => setNewDir(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') { e.preventDefault(); setNewDir(null) }
              if (e.key === 'Enter') void createDir()
            }} />
          <button className="fv-btn fv-primary" disabled={editing || !newDir.trim()}
            onClick={() => void createDir()}>{t('files.create')}</button>
          <button className="fv-icon" disabled={editing} aria-label={t('common.cancel')} onClick={() => setNewDir(null)}><X size={18} /></button>
        </div>
      )}

      {launch && <AgentPicker key={launch} serverId={tab.serverId} dir={launch}
        onClose={() => setLaunch(null)} onLaunched={openAgentTab} />}

      {error && <p className="fv-error" role="alert">{error}</p>}
      <div ref={scroll} className="fv-list" aria-busy={loading || deep?.busy}>
        {deep ? (
          <>
            {deep.busy ? <Empty title={t('files.search.searching')} /> : !deep.hits.length &&
              <Empty title={t('files.search.none', { q: deep.q })} hint={t('files.search.none.hint')} />}
            {deep.hits.map(h => {
              const base = cwd.replace(/\/+$/, '')
              const rel = h.path.startsWith(base + '/') ? h.path.slice(base.length + 1) : h.path
              const name = h.path.split('/').pop() ?? h.path
              return (
                <button className="fv-hit" key={h.path} title={h.path}
                  onClick={() => h.dir ? void load(h.path) : openEditor({ name, path: h.path })}>
                  <FileGlyph folder={h.dir} name={name} />
                  <span className="fv-name"><span className="truncate">{name}</span><small className="truncate">{rel}</small></span>
                  <ChevronRight size={16} />
                </button>
              )
            })}
            {deep.truncated && <p className="fv-note">{t('files.search.truncated')}</p>}
          </>
        ) : loading ? <Empty title={t('common.loading')} />
          : !shown.length ? !error && (entries.length
            ? <Empty title={t('files.search.noMatch', { q: query ?? '' })} hint={t('files.search.noMatch.hint')} />
            : <Empty title={t('files.empty')} hint={transfersAvailable ? t('files.empty.hint') : undefined} />)
          : <>
            <div className="fv-head">
              <div className="fv-columns">
                <span className="fv-heading">{t('server.name')} <b>{shown.length}</b></span>
                <span className="fv-size">{t('files.size')}</span>
                <span className="fv-date">{t('files.modified')}</span>
              </div>
            </div>
            {shown.map(entryRow)}
          </>}
      </div>

      {transfers.length > 0 && (
        <div className="fv-transfers">
          <div className="fv-transfer-heading">
            <strong>{t('files.transfers')} {active.length > 0 && t('files.transfersRunning', { n: active.length })}</strong>
            <button className="fv-btn" onClick={async () => {
              try {
                await filesApi.clearFinished()
                setTransfers(await filesApi.transfers() ?? [])
              } catch (e) { toast('error', errText(e)) }
            }}>{t('files.clearFinished')}</button>
          </div>
          {transfers.map(tr => {
            const pct = tr.size > 0 ? (100 * tr.done) / tr.size : 0
            const path = tr.kind === 'upload' ? tr.remote : tr.local
            return (
              <div className="fv-transfer" key={tr.id}>
                <div>
                  {tr.kind === 'upload' ? <Upload size={16} /> : <Download size={16} />}
                  <span className="min-w-0 flex-1 truncate" title={path}>{path}</span>
                  <span className="fv-amount">{bytes(tr.done)} / {bytes(tr.size)}</span>
                  <span data-status={tr.status}>
                    {tr.status === 'running' ? pct.toFixed(0) + '%' : transferStatus(t, tr.status)}
                  </span>
                  {tr.status === 'running' && (
                    <button className="fv-icon" aria-label={t('files.cancel')} title={t('files.cancel')}
                      onClick={() => void filesApi.cancel(tr.id).catch(e => toast('error', errText(e)))}><X size={16} /></button>
                  )}
                </div>
                {tr.status === 'running' && <progress max={100} value={pct} />}
                {tr.error && <p className="fv-error">{tr.error}</p>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
