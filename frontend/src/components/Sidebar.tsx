import { probeSummary } from '../lib/tmuxHealth'
import {
  Activity, Bot, ChevronRight, ChevronsDownUp, ChevronsUpDown, ClipboardCopy, Ellipsis, Folder, FolderOpen,
  Laptop, Layers, Link2, Link2Off, Monitor, PanelRight, Pencil, Play, Plus, Radio, RotateCw, Search,
  Server as ServerIcon, Skull, Sparkles, Square, TerminalSquare, Trash2, Unplug, X, Zap,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { agents as agentApi, errText, servers as serverApi, tree as treeApi } from '../lib/api'
import { startMessage, statusLabel } from '../lib/agentStatus'
import { copyText } from '../lib/clipboard'
import { cliName, taskState } from '../lib/overview'
import { isDesktopKind, isLocalKind, type Agent, type Project, type Server, type Workspace } from '../lib/types'
import { useTouchDevice } from '../lib/useCompact'
import { refreshServerAgents, useAppStore, type RightPanel, type Tab } from '../store/useAppStore'
import { confirmAction } from '../store/useConfirm'
import { anchorBelow, openContextMenu, separator, type MenuAnchor, type MenuItem } from '../store/useContextMenu'
import { useDialogs } from '../store/useDialogs'
import { useT } from '../store/useI18n'
import { CliMark } from './desktop/CliMark'
import './desktop/resources.css'

// Fixed slots keep the scroller virtual even when the tree contains
// thousands of agents. A second line belongs to location or live status.
const OVERSCAN = 8
type Row = { key: string } & (
  | { kind: 'project'; project: Project; count: number; alerts: number; tone: number }
  | { kind: 'workspace'; workspace: Workspace; server?: Server; alerts: number }
  | { kind: 'agent'; agent: Agent; workspace: Workspace }
  | { kind: 'server'; server: Server }
  | { kind: 'add'; project: Project }
)
type Resource = Exclude<Row, { kind: 'add' }>

function resourceData(row: Resource) {
  switch (row.kind) {
    case 'project': return row.project
    case 'workspace': return row.workspace
    case 'agent': return row.agent
    case 'server': return row.server
  }
}

function groupBy<T>(list: T[], key: (item: T) => string) {
  const grouped = new Map<string, T[]>()
  for (const item of list) {
    const id = key(item)
    const items = grouped.get(id)
    if (items) items.push(item)
    else grouped.set(id, [item])
  }
  return grouped
}

export function Sidebar({ floating = false }: { floating?: boolean }) {
  const t = useT()
  const snapshot = useAppStore(s => s.snapshot)
  const connections = useAppStore(s => s.connections)
  const desktopSupport = useAppStore(s => s.desktopSupport)
  const search = useAppStore(s => s.search)
  const setSearch = useAppStore(s => s.setSearch)
  const expanded = useAppStore(s => s.expanded)
  const sidebarTab = useAppStore(s => s.sidebarTab)
  const setSidebarTab = useAppStore(s => s.setSidebarTab)
  const setAllExpanded = useAppStore(s => s.setAllExpanded)
  const selectedServers = useAppStore(s => s.selectedServers)
  const toggleServerSelected = useAppStore(s => s.toggleServerSelected)
  const clearServerSelection = useAppStore(s => s.clearServerSelection)
  const selection = useAppStore(s => s.selection)
  const select = useAppStore(s => s.select)
  const toast = useAppStore(s => s.toast)
  const broadcastTargets = useAppStore(s => s.broadcastTargets)
  const toggleBroadcastTarget = useAppStore(s => s.toggleBroadcastTarget)
  const refreshSnapshot = useAppStore(s => s.refreshSnapshot)
  const openDialog = useDialogs(s => s.open)
  const toggleSidebar = useAppStore(s => s.toggleSidebar)
  const touch = useTouchDevice()
  const rowH = touch ? 54 : 46
  const scroll = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportH, setViewportH] = useState(600)
  const [batchBusy, setBatchBusy] = useState(false)
  const projects = sidebarTab === 'projects'
  const q = search.trim().toLowerCase()

  // Opening filtered ancestors is temporary. User folds inside a search
  // work as normal without rewriting the original tree when search clears.
  const [folds, setFolds] = useState<Record<string, boolean>>({})
  const open = q ? folds : expanded
  function expand(keys: string[], value: boolean) {
    if (!q) return setAllExpanded(keys, value)
    setFolds(prev => ({ ...prev, ...Object.fromEntries(keys.map(key => [key, value])) }))
  }
  function filter(value: string) {
    setFolds({})
    setSearch(value)
  }

  useEffect(() => {
    const el = scroll.current
    if (!el) return
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight))
    ro.observe(el)
    setViewportH(el.clientHeight)
    return () => ro.disconnect()
  }, [])

  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, 0)
    setScrollTop(0)
  }, [sidebarTab, q])

  // Build both counters from exactly the same matches used to build the
  // rows. A host, directory or session query can also match a whole branch.
  const { rows, projectCount, serverCount, keys } = useMemo(() => {
    const matches = (...parts: string[]) => !q || parts.some(s => s.toLowerCase().includes(q))
    const servers = new Map(snapshot.servers.map(h => [h.id, h]))
    const byProject = groupBy(snapshot.workspaces, w => w.projectId)
    const byWorkspace = groupBy(snapshot.agents, a => a.workspaceId)
    const rows: Row[] = []
    const keys: string[] = []
    let projectCount = 0
    let serverCount = 0
    for (const server of snapshot.servers) {
      if (!matches(server.name, server.host, server.username, ...(server.tags ?? []))) continue
      serverCount++
      if (!projects) rows.push({ key: 's:' + server.id, kind: 'server', server })
    }

    for (const [i, project] of snapshot.projects.entries()) {
      const key = 'p:' + project.id
      const keepAll = matches(project.name)
      const workspaces = byProject.get(project.id) ?? []
      const children: Row[] = []
      let count = 0
      let alerts = 0
      let hasMatch = keepAll
      for (const workspace of workspaces) {
        const server = servers.get(workspace.serverId)
        const all = byWorkspace.get(workspace.id) ?? []
        const matched = keepAll || matches(workspace.name, workspace.remotePath, server?.name ?? '', server?.host ?? '')
        const agents = matched ? all : all.filter(a => matches(a.name, cliName(a.command), a.command, a.tmuxSession))
        if (!matched && !agents.length) continue
        hasMatch = true
        if (!projects) break
        const wsKey = 'w:' + workspace.id
        keys.push(wsKey)
        const flags = connections[workspace.serverId]?.connected ? agents.filter(a => a.attention).length : 0
        alerts += flags
        count += agents.length
        if (open[key] === false) continue
        children.push({ key: wsKey, kind: 'workspace', workspace, server, alerts: flags })
        if (open[wsKey] !== false) {
          for (const agent of agents) children.push({ key: 'a:' + agent.id, kind: 'agent', agent, workspace })
        }
      }
      if (!hasMatch) continue
      projectCount++
      if (!projects) continue
      keys.push(key)
      rows.push({ key, kind: 'project', project, count, alerts, tone: i % 3 })
      if (open[key] === false) continue
      if (!workspaces.length) rows.push({ key: key + ':add', kind: 'add', project })
      else for (const child of children) rows.push(child)
    }
    return { rows, projectCount, serverCount, keys }
  }, [snapshot, q, open, projects, connections])

  const total = rows.length * rowH
  const first = Math.max(0, Math.floor(scrollTop / rowH) - OVERSCAN)
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewportH) / rowH) + OVERSCAN)
  const visible = rows.slice(first, last)
  const targets = useMemo(() => new Set(broadcastTargets.map(b => b.agentId)), [broadcastTargets])

  function closeDrawer() {
    if (floating && useAppStore.getState().sidebarOpen) toggleSidebar()
  }
  function openTab(spec: Omit<Tab, 'id' | 'status'>) {
    closeDrawer()
    useAppStore.getState().openTab(spec)
  }
  function setRightPanel(panel: RightPanel) {
    closeDrawer()
    useAppStore.getState().setRightPanel(panel)
  }
  function choose(row: Resource) {
    select({ kind: row.kind, id: resourceData(row).id })
  }

  async function startAgent(a: Agent, ws: Workspace) {
    try {
      const res = await agentApi.start(a.id)
      toast('info', startMessage(t, res, snapshot.servers.find(s => s.id === ws.serverId)?.name ?? ws.name))
      await refreshServerAgents(ws.serverId)
    } catch (e) {
      toast('error', errText(e))
    }
  }

  async function stopAgent(a: Agent, ws: Workspace) {
    try {
      await agentApi.stop(a.id)
      toast('ok', t('toast.sentCtrlC', { name: a.name }))
      await refreshServerAgents(ws.serverId)
    } catch (e) {
      toast('error', errText(e))
    }
  }

  /** The ticked servers, in tree order, skipping any that have gone away. */
  const selectedList = useMemo(() => {
    const ids = new Set(selectedServers)
    return snapshot.servers.filter(s => ids.has(s.id))
  }, [snapshot.servers, selectedServers])
  const sshHosts = selectedList.filter(s => !isLocalKind(s.kind) && !isDesktopKind(s.kind))

  async function testSelected() {
    const list = selectedList
    const results = await Promise.all(
      list.map(async (s) => ({ s, p: await serverApi.test(s.id).catch(() => null) })),
    )
    const ok = results.filter((r) => r.p?.ok).length
    const failed = results.filter((r) => !r.p?.ok)
    toast(
      failed.length ? 'warn' : 'ok',
      t('toast.testedMany', {
        ok,
        total: list.length,
        failed: failed.map((r) => r.s.name).join(', ') || '—',
      }),
    )
    await useAppStore.getState().refreshConnections()
  }

  async function disconnectSelected() {
    const results = await Promise.allSettled(sshHosts.map(s => serverApi.disconnect(s.id)))
    const failures: string[] = []
    results.forEach((result, i) => {
      if (result.status === 'rejected') failures.push(sshHosts[i].name + ' · ' + errText(result.reason))
    })
    const n = results.length - failures.length
    if (n) toast('ok', t('toast.disconnectedMany', { n }))
    if (failures.length) toast('error', failures.join(' · '))
    await useAppStore.getState().refreshConnections()
  }

  async function removeSelected() {
    const list = selectedList
    if (!list.length) return
    const ok = await confirmAction({
      title: t('confirm.removeServers.title', { n: list.length }),
      message: list.map((s) => s.name).join(', '),
      points: [t('confirm.removeServer.credentials'), t('confirm.removeServer.terminals')],
      reassurance: t('confirm.removeServer.reassurance'),
      confirmLabel: t('tree.removeServer'),
    })
    if (!ok) return
    const removed = new Set<string>()
    const failures: string[] = []
    for (const s of list) {
      try {
        await serverApi.remove(s.id)
        removed.add(s.id)
      } catch (e) {
        failures.push(s.name + ' · ' + errText(e))
      }
    }
    useAppStore.setState(state => ({ selectedServers: state.selectedServers.filter(id => !removed.has(id)) }))
    if (removed.size) toast('ok', t('toast.removedMany', { n: removed.size }))
    if (failures.length) toast('error', failures.join(' · '))
    await refreshSnapshot()
  }

  async function deleteServer(s: Server) {
    const ok = await confirmAction({
      title: t('confirm.removeServer.title', { name: s.name }),
      message: t('confirm.removeServer.message'),
      points: [t('confirm.removeServer.credentials'), t('confirm.removeServer.terminals')],
      reassurance: t('confirm.removeServer.reassurance'),
      confirmLabel: t('tree.removeServer'),
    })
    if (!ok) return
    try {
      await serverApi.remove(s.id)
      await refreshSnapshot()
      toast('ok', t('toast.removed', { name: s.name }))
    } catch (e) {
      toast('error', errText(e))
    }
  }

  async function deleteProject(p: Project) {
    const ok = await confirmAction({
      title: t('confirm.deleteProject.title', { name: p.name }),
      message: t('confirm.deleteProject.message'),
      reassurance: t('confirm.deleteProject.reassurance'),
      confirmLabel: t('tree.deleteProject'),
    })
    if (!ok) return
    try {
      await treeApi.deleteProject(p.id)
      await refreshSnapshot()
    } catch (e) {
      toast('error', errText(e))
    }
  }

  async function batch(run: () => Promise<void>) {
    if (batchBusy) return
    setBatchBusy(true)
    try {
      await run()
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setBatchBusy(false)
    }
  }

  function openSession(row: Extract<Row, { kind: 'agent' | 'server' | 'workspace' }>, files = false) {
    choose(row)
    if (row.kind === 'agent') {
      openTab({
        kind: 'agent', title: row.agent.name, agentId: row.agent.id, tmuxSession: row.agent.tmuxSession,
        serverId: row.workspace.serverId, workspaceId: row.workspace.id,
      })
      return
    }
    const ws = row.kind === 'workspace' ? row.workspace : null
    const serverId = row.kind === 'workspace' ? row.workspace.serverId : row.server.id
    const host = row.kind === 'server' && isDesktopKind(row.server.kind) ? row.server : null
    const windows = host?.desktopOs === 'windows'
    openTab({
      kind: host ? 'desktop' : files ? 'files' : 'shell',
      title: resourceData(row).name, serverId, workspaceId: ws?.id ?? '',
      agentId: '', tmuxSession: '',
      command: host ? (windows ? 'rdp:' : 'vnc:') + (host.port || (windows ? 3389 : 5900))
        : files ? ws?.remotePath ?? '' : '',
    })
  }

  // Only the primary action is rendered inline. Build the rest on demand.
  function shortcutFor(row: Resource) {
    if (row.kind === 'project') return {
      label: t('tree.addWorkspace'), icon: Plus,
      onSelect: () => openDialog({ kind: 'workspace', projectId: row.project.id }),
    }
    const desktop = row.kind === 'server' && isDesktopKind(row.server.kind)
    const label = row.kind === 'workspace' ? t('tree.openShellHere') : row.kind === 'agent'
      ? t('tree.attachTerminal') : t(desktop ? 'tree.openDesktop' : 'tree.openShell')
    return { label, icon: desktop ? Monitor : TerminalSquare, onSelect: () => openSession(row) }
  }

  function actions(row: Resource): MenuItem[] {
    const details: MenuItem = {
      label: t('panel.detail'), icon: PanelRight, onSelect: () => {
        choose(row)
        setRightPanel('detail')
      },
    }
    if (row.kind === 'project') {
      const { project } = row
      return [
        shortcutFor(row),
        details, separator,
        { label: t('tree.editProject'), icon: Pencil, onSelect: () => openDialog({ kind: 'project', project }) },
        { label: t('tree.deleteProject'), icon: Trash2, danger: true, onSelect: () => deleteProject(project) },
      ]
    }
    if (row.kind === 'workspace') {
      const { workspace } = row
      return [
        shortcutFor(row),
        { label: t('tree.browseFiles'), icon: FolderOpen, onSelect: () => openSession(row, true) },
        { label: t('tree.addAgent'), icon: Bot, onSelect: () => openDialog({ kind: 'agent', workspaceId: workspace.id }) },
        details, separator,
        { label: t('tree.copyRemotePath'), icon: ClipboardCopy, onSelect: () => void copyText(workspace.remotePath) },
        { label: t('tree.editWorkspace'), icon: Pencil, onSelect: () => openDialog({ kind: 'workspace', workspace }) },
        {
          label: t('tree.deleteWorkspace'), icon: Trash2, danger: true,
          onSelect: async () => {
            const ok = await confirmAction({
              title: t('confirm.deleteWorkspace.title', { name: workspace.name }),
              message: t('confirm.deleteWorkspace.message'),
              reassurance: t('confirm.deleteWorkspace.reassurance'),
              confirmLabel: t('tree.deleteWorkspace'),
            })
            if (!ok) return
            await treeApi.deleteWorkspace(workspace.id)
            await refreshSnapshot()
          },
        },
      ]
    }
    if (row.kind === 'agent') {
      const { agent, workspace } = row
      return [
        shortcutFor(row),
        details, separator,
        { label: t('agent.start'), icon: Play, disabled: agent.status === 'running', onSelect: () => startAgent(agent, workspace) },
        { label: t('agent.stopCtrlC'), icon: Square, disabled: agent.status !== 'running', onSelect: () => stopAgent(agent, workspace) },
        {
          label: t('agent.restart'), icon: RotateCw, onSelect: async () => {
            const res = await agentApi.restart(agent.id)
            toast('info', startMessage(t, res, snapshot.servers.find(s => s.id === workspace.serverId)?.name ?? workspace.name))
            await refreshServerAgents(workspace.serverId)
          },
        },
        separator,
        {
          label: t(targets.has(agent.id) ? 'tree.removeFromBroadcast' : 'tree.addToBroadcast'), icon: Radio,
          onSelect: () => toggleBroadcastTarget({ agentId: agent.id, serverId: '', session: '' }),
        },
        { label: t('tree.copySessionName'), icon: ClipboardCopy, onSelect: () => void copyText(agent.tmuxSession) },
        { label: t('tree.editAgent'), icon: Pencil, onSelect: () => openDialog({ kind: 'agent', agent }) },
        separator,
        {
          label: t('agent.killSession'), icon: Skull, danger: true, onSelect: async () => {
            const ok = await confirmAction({
              title: t('confirm.killSession.title', { session: agent.tmuxSession }),
              message: t('confirm.killSession.message'),
              points: [t('confirm.killSession.terminated'), t('confirm.killSession.scrollback')],
              confirmLabel: t('agent.killSession'),
              requireText: agent.name,
            })
            if (!ok) return
            await agentApi.kill(agent.id)
            await refreshServerAgents(workspace.serverId)
          },
        },
        {
          label: t('tree.deleteAgent'), icon: Trash2, danger: true, onSelect: async () => {
            const ok = await confirmAction({
              title: t('confirm.deleteAgent.title', { name: agent.name }),
              message: t('confirm.deleteAgent.message'),
              reassurance: t('confirm.deleteAgent.reassurance', { session: agent.tmuxSession }),
              confirmLabel: t('tree.deleteAgent'),
            })
            if (!ok) return
            await agentApi.remove(agent.id)
            await refreshSnapshot()
          },
        },
      ]
    }
    const { server } = row
    const local = isLocalKind(server.kind)
    const desktop = isDesktopKind(server.kind)
    const connected = connections[server.id]?.connected
    const items: MenuItem[] = [shortcutFor(row)]
    if (!desktop) {
      items.push({ label: t('tree.browseFiles'), icon: FolderOpen, onSelect: () => openSession(row, true) })
      if (!local) items.push({
        label: t('tree.openDesktop'), icon: Monitor,
        disabled: desktopSupport[server.id] === false,
        hint: desktopSupport[server.id] === false ? t('tree.openDesktop.none') : undefined,
        onSelect: () => openDialog({ kind: 'desktop', server }),
      })
      items.push(separator,
        { label: t('tree.metrics'), icon: Activity, onSelect: () => setRightPanel('metrics') },
        { label: t('tree.tmuxSessions'), icon: Layers, onSelect: () => setRightPanel('tmux') },
        { label: t('tree.installAgents'), icon: Sparkles, onSelect: () => setRightPanel('toolkit') },
      )
      if (!local) items.push({
        label: t(connected ? 'tree.disconnect' : 'tree.connect'), icon: connected ? Link2Off : Link2,
        onSelect: async () => {
          try {
            if (connected) await serverApi.disconnect(server.id)
            else {
              await serverApi.connect(server.id)
              toast('ok', t('toast.connectedTo', { name: server.name }))
            }
          } finally {
            await useAppStore.getState().refreshConnections()
          }
        },
      })
    }
    items.push(details, {
      label: t(local ? 'tree.checkThisComputer' : 'tree.testConnection'), icon: Zap,
      onSelect: async () => {
        const p = await serverApi.test(server.id)
        if (p.ok) toast(p.tmux && !p.tmux.available ? 'warn' : 'ok', desktop ? p.os : t('toast.testOkFull', {
          name: server.name, ms: p.latencyMs, os: p.os || t('common.unknownOS'),
          tmux: probeSummary(p, t),
        }))
        else toast('error', t('toast.testFailed', { name: server.name, error: p.error }))
        await useAppStore.getState().refreshConnections()
      },
    }, separator,
    { label: t(local ? 'tree.editThisHost' : 'tree.editServer'), icon: Pencil, onSelect: () => openDialog({ kind: 'server', server }) },
    { label: t(local ? 'tree.removeThisHost' : 'tree.removeServer'), icon: Trash2, danger: true, onSelect: () => deleteServer(server) })
    return items
  }

  function menu(anchor: MenuAnchor, row: Resource) {
    choose(row)
    openContextMenu(anchor, actions(row))
  }

  // Scroll the virtual slot into the viewport before transferring focus.
  function focusRow(index: number) {
    const el = scroll.current
    if (!el || !rows[index]) return
    const y = index * rowH
    if (y < el.scrollTop) el.scrollTop = y
    else if (y + rowH > el.scrollTop + el.clientHeight) el.scrollTop = y + rowH - el.clientHeight
    setScrollTop(el.scrollTop)
    requestAnimationFrame(() => el.querySelector<HTMLElement>('[data-tree-index="' + index + '"]')?.focus({ preventScroll: true }))
  }

  function navigate(e: KeyboardEvent<HTMLButtonElement>, row: Row, index: number) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    if (e.key === 'ArrowUp' && index === 0) input.current?.focus()
    else if (e.key === 'ArrowUp') focusRow(index - 1)
    else if (e.key === 'ArrowDown') focusRow(index + 1)
    else if (e.key === 'Home') focusRow(0)
    else if (e.key === 'End') focusRow(rows.length - 1)
    else if (row.kind !== 'add' && e.key === 'Enter') {
      choose(row)
      if (row.kind === 'server' || row.kind === 'agent') openSession(row)
      else expand([row.key], open[row.key] === false)
    } else if ((row.kind === 'workspace' || row.kind === 'project') &&
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      expand([row.key], e.key === 'ArrowRight')
    } else return
    e.preventDefault()
  }

  const selectedHosts = selectedList.length

  function resource(row: Row, index: number) {
    const style = { top: index * rowH, height: rowH }
    if (row.kind === 'add') {
      return <div key={row.key} className="dr-item" data-kind="add" style={style}>
        <button data-tree-index={index} onKeyDown={e => navigate(e, row, index)}
          onClick={() => openDialog({ kind: 'workspace', projectId: row.project.id })}>
          <Plus size={16} />{t('tree.addWorkspace')}
        </button>
      </div>
    }
    const { name: label, id } = resourceData(row)
    const selected = selection.kind === row.kind && selection.id === id
    const fold = row.kind === 'workspace' || row.kind === 'project'
    const expanded = fold && open[row.key] !== false
    const shortcut = shortcutFor(row)
    const Shortcut = shortcut.icon
    let icon: ReactNode
    let meta: ReactNode
    let extra: ReactNode
    let leading: ReactNode
    let title = label
    if (row.kind === 'project') {
      icon = <Folder size={17} data-tone={row.tone} />
      extra = <span className="dr-number">{row.count}</span>
    } else if (row.kind === 'workspace') {
      const { server, workspace } = row
      const host = server?.name ?? t('tree.missingServer')
      const path = label === host ? workspace.remotePath : host + ' · ' + workspace.remotePath
      title += ' · ' + path
      icon = <ServerIcon size={16} />
      meta = <><i className="d-dot" data-live={!!connections[workspace.serverId]?.connected} />{path}</>
    } else if (row.kind === 'agent') {
      const { agent, workspace } = row
      const disconnected = !connections[workspace.serverId]?.connected
      const state = disconnected ? 'other' : taskState(agent)
      const cli = cliName(agent.command)
      const status = statusLabel({ agent, state, disconnected }, t)
      icon = <CliMark cli={cli} />
      title = [label, cli, status, agent.tmuxSession, !disconnected && agent.progressText].filter(Boolean).join(' · ')
      meta = <span className="dr-agent-state" data-state={state}><i className="d-dot" />{status}</span>
      leading = <input type="checkbox" title={t('tree.includeInBroadcast')}
        aria-label={t('tree.includeInBroadcast') + ' · ' + label} checked={targets.has(agent.id)}
        onChange={() => toggleBroadcastTarget({ agentId: agent.id, serverId: '', session: '' })} />
    } else {
      const { server } = row
      const local = isLocalKind(server.kind)
      const desktop = isDesktopKind(server.kind)
      const HostIcon = local ? Laptop : desktop ? Monitor : ServerIcon
      const endpoint = local ? t(server.kind === 'local' ? 'tree.thisComputer' : 'tree.thisComputerWin')
        : desktop ? t('tree.desktopHost') + ' · ' + server.host : (server.username ? server.username + '@' : '') + server.host
      title += ' · ' + endpoint
      icon = <HostIcon size={17} />
      meta = <>{!desktop && <i className="d-dot" data-live={!!connections[server.id]?.connected} />}{endpoint}</>
      leading = <input type="checkbox" title={t('tree.selectServer')} disabled={batchBusy}
        aria-label={t('tree.selectServer') + ' · ' + label} checked={selectedServers.includes(server.id)}
        onChange={() => toggleServerSelected(server.id)} />
    }
    return <div className="dr-item" key={row.key} style={style} data-kind={row.kind} data-selected={selected}
      onContextMenu={e => menu(e, row)}>
      {fold ? <button type="button" className="dr-fold" aria-expanded={expanded} aria-label={label}
        onClick={() => expand([row.key], !expanded)}><ChevronRight size={15} /></button> : leading}
      <button type="button" data-tree-index={index} className="dr-name" title={title} aria-pressed={selected}
        onClick={() => choose(row)} onKeyDown={e => navigate(e, row, index)}
        onDoubleClick={() => {
          if (row.kind === 'agent' || row.kind === 'server') openSession(row)
          else expand([row.key], !expanded)
        }}>
        {icon}
        <span className="dr-label">
          <span>{label}</span>
          {meta && <small>{meta}</small>}
        </span>
        {fold && row.alerts > 0 && <span className="dr-alert" title={t('tree.needsAttention', { n: row.alerts })}>{row.alerts}</span>}
        {extra}
      </button>
      <Action title={shortcut.label} className="dr-quick" onClick={shortcut.onSelect}>
        <Shortcut size={16} />
      </Action>
      <button className="dr-action" aria-label={t('common.more') + ' · ' + label} aria-haspopup="menu"
        title={t('common.more')} onClick={e => menu(anchorBelow(e.currentTarget), row)}>
        <Ellipsis size={17} />
      </button>
    </div>
  }

  return (
    <aside className="d-resources" aria-label={t('desk.tree')}>
      <header>
        <h2>{t('desk.tree')}</h2>
        {projects && keys.length > 0 && <>
          <Action title={t('tree.collapseAll')} onClick={() => expand(keys, false)}><ChevronsDownUp size={16} /></Action>
          <Action title={t('tree.expandAll')} onClick={() => expand(keys, true)}><ChevronsUpDown size={16} /></Action>
        </>}
        <Action title={t('common.close')} onClick={toggleSidebar}><X size={17} /></Action>
      </header>
      <div className="dr-search">
        <Search size={16} />
        <input ref={input} autoFocus={floating && !touch} value={search} placeholder={t('tree.filter')} spellCheck={false} aria-label={t('tree.filter')}
          onChange={e => filter(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape' && search) {
              e.preventDefault()
              filter('')
            } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
              e.preventDefault()
              focusRow(0)
            }
          }} />
        {search && <Action title={t('tree.clear')} onClick={() => { filter(''); input.current?.focus() }}><X size={15} /></Action>}
      </div>
      <div className="dr-tabs">
        {(['projects', 'servers'] as const).map(id => {
          const count = id === 'projects' ? projectCount : serverCount
          return <button key={id} aria-pressed={sidebarTab === id} onClick={() => setSidebarTab(id)}>
            <span>{t(id === 'projects' ? 'overview.projects' : 'overview.hosts')}</span>
            <small data-match={!!q && count > 0}>{count}</small>
          </button>
        })}
      </div>
      {!projects && selectedHosts > 0 && <div className="dr-batch" aria-busy={batchBusy}>
        <span>{t('tree.selected', { n: selectedHosts })}</span>
        <Action title={t('tree.testConnection')} disabled={batchBusy} onClick={() => batch(testSelected)}><Zap size={15} /></Action>
        <Action title={t('tree.disconnect')} disabled={batchBusy || !sshHosts.length} onClick={() => batch(disconnectSelected)}><Unplug size={15} /></Action>
        <Action title={t('tree.removeServer')} disabled={batchBusy} className="dr-danger" onClick={() => batch(removeSelected)}><Trash2 size={15} /></Action>
        <Action title={t('tree.clearSelection')} disabled={batchBusy} onClick={clearServerSelection}><X size={15} /></Action>
      </div>}
      <div ref={scroll} className="dr-scroll" onScroll={e => setScrollTop(e.currentTarget.scrollTop)}>
        {rows.length ? <div className="dr-rows" style={{ height: total }}>
          {visible.map((row, i) => resource(row, i + first))}
        </div> : <div className="dr-empty">
          {q ? <Search size={24} /> : projects ? <Folder size={24} /> : <ServerIcon size={24} />}
          <span>{t(q ? 'palette.noMatches' : projects ? 'tree.noProjects' : 'tree.getStarted')}</span>
          {q && <button className="d-text" onClick={() => filter('')}>{t('overview.clear')}</button>}
        </div>}
      </div>
      <footer>
        {projects && broadcastTargets.length > 0 && <button className="d-btn" onClick={() => setRightPanel('broadcast')}>
          <Radio size={16} /><span>{t('panel.broadcast')} · {broadcastTargets.length}</span>
        </button>}
        <button className="d-btn" onClick={() => openDialog(projects ? { kind: 'project' } : { kind: 'server' })}>
          <Plus size={17} /><span>{t(projects ? 'tree.addProject' : 'server.addHost')}</span>
        </button>
      </footer>
    </aside>
  )
}

function Action({ title, children, className, onClick, disabled }: {
  title: string
  children: ReactNode
  className?: string
  onClick: () => void
  disabled?: boolean
}) {
  return <button type="button" className={'dr-action ' + (className ?? '')}
    aria-label={title} title={title} onClick={onClick} disabled={disabled}>{children}</button>
}
