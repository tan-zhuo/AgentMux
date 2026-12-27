import './editorForms.css'
import { isDesktopKind } from '../lib/types'
import {
  Bot,
  FileCode2,
  FolderTree,
  Layers,
  Monitor,
  Server,
  Search,
  TerminalSquare,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { tParts } from '../lib/i18n'
import { MAX_PANES, useAppStore, type Tab } from '../store/useAppStore'
import { useDialogs } from '../store/useDialogs'
import { useT } from '../store/useI18n'
import { ConnDot, Modal, StatusDot, inputClass } from './ui'

interface Choice {
  key: string
  group: string
  label: string
  hint?: string
  icon: LucideIcon
  /** Rendered before the label when the row has live state worth showing. */
  lead?: React.ReactNode
  run: () => void
}

const kindIcon: Record<Tab['kind'], LucideIcon> = {
  shell: TerminalSquare,
  tmux: Layers,
  agent: Bot,
  command: TerminalSquare,
  files: FolderTree,
  editor: FileCode2,
  desktop: Monitor,
}

/**
 * Asks what goes in a new pane.
 *
 * A split needs a second thing to show, and the useful answer is usually not a
 * tab that happens to be open already: it is another shell on the host being
 * worked on, the workspace directory next to it, or the agent running on the
 * box beside it. So this offers the sessions worth starting as well as the tabs
 * that exist, and everything it opens lands in a pane of its own rather than on
 * top of the pane in front.
 */
export function SplitDialog() {
  const close = useDialogs((s) => s.close)
  const snapshot = useAppStore((s) => s.snapshot)
  const connections = useAppStore((s) => s.connections)
  const tabs = useAppStore((s) => s.tabs)
  const paneIds = useAppStore((s) => s.paneIds)
  const openTab = useAppStore((s) => s.openTab)
  const splitWith = useAppStore((s) => s.splitWith)
  const t = useT()

  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const listRef = useRef<HTMLDivElement | null>(null)

  const choices = useMemo<Choice[]>(() => {
    const out: Choice[] = []
    const serverById = new Map(snapshot.servers.map((s) => [s.id, s]))
    const wsById = new Map(snapshot.workspaces.map((w) => [w.id, w]))

    // Tabs that are open but not on screen: one click and they are, with the
    // shell they are already attached to.
    for (const tab of tabs) {
      if (paneIds.includes(tab.id)) continue
      out.push({
        key: `tab:${tab.id}`,
        group: t('split.group.open'),
        label: tab.title,
        hint: serverById.get(tab.serverId)?.name ?? tab.kind,
        icon: kindIcon[tab.kind],
        run: () => splitWith(tab.id),
      })
    }

    for (const a of snapshot.agents) {
      const ws = wsById.get(a.workspaceId)
      if (!ws) continue
      out.push({
        key: `agent:${a.id}`,
        group: t('split.group.agents'),
        label: a.name,
        // The host is in the hint so typing a host name finds its agents too.
        hint: [serverById.get(ws.serverId)?.name, a.tmuxSession].filter(Boolean).join(' · '),
        icon: Bot,
        lead: <StatusDot status={a.status} />,
        run: () =>
          openTab(
            {
              title: a.name,
              kind: 'agent',
              serverId: ws.serverId,
              workspaceId: ws.id,
              agentId: a.id,
              tmuxSession: a.tmuxSession,
            },
            { newPane: true },
          ),
      })
    }

    for (const w of snapshot.workspaces) {
      const server = serverById.get(w.serverId)
      out.push({
        key: `ws:${w.id}`,
        group: t('split.group.workspace'),
        label: w.name,
        hint: `${server ? `${server.name}:` : ''}${w.remotePath}`,
        icon: TerminalSquare,
        lead: <ConnDot connected={!!connections[w.serverId]?.connected} />,
        run: () =>
          openTab(
            {
              title: w.name,
              kind: 'shell',
              serverId: w.serverId,
              workspaceId: w.id,
              agentId: '',
              tmuxSession: '',
            },
            { newPane: true },
          ),
      })
    }

    // A second shell on a host that is already connected costs nothing: the
    // terminals are channels on the one SSH connection, so this does not
    // re-authenticate.
    for (const s of snapshot.servers) {
      if (isDesktopKind(s.kind)) continue
      out.push({
        key: `shell:${s.id}`,
        group: t('split.group.host'),
        label: s.name,
        hint:
          s.kind === 'local'
            ? t('tree.thisComputer')
            : s.kind === 'localwin'
              ? t('tree.thisComputerWin')
              : `${s.username}@${s.host}${s.port === 22 ? '' : `:${s.port}`}`,
        icon: Server,
        lead: <ConnDot connected={!!connections[s.id]?.connected} />,
        run: () =>
          openTab(
            {
              title: s.name,
              kind: 'shell',
              serverId: s.id,
              workspaceId: '',
              agentId: '',
              tmuxSession: '',
            },
            { newPane: true },
          ),
      })
    }

    // A separate pass, because rows are grouped by the order they are pushed in
    // and a file browser next to a terminal is its own kind of pane.
    for (const s of snapshot.servers) {
      if (isDesktopKind(s.kind)) continue
      out.push({
        key: `files:${s.id}`,
        group: t('split.group.files'),
        label: t('split.browse', { name: s.name }),
        hint: 'SFTP',
        icon: FolderTree,
        run: () =>
          openTab(
            {
              title: s.name,
              kind: 'files',
              serverId: s.id,
              workspaceId: '',
              agentId: '',
              tmuxSession: '',
              command: '',
            },
            { newPane: true },
          ),
      })
    }

    return out
  }, [snapshot, connections, tabs, paneIds, openTab, splitWith, t])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return choices
    return choices.filter((c) => `${c.label} ${c.hint ?? ''} ${c.group}`.toLowerCase().includes(q))
  }, [choices, query])

  useEffect(() => {
    setCursor(0)
  }, [query])

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[data-cursor="true"]')
    el?.scrollIntoView({ block: 'nearest' })
  }, [cursor, filtered])

  function choose(c: Choice | undefined) {
    if (!c) return
    close()
    c.run()
  }

  // The group header is drawn by the first row of each group, so filtering
  // never leaves a heading with nothing under it.
  let lastGroup = ''

  return (
    <Modal
      title={t('palette.addPane')}
      onClose={close}
      footer={
        <p className="mr-auto am-edit-hint">
          {t('split.footer.pane', {
            n: Math.min(paneIds.length + 1, MAX_PANES),
            total: MAX_PANES,
          })}{' '}
          {/* The two shortcuts are set in mono inside the sentence, and where a
              language puts them is the translation's business. */}
          <span className="am-shortcut">
            {tParts(t('split.footer.keys')).map((piece, i) =>
              piece.slot ? (
                <span key={i} className="font-mono">
                  {piece.text === 'close' ? '⇧⌘\\' : '⌘\\'}
                </span>
              ) : (
                <span key={i}>{piece.text}</span>
              ),
            )}
          </span>
        </p>
      }
    >
      <div className="am-editor">
        <div className="am-split-search">
          <Search size={17} aria-hidden />
          <input
            type="search"
            aria-label={t('split.placeholder')}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !filtered.length) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setCursor((c) => Math.min(c + 1, filtered.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setCursor((c) => Math.max(c - 1, 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                choose(filtered[cursor])
              }
            }}
            placeholder={t('split.placeholder')}
            className={inputClass}
          />
        </div>
        <div ref={listRef} className="am-split-list">
          {filtered.map((c, i) => {
            const Icon = c.icon
            const header = c.group !== lastGroup ? c.group : null
            lastGroup = c.group
            return (
              <div key={c.key}>
                {header && <h3 className="am-edit-note">{header}</h3>}
                <button
                  data-cursor={i === cursor}
                  onMouseMove={() => {
                    if (cursor !== i) setCursor(i)
                  }}
                  onFocus={() => setCursor(i)}
                  onClick={() => choose(c)}
                >
                  {c.lead ?? <Icon size={18} className="am-edit-note" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.label}</span>
                    {c.hint && (
                      <span className="block truncate am-edit-note" title={c.hint}>
                        {c.hint}
                      </span>
                    )}
                  </span>
                </button>
              </div>
            )
          })}
          {!filtered.length && (
            <p className="py-6 text-center am-edit-note">
              {choices.length ? t('split.noMatches') : t('split.empty')}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
