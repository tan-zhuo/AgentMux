import clsx from 'clsx'
import {
  Activity, Bot, Boxes, ChevronLeft, ChevronRight, ClipboardCopy, Ellipsis, Folder, FolderOpen,
  Laptop, Link2, Link2Off, LoaderCircle, Monitor, PanelsTopLeft, Pencil, Plus, Radio,
  Search, Server as ServerIcon, Terminal, Trash2, Wrench, X, Zap, type LucideIcon,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CliMark } from '../desktop/CliMark'
import { statusLabel } from '../../lib/agentStatus'
import { errText, servers, tree } from '../../lib/api'
import { copyText } from '../../lib/clipboard'
import type { TFunc } from '../../lib/i18n'
import { cliName, taskState } from '../../lib/overview'
import { isDesktopKind, isLocalKind, type Agent, type Server, type Workspace } from '../../lib/types'
import { probeSummary } from '../../lib/tmuxHealth'
import { FleetMeters, FleetToolbar } from '../Fleet'
import { useFleet } from '../useFleet'
import { HostRuntime } from '../TmuxHealth'
import { hostTool } from '../desktop/navigation'
import { LoadFailure } from '../LoadFailure'
import { useAppStore, type Selection } from '../../store/useAppStore'
import { confirmAction, type ConfirmRequest } from '../../store/useConfirm'
import { anchorBelow, openContextMenu, separator, type MenuItem } from '../../store/useContextMenu'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'

const link = 'inline-flex min-h-11 items-center justify-center gap-1 px-1 text-[15px] font-medium text-accent active:opacity-60'

function hostIcon(s: Server) {
  return isLocalKind(s.kind) ? Laptop : isDesktopKind(s.kind) ? Monitor : ServerIcon
}

function address(s: Server, t: TFunc) {
  if (s.kind === 'local') return t('tree.thisComputer')
  if (s.kind === 'localwin') return t('tree.thisComputerWin')
  const host = s.host.includes(':') && !s.host.startsWith('[') ? '[' + s.host + ']' : s.host
  const user = s.username && !isDesktopKind(s.kind) ? s.username + '@' : ''
  return user + host + (s.port && (s.port !== 22 || isDesktopKind(s.kind)) ? ':' + s.port : '')
}

function HostStatus({ server }: { server: Server }) {
  const t = useT()
  const online = useAppStore((s) => !!s.connections[server.id]?.connected)
  if (isDesktopKind(server.kind)) return server.desktopOs === 'windows' ? 'RDP' : 'VNC'
  return (
    <span className={clsx('inline-flex items-center gap-1.5', online && 'text-ok')}>
      <span className="size-1.5 rounded-full bg-current" />
      {isLocalKind(server.kind)
        ? t(online ? 'serverDetail.ready' : 'serverDetail.unavailable')
        : t(online ? 'serverDetail.connected' : 'serverDetail.disconnected')}
    </span>
  )
}

function More({ items, name }: { items: MenuItem[]; name: string }) {
  const t = useT()
  return (
    <button className="ph-icon" aria-label={t('common.more') + ' · ' + name} aria-haspopup="menu"
      onClick={(e) => openContextMenu(anchorBelow(e.currentTarget), items)}>
      <Ellipsis size={22} />
    </button>
  )
}

function Row({ icon: Icon, cli, title, subtitle, note, onClick, menu, children }: {
  children?:ReactNode
  icon: LucideIcon; cli?: string; title: string; subtitle: string; note?: ReactNode; onClick: () => void; menu?: MenuItem[]
}) {
  return (
    <li className="ph-row">
      <button onClick={onClick} className="ph-pick">
        {cli ? <CliMark cli={cli} /> : <span className="ph-glyph"><Icon size={21} /></span>}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <strong className="flex-1 truncate">{title}</strong>
            {note && <span className="flex items-center text-[13px] whitespace-nowrap text-ink-300 tabular-nums">{note}</span>}
          </span>
          <small className="block truncate">{subtitle}</small>
        </span>
        {!menu && <ChevronRight size={17} />}
      </button>
      {menu && <More items={menu} name={title} />}
      {children}
    </li>
  )
}

function Blank({ icon: Icon, text, children }: { icon: LucideIcon; text: string; children?: ReactNode }) {
  return (
    <div className="ph-blank">
      <span className="ph-glyph"><Icon size={32} strokeWidth={1.6} /></span>
      <p>{text}</p>
      {children}
    </div>
  )
}

function Action({ icon: Icon, label, onClick, disabled, busy }: {
  icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean; busy?: boolean
}) {
  return (
    <button className="flex min-h-[70px] min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-xl px-1 py-2 text-[13px] font-medium text-ink-200 active:bg-(--phone-tint) disabled:opacity-50"
      disabled={disabled} aria-busy={busy} onClick={onClick}>
      {busy ? <LoaderCircle size={21} className="animate-spin text-accent" /> : <Icon size={21} className="text-accent" />}
      {label}
    </button>
  )
}

function HostActions({ server, workspace }: { server: Server; workspace?: Workspace }) {
  const t = useT()
  const connected = useAppStore((s) => !!s.connections[server.id]?.connected)
  const [busy, setBusy] = useState<'test' | 'connect' | null>(null)
  const desktop = isDesktopKind(server.kind)
  const windows = server.desktopOs === 'windows'
  const id = server.id

  function launch(kind: 'shell' | 'files' | 'desktop') {
    const { select, openTab } = useAppStore.getState()
    select(workspace ? { kind: 'workspace', id: workspace.id } : { kind: 'server', id })
    openTab({
      kind, serverId: id, title: workspace?.name ?? server.name, workspaceId: workspace?.id ?? '',
      agentId: '', tmuxSession: '',
      command: kind === 'desktop' ? (windows ? 'rdp:' : 'vnc:') + (server.port || (windows ? 3389 : 5900))
        : kind === 'files' ? workspace?.remotePath ?? '' : '',
    })
  }

  async function check(action: 'test' | 'connect') {
    const { toast, refreshConnections } = useAppStore.getState()
    setBusy(action)
    try {
      if (action === 'test') {
        const probe = await servers.test(id)
        if (probe.ok) toast(probe.tmux && !probe.tmux.available ? 'warn' : 'ok', desktop ? probe.os :
          t('toast.testOkFull', { name: server.name, ms: probe.latencyMs, os: probe.os || t('common.unknownOS'), tmux: probeSummary(probe, t) }))
        else toast('error', t('toast.testFailed', { name: server.name, error: probe.error }))
      } else if (connected) {
        await servers.disconnect(id)
      } else {
        await servers.connect(id)
        toast('ok', t('toast.connectedTo', { name: server.name }))
      }
    } catch (e) {
      toast('error', errText(e))
    } finally {
      await refreshConnections()
      setBusy(null)
    }
  }

  return (
    <div className="mt-4 flex items-stretch border-t border-(--phone-border) pt-2">
      {desktop ? <Action icon={Monitor} label={t('tree.openDesktop')} onClick={() => launch('desktop')} /> : <>
        <Action icon={Terminal} label={t('overview.terminal')} onClick={() => launch('shell')} />
        <Action icon={FolderOpen} label={t('phone.files')} onClick={() => launch('files')} />
        {!workspace && !isLocalKind(server.kind) &&
          <Action icon={connected ? Link2Off : Link2} label={t(connected ? 'serverDetail.disconnect' : 'serverDetail.connect')}
            disabled={!!busy} busy={busy === 'connect'} onClick={() => void check('connect')} />}
      </>}
      {!workspace && <Action icon={Zap} label={t('serverDetail.test')} disabled={!!busy} busy={busy === 'test'} onClick={() => void check('test')} />}
    </div>
  )
}

async function remove(request: ConfirmRequest, run: () => Promise<void>) {
  if (!await confirmAction(request)) return
  const { refreshSnapshot, toast } = useAppStore.getState()
  try {
    await run()
    await refreshSnapshot()
  } catch (e) {
    toast('error', errText(e))
  }
}

function AgentRow({ agent, workspace, onDetails, inspect }: { inspect: (id: string) => void; agent: Agent; workspace: Workspace; onDetails: () => void }) {
  const t = useT()
  const open = useDialogs((s) => s.open)
  const connected = useAppStore((s) => !!s.connections[workspace.serverId]?.connected)
  const selected = useAppStore((s) => s.broadcastTargets.some((target) => target.agentId === agent.id))
  const state = connected ? taskState(agent) : 'other'
  const label = statusLabel({ agent, state, disconnected: !connected }, t)
  return (
    <Row icon={Bot} cli={cliName(agent.command)} title={agent.name} subtitle={cliName(agent.command) || agent.tmuxSession}
      note={<span className={clsx(state === 'waiting' && 'text-warn', state === 'working' && 'text-ok', state === 'review' && 'text-accent')}>{label}</span>}
      onClick={() => inspect(agent.id)}
      menu={[
        { label: t('panel.detail'), icon: PanelsTopLeft, onSelect: onDetails },
        { label: t('tree.editAgent'), icon: Pencil, onSelect: () => open({ kind: 'agent', agent }) },
        { label: t(selected ? 'tree.removeFromBroadcast' : 'tree.addToBroadcast'), icon: Radio,
          onSelect: () => useAppStore.getState().toggleBroadcastTarget({ agentId: agent.id, serverId: '', session: '' }) },
      ]} />
  )
}

type Tab = 'hosts' | 'projects'

export function PhoneResources({ onTools, inspect, active }: { onTools: () => void; inspect: (id: string) => void; active: boolean }) {
  const t = useT()
  const open = useDialogs((s) => s.open)
  const snapshot = useAppStore((s) => s.snapshot)
  const desktopSupport = useAppStore((s) => s.desktopSupport)
  const loadError = useAppStore(s => s.loadError)
  const loading = useAppStore(s => s.loading)
  const [tab, setTab] = useState<Tab>('hosts')
  const [search, setSearch] = useState('')
  const [detail, setDetail] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const hosts = tab === 'hosts'
  const host = snapshot.servers.find((s) => hosts && s.id === detail)
  const fleet = useFleet(active && hosts && !loading && !loadError && !host)
  const project = snapshot.projects.find((p) => !hosts && p.id === detail)
  const parent = host ?? project
  const groups = useMemo(() => {
    const byProject = new Map<string, Workspace[]>()
    const byWorkspace = new Map<string, Agent[]>()
    for (const w of snapshot.workspaces) {
      if (!byProject.has(w.projectId)) byProject.set(w.projectId, [])
      byProject.get(w.projectId)!.push(w)
    }
    for (const a of snapshot.agents) {
      if (!byWorkspace.has(a.workspaceId)) byWorkspace.set(a.workspaceId, [])
      byWorkspace.get(a.workspaceId)!.push(a)
    }
    return { byProject, byWorkspace }
  }, [snapshot.workspaces, snapshot.agents])
  // Only retain IDs. An edit, move or deletion can arrive from another client.
  const workspaces = host ? snapshot.workspaces.filter((w) => w.serverId === host.id)
    : project ? groups.byProject.get(project.id) ?? [] : []
  const workspace = workspaces.find((w) => w.id === workspaceId)
  const connected = useAppStore(s => host && s.connections[host.id]?.connected)
  const server = workspace ? snapshot.servers.find((s) => s.id === workspace.serverId) : host
  const agents = workspace ? groups.byWorkspace.get(workspace.id) ?? [] : []
  const selected = workspace ?? parent
  const canAddWorkspace = snapshot.servers.some((s) => !isDesktopKind(s.kind))
  const query = search.trim().toLowerCase()
  const hit = (...fields: string[]) => fields.some((field) => field?.toLowerCase().includes(query))
  const agentMatches = (a: Agent) => hit(a.name, a.tmuxSession, cliName(a.command))
  const matchingAgent = (w: Workspace) => groups.byWorkspace.get(w.id)?.find(agentMatches)
  const workspaceMatches = (w: Workspace) => hit(w.name, w.remotePath) || !!matchingAgent(w)
  const childMatch = !!(query && project && !hit(project.name, project.description))
  const scroll = useRef<HTMLElement>(null)
  const offsets = useRef(new Map<string, number>())
  const screen = selected?.id ?? tab

  useEffect(() => {
    if (detail && !parent) setDetail('')
    if (workspaceId && !workspace) setWorkspaceId('')
  }, [detail, parent, workspaceId, workspace])

  // Keep the user's place when returning from a workspace or a long host list.
  useLayoutEffect(() => {
    const el = scroll.current
    if (el) el.scrollTop = offsets.current.get(screen) ?? 0
  }, [screen])

  useEffect(() => {
    function back(event: Event) {
      if (event.defaultPrevented || !scroll.current?.getClientRects().length) return
      if (workspace) setWorkspaceId('')
      else if (parent) setDetail('')
      else if (search) setSearch('')
      else return
      event.preventDefault()
    }
    window.addEventListener('phone:back', back)
    return () => window.removeEventListener('phone:back', back)
  }, [workspace, parent, search])

  function viewDetails(selection: Selection) {
    const { select, setRightPanel } = useAppStore.getState()
    select(selection)
    setRightPanel('detail')
  }

  function create() {
    open(hosts ? { kind: 'server' } : { kind: 'project' })
  }

  function show(id: string) {
    if (id) useAppStore.getState().select({ kind: hosts ? 'server' : 'project', id })
    setWorkspaceId('')
    setDetail(id)
  }

  function list() {
    const matchingHosts = snapshot.servers.filter((s) => !query || hit(s.name, s.host, s.username, address(s, t), ...(s.tags ?? [])))
    const foundHosts = fleet.rows(matchingHosts)
    const restricted = hosts && fleet.filter!=='all'
    const foundProjects = snapshot.projects.filter((p) => !query || hit(p.name, p.description)
      || groups.byProject.get(p.id)?.some(workspaceMatches))
    const searchLabel = t(hosts ? 'phone.findHost' : 'phone.findProject')
    const createLabel = t(hosts ? 'server.addHost' : 'project.new')
    const count = hosts ? foundHosts.length : foundProjects.length
    return <>
      <header className="ph-header gap-1">
        <h1 className="mr-auto">{t('phone.resources')}</h1>
        <button className="ph-icon" aria-label={t('phone.tools')} onClick={onTools}><Wrench size={20} /></button>
        {(count > 0 || query || restricted) && <button className="ph-icon ph-filled" aria-label={createLabel} onClick={create}><Plus size={24} /></button>}
      </header>
      <div role="group" aria-label={t('phone.resources')} className="mb-3 grid grid-cols-2 rounded-2xl bg-ink-100/5 p-1">
        {(['hosts', 'projects'] as const).map((key) => (
          <button key={key} aria-label={t(key === 'hosts' ? 'overview.hosts' : 'overview.projects')} aria-pressed={key === tab} onClick={() => { setTab(key); fleet.setFilter('all'); show('') }}
            className={clsx('flex min-h-11 items-center justify-center gap-2 rounded-xl font-medium',
              key === tab ? 'bg-(--phone-tint) text-accent ring-1 ring-accent/25' : 'text-ink-300')}>
            {t(key === 'hosts' ? 'overview.hosts' : 'overview.projects')}
            <span className="text-[13px] tabular-nums">
              {key === 'hosts' ? matchingHosts.length : foundProjects.length}
            </span>
          </button>
        ))}
      </div>
      <div className="mb-5 flex min-h-11 items-center gap-2.5 rounded-[13px] bg-ink-100/5 pl-3.5 text-ink-300 focus-within:ring-1 focus-within:ring-accent">
        <Search size={18} className="shrink-0" />
        <input aria-label={searchLabel} placeholder={searchLabel} autoCapitalize="off" autoComplete="off" spellCheck={false}
          value={search} onChange={(e) => setSearch(e.target.value)} enterKeyHint="search"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }}
          className="h-11 min-w-0 flex-1 bg-transparent pr-2 text-base text-ink-100 outline-none placeholder:text-[15px] placeholder:text-ink-300" />
        {search && <button className="ph-icon" aria-label={t('tree.clear')} onClick={() => setSearch('')}><X size={18} /></button>}
      </div>
      {hosts && <FleetToolbar fleet={fleet} hosts={matchingHosts}/>}
      {loadError ? <LoadFailure error={loadError} /> : loading ? <div className="ph-blank">{t('common.loading')}</div> : !count ? query || restricted ? <Blank icon={Search} text={t('palette.noMatches')}>
        <button className={link} onClick={() => { setSearch(''); fleet.setFilter('all') }}>{t('overview.clear')}</button>
      </Blank> : <Blank icon={hosts ? ServerIcon : Folder} text={t(hosts ? 'tree.getStarted' : 'tree.noProjects')}>
        <button className={link} onClick={create}><Plus size={18} />{createLabel}</button>
      </Blank> : (
        <ul className="ph-list">
          {hosts ? foundHosts.map((s) => {
            const reading = fleet.items.get(s.id)
            return <Row key={s.id} icon={hostIcon(s)} title={s.name} subtitle={address(s, t)}
              note={<HostStatus server={s} />} onClick={() => show(s.id)}>
              {reading && <FleetMeters server={s} reading={reading} onOpen={() => {
                const store = useAppStore.getState()
                store.select({kind:'server',id:s.id})
                store.setRightPanel('metrics')
              }}/>}
            </Row>
          }) : foundProjects.map((p) => {
            const spaces = groups.byProject.get(p.id) ?? []
            const total = spaces.reduce((sum, w) => sum + (groups.byWorkspace.get(w.id)?.length ?? 0), 0)
            return <Row key={p.id} icon={Folder} title={p.name}
              subtitle={t('transfer.count.workspaces') + ' ' + spaces.length + '  ·  Agent ' + total}
              onClick={() => show(p.id)} />
          })}
        </ul>
      )}
    </>
  }

  function menu(): MenuItem[] {
    if (workspace) return [
      { label: t('files.menu.copyPath'), icon: ClipboardCopy, onSelect: async () => {
        const ok = await copyText(workspace.remotePath)
        useAppStore.getState().toast(ok ? 'ok' : 'error', ok ? t('term.copied', { n: workspace.remotePath.length }) : t('term.copyFailed'))
      } },
      { label: t('panel.detail'), icon: PanelsTopLeft, onSelect: () => viewDetails({ kind: 'workspace', id: workspace.id }) },
      separator,
      { label: t('tree.deleteWorkspace'), danger: true, icon: Trash2, onSelect: () => remove({
        title: t('confirm.deleteWorkspace.title', { name: workspace.name }), message: t('confirm.deleteWorkspace.message'),
        reassurance: t('confirm.deleteWorkspace.reassurance'), confirmLabel: t('tree.deleteWorkspace'),
      }, () => tree.deleteWorkspace(workspace.id)) },
    ]
    if (host) return [
      { label: t('tools.detail'), icon: PanelsTopLeft, onSelect: () => viewDetails({ kind: 'server', id: host.id }) },
      isDesktopKind(host.kind) ? separator : {
        label: t('tools.metrics'), icon: Activity, onSelect: () => {
          const store = useAppStore.getState()
          store.select({ kind: 'server', id: host.id })
          store.setRightPanel('metrics')
        },
      },
      isLocalKind(host.kind) || isDesktopKind(host.kind) ? separator : {
        label: t('tree.openDesktop'), icon: Monitor, disabled: desktopSupport[host.id] === false,
        onSelect: () => open({ kind: 'desktop', server: host }),
      },
      separator,
      { label: t('tree.removeServer'), danger: true, icon: Trash2, onSelect: () => remove({
        title: t('confirm.removeServer.title', { name: host.name }), message: t('confirm.removeServer.message'),
        points: [t('confirm.removeServer.credentials'), t('confirm.removeServer.terminals')],
        reassurance: t('confirm.removeServer.reassurance'), confirmLabel: t('tree.removeServer'),
      }, () => servers.remove(host.id)) },
    ]
    if (project) return [
      { label: t('tree.deleteProject'), danger: true, icon: Trash2, onSelect: () => remove({
        title: t('confirm.deleteProject.title', { name: project.name }), message: t('confirm.deleteProject.message'),
        reassurance: t('confirm.deleteProject.reassurance'), confirmLabel: t('tree.deleteProject'),
      }, () => tree.deleteProject(project.id)) },
    ]
    return []
  }

  function workspaceList() {
    // A project can match through a nested agent. Surface that path first
    // without hiding sibling workspaces or a newly created one.
    const rows = childMatch ? [...workspaces].sort((a, b) => Number(workspaceMatches(b)) - Number(workspaceMatches(a))) : workspaces
    return <>
      <div className="mt-4 mb-2 flex min-h-11 items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t('panel.workspacesCount', { n: workspaces.length })}</h2>
        {project && (canAddWorkspace
          ? <button className={link} onClick={() => open({ kind: 'workspace', projectId: project.id })}><Plus size={18} />{t('workspace.new')}</button>
          : <button className={link} onClick={() => open({ kind: 'server' })}><Plus size={18} />{t('server.addHost')}</button>)}
      </div>
      {workspaces.length ? <ul className="ph-list">
        {rows.map((w) => {
          const peer = project ? snapshot.servers.find((s) => s.id === w.serverId)?.name ?? t('tree.missingServer')
            : snapshot.projects.find((p) => p.id === w.projectId)?.name
          const title = host && host.name === w.name && peer ? peer : w.name
          const match = childMatch ? matchingAgent(w)?.name : ''
          return <Row key={w.id} icon={Boxes} title={title} onClick={() => {
            useAppStore.getState().select({ kind: 'workspace', id: w.id })
            setWorkspaceId(w.id)
          }}
            subtitle={[match, peer !== title && peer, w.remotePath].filter(Boolean).join(' · ')}
            note={<><Bot size={16} className="mr-1.5" />{groups.byWorkspace.get(w.id)?.length ?? 0}</>} />
        })}
      </ul> : <Blank icon={Boxes} text={t(canAddWorkspace ? 'tree.noWorkspaces' : 'tree.getStarted')} />}
    </>
  }

  function agentList(ws: Workspace) {
    const rows = childMatch ? [...agents].sort((a, b) => Number(agentMatches(b)) - Number(agentMatches(a))) : agents
    return <>
      <div className="mt-4 mb-2 flex min-h-11 items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Agent <span className="text-ink-300">{agents.length}</span></h2>
        {server && <button className={link} onClick={() => open({ kind: 'agent', workspaceId: ws.id })}><Plus size={18} />{t('agent.new')}</button>}
      </div>
      {agents.length ? <ul className="ph-list">
        {rows.map((agent) => <AgentRow key={agent.id} agent={agent} workspace={ws} inspect={inspect}
          onDetails={() => viewDetails({ kind: 'agent', id: agent.id })} />)}
      </ul> : <Blank icon={Bot} text={t('overview.empty')} />}
    </>
  }

  const title = workspace && host && workspace.name === host.name
    ? snapshot.projects.find((p) => p.id === workspace.projectId)?.name ?? workspace.name
    : selected?.name
  const Icon = workspace ? Boxes : host ? hostIcon(host) : Folder
  return (
    <main ref={scroll} key={screen} onScroll={(e) => offsets.current.set(screen, e.currentTarget.scrollTop)}
      className="ph-page ph-scroll">
      {selected && parent ? <>
        <header className="ph-header gap-1">
          <button className={clsx(link, '-ml-2 mr-auto min-w-0')} aria-label={t('team.back')}
            onClick={() => workspace ? setWorkspaceId('') : setDetail('')}>
            <ChevronLeft size={22} className="shrink-0" />
            <span className="truncate">{workspace ? parent.name : t(hosts ? 'overview.hosts' : 'overview.projects')}</span>
          </button>
          <button className="ph-icon" aria-label={t(workspace ? 'tree.editWorkspace' : host ? 'tree.editServer' : 'tree.editProject')}
            onClick={() => open(workspace ? { kind: 'workspace', workspace } : host ? { kind: 'server', server: host } : { kind: 'project', project })}>
            <Pencil size={18} />
          </button>
          <More name={title ?? selected.name} items={menu()} />
        </header>
        <div className={clsx('ph-list p-4', server && 'pb-2')}>
          <div className="flex items-center gap-3">
            <span className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-(--phone-tint) text-accent"><Icon size={25} /></span>
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <h1 className="text-xl font-bold select-text">{title}</h1>
              {server && <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-ink-300">
                <HostStatus server={server} /><span className="select-text">{workspace && title !== server.name ? server.name : address(server, t)}</span>
              </p>}
              {!workspace && project?.description && <p className="mt-1 whitespace-pre-line text-ink-300 select-text">{project.description}</p>}
            </div>
          </div>
          {workspace && <p className="mt-3 text-[13px] text-ink-300 [overflow-wrap:anywhere] select-text">
            {!server && <span className="block text-warn">{t('tree.missingServer')}</span>}{workspace.remotePath}
          </p>}
          {server && <HostActions server={server} workspace={workspace} />}
        </div>
        {host && !workspace && !isDesktopKind(host.kind) && <div className="mt-3">
          {active && connected && <HostRuntime key={host.id} serverId={host.id} />}
          <div className="am-task-links">
            <button onClick={() => hostTool(host.id, 'tmux')}>{t('tools.tmux')}</button>
            <button onClick={() => hostTool(host.id, 'toolkit')}>{t('tools.toolkit')}</button>
            <button onClick={() => hostTool(host.id, 'metrics')}>{t('tools.metrics')}</button>
          </div>
        </div>}
        {workspace ? agentList(workspace) : (!host || !isDesktopKind(host.kind)) && workspaceList()}
      </> : list()}
    </main>
  )
}
