import {
  Activity, ArrowLeft, ArrowRight, Bot, Ellipsis, FileCode2, FolderOpen, FolderPlus, Laptop, Layers, Link2, Link2Off, LoaderCircle,
  Monitor, PanelRight, Pencil, Plus, Server as ServerIcon, SquareTerminal, Trash2, Zap,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { errText, servers } from '../../lib/api'
import type { TFunc } from '../../lib/i18n'
import type { Task } from '../../lib/overview'
import { statusLabel } from '../../lib/agentStatus'
import { usePanelWidth } from '../../lib/usePanelWidth'
import { Splitter } from '../Splitter'
import { HostRuntime } from '../TmuxHealth'
import { probeSummary } from '../../lib/tmuxHealth'
import { CliMark } from './CliMark'
import { isDesktopKind, isLocalKind, type Server, type Workspace } from '../../lib/types'
import { LoadFailure } from '../LoadFailure'
import { useAppStore } from '../../store/useAppStore'
import { confirmAction } from '../../store/useConfirm'
import { anchorBelow, openContextMenu, separator, type MenuItem } from '../../store/useContextMenu'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { hostTool, openTools, useDesktopNav } from './navigation'
import { HostViews } from './HostViews'
import { FleetMeters } from '../Fleet'
import { useHostInventory } from '../useHostInventory'
import { HostInventory, type CloudLinks } from '../HostInventory'
import type { Reading } from '../../lib/fleet'
import './hosts.css'

function address(server: Server, t: TFunc) {
  if (server.kind === 'local') return t('tree.thisComputer')
  if (server.kind === 'localwin') return t('tree.thisComputerWin')
  const { username, host, port } = server
  const name = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host
  const user = username && !isDesktopKind(server.kind) ? username + '@' : ''
  return user + name + (port && (port !== 22 || isDesktopKind(server.kind)) ? ':' + port : '')
}

function openShell(server: Server) {
  const store = useAppStore.getState()
  store.select({ kind: 'server', id: server.id })
  store.openTab({ kind: 'shell', title: server.name, serverId: server.id,
    workspaceId: '', agentId: '', tmuxSession: '' })
}

const sessionIcons = { shell: SquareTerminal, agent: Bot, tmux: Layers, command: SquareTerminal,
  editor: FileCode2, files: FolderOpen, desktop: Monitor }

function HostSessions({ id }: { id: string }) {
  const t = useT()
  const tabs = useAppStore(s => s.tabs).filter(tab => tab.serverId === id)
  const active = useAppStore(s => s.activeTabId)
  if (!tabs.length) return null
  return <section className="d-host-sessions">
    <h3>{t('phone.sessions')} · {tabs.length}</h3>
    {tabs.map((tab, i) => {
      const Icon = sessionIcons[tab.kind]
      const status = tab.status === 'error' ? t('term.openFailed')
        : tab.status === 'closed' ? t('serverDetail.disconnected')
        : tab.status === 'opening' ? t('desktop.pane.connecting') : ''
      return <button key={tab.id} title={tab.error || tab.title} aria-current={tab.id === active || undefined}
        onClick={() => {
          const store = useAppStore.getState()
          store.setActiveTab(tab.id)
          store.setOverview(false)
        }}>
        <Icon size={16}/>
        <span className="truncate">{tab.kind === 'shell' ? t('overview.terminal') + ' ' + (i+1) : tab.title}</span>
        {status && <small>{status}</small>}
        <ArrowRight size={14}/>
      </button>
    })}
  </section>
}

type HostsProps = {
  available: number
  active: boolean
  tasks: Task[]
  onFilter: (hostId: string, workspace?: Workspace, agentId?: string) => void
}

function HostRow({ server, count, connected, selected, choose, reading, checkbox, group }: {
  checkbox: ReactNode
  group: string
  reading?: Reading
  choose: () => void
  selected: boolean
  server: Server
  count: number
  connected: boolean
}) {
  const t = useT()
  const open = useDialogs((s) => s.open)
  const { id, name, kind } = server
  const connecting = useAppStore((s) => !connected && s.connState[id]?.state === 'connecting')
  const [busy, setBusy] = useState(false)
  const local = isLocalKind(kind)
  const desktop = isDesktopKind(kind)
  const rdp = server.desktopOs === 'windows'
  const ssh = !local && !desktop
  const HostIcon = desktop ? Monitor : local ? Laptop : ServerIcon
  const ConnectionIcon = connected ? Link2Off : Link2
  const connectLabel = t(connected ? 'tree.disconnect' : 'tree.connect')
  const editLabel = t(local ? 'tree.editThisHost' : 'tree.editServer')
  const endpoint = address(server, t)
  const pending = connecting || busy
  const status = local
    ? t(connected ? 'serverDetail.ready' : 'serverDetail.unavailable')
    : connecting ? t('desktop.pane.connecting')
    : t(connected ? 'serverDetail.connected' : 'serverDetail.disconnected')

  function launch(tab: 'files' | 'desktop') {
    const { select, openTab } = useAppStore.getState()
    select({ kind: 'server', id })
    openTab({
      kind: tab, title: name, serverId: id, workspaceId: '', agentId: '', tmuxSession: '',
      command: tab === 'desktop' ? (rdp ? 'rdp:' : 'vnc:') + (server.port || (rdp ? 3389 : 5900)) : '',
    })
  }

  async function run(action: 'test' | 'connect' | 'disconnect') {
    const { refreshConnections, toast } = useAppStore.getState()
    setBusy(true)
    try {
      if (action === 'test') {
        const p = await servers.test(id)
        if (p.ok) toast(p.tmux && !p.tmux.available ? 'warn' : 'ok', desktop ? p.os :
          t('toast.testOkFull', { name, ms: p.latencyMs, os: p.os || t('common.unknownOS'), tmux: probeSummary(p, t) }))
        else toast('error', t('toast.testFailed', { name, error: p.error }))
      } else if (action === 'disconnect') {
        await servers.disconnect(id)
      } else {
        await servers.connect(id)
        toast('ok', t('toast.connectedTo', { name }))
      }
    } catch (e) {
      toast('error', errText(e))
    } finally {
      await refreshConnections()
      setBusy(false)
    }
  }

  async function remove() {
    const ok = await confirmAction({
      title: t('confirm.removeServer.title', { name }),
      message: t('confirm.removeServer.message'),
      points: [t('confirm.removeServer.credentials'), t('confirm.removeServer.terminals')],
      reassurance: t('confirm.removeServer.reassurance'),
      confirmLabel: t('tree.removeServer'),
    })
    if (!ok) return
    const { refreshSnapshot, toast } = useAppStore.getState()
    try {
      await servers.remove(id)
      await refreshSnapshot()
      toast('ok', t('toast.removed', { name }))
    } catch (e) {
      toast('error', errText(e))
    }
  }

  function menu(): MenuItem[] {
    const store = useAppStore.getState()
    const items: MenuItem[] = [
      { label: t('panel.detail'), icon: PanelRight, onSelect: () => {
        store.select({ kind: 'server', id })
        openTools('detail')
      } },
      { label: t(local ? 'tree.checkThisComputer' : 'tree.testConnection'), icon: Zap,
        disabled: pending, onSelect: () => run('test') },
    ]
    if (!desktop) {
      items.push({ label: t('tools.metrics'), icon: Activity, onSelect: () => {
        store.select({ kind: 'server', id })
        openTools('metrics')
      } })
      items.push({ label: t('tree.browseFiles'), icon: FolderOpen, onSelect: () => launch('files') })
      if (store.snapshot.projects.length) {
        items.push({ label: t('tree.addWorkspace'), icon: FolderPlus,
          onSelect: () => open({ kind: 'workspace', serverId: id }) })
      }
    }
    if (ssh) {
      const unavailable = store.desktopSupport[id] === false
      items.push({ label: t('tree.openDesktop'), icon: Monitor, disabled: unavailable,
        hint: unavailable ? t('tree.openDesktop.none') : undefined,
        onSelect: () => open({ kind: 'desktop', server }) })
    }
    items.push(separator, {
      label: t(local ? 'tree.removeThisHost' : 'tree.removeServer'), icon: Trash2,
      danger: true, disabled: pending, onSelect: remove,
    })
    return items
  }

  return (
    <li className="d-host-row" data-selected={selected} onContextMenu={(e) => openContextMenu(e, menu())}>
      {checkbox}
      <button className="d-host-open" aria-pressed={selected} onClick={choose}>
        <HostIcon size={18} />
        <span className="d-host-name">
          <strong title={name}>{name}</strong>
          <small title={endpoint}>{endpoint}</small>
        </span>
        {group && <small className="fi-chip" title={group}>{group}</small>}
        {!desktop && <small className="d-host-count">{t('hosts.tasks', { n: count })}</small>}
        {/* Desktop-only hosts have no persistent SSH connection to monitor. */}
        <span className="d-host-status" data-online={!desktop && connected}>
          {desktop ? (rdp ? 'RDP' : 'VNC') : <><i />{status}</>}
        </span>

      </button>
      <div className="d-host-actions">
        {ssh && <button className="d-icon" title={connectLabel} aria-label={connectLabel + ' · ' + name}
          disabled={pending} aria-busy={pending} onClick={() => void run(connected ? 'disconnect' : 'connect')}>
          {pending ? <LoaderCircle className="animate-spin" size={17} /> : <ConnectionIcon size={17} />}
        </button>}
        {desktop && <button className="d-icon" title={t('tree.openDesktop')} aria-label={t('tree.openDesktop')}
          onClick={() => launch('desktop')}><Monitor size={17} /></button>}
        {!desktop && <button className="d-icon" title={t('tree.openShell')} aria-label={t('tree.openShell') + ' · ' + name}
          onClick={() => { choose(); openShell(server) }}><SquareTerminal size={17} /></button>}
        <button className="d-icon" title={editLabel} aria-label={editLabel + ' · ' + name}
          onClick={() => open({ kind: 'server', server })}><Pencil size={16} /></button>
        <button className="d-icon" title={t('common.more')} aria-label={t('common.more') + ' · ' + name}
          aria-haspopup="menu" onClick={(e) => openContextMenu(anchorBelow(e.currentTarget), menu())}>
          <Ellipsis size={18} />
        </button>
      </div>
      {reading && <FleetMeters server={server} reading={reading} onOpen={()=>hostTool(id,'metrics')}/>}
    </li>
  )
}

function HostDetail({ server, tasks, onFilter, back, inspectRuntime, panel }: Pick<HostsProps, 'tasks' | 'onFilter'> & {
  server: Server; back: () => void; inspectRuntime: boolean; panel?: ReturnType<typeof usePanelWidth>
}) {
  const t = useT()
  const { id, name, kind } = server
  const snapshot = useAppStore(s => s.snapshot)
  const connected = useAppStore(s => s.connections[id]?.connected)
  const failure = useAppStore(s => s.connState[id])
  const open = useDialogs(s => s.open)
  const desktop = isDesktopKind(kind)
  const workspaces = snapshot.workspaces.filter(w => w.serverId === id)
  const [busy, setBusy] = useState(false)
  async function connect() {
    setBusy(true)
    const store = useAppStore.getState()
    try {
      await servers.connect(id)
      await store.refreshConnections()
    } catch (e) {
      store.toast('error', errText(e))
    } finally { setBusy(false) }
  }

  return <aside className="d-detail d-host-detail" style={panel ? {flexBasis: panel.value} : undefined}>
    {panel && <Splitter {...panel} overlay invert label={t('control.controlHost')} />}
    <div className="d-detail-top d-between">
      <button className="d-icon d-back" aria-label={t('team.back')} onClick={back}><ArrowLeft size={18} /></button>
      <strong>{t('control.controlHost')}</strong>
      <button className="d-text" onClick={() => hostTool(id, 'detail')}>{t('panel.detail')}<ArrowRight size={15} /></button>
    </div>
    <div className="d-detail-body">
      <div className="d-between">
        <span className="d-machine">{isLocalKind(kind) ? address(server, t) : desktop ? server.desktopOs : 'SSH'}</span>
        {!desktop && <span className="d-host-status" data-online={!!connected}><i />{t(connected ? 'serverDetail.connected' : 'serverDetail.disconnected')}</span>}
      </div>
      <h2>{name}</h2>
      {!isLocalKind(kind) && <code>{address(server, t)}</code>}
      {failure?.state === 'error' && <p role="alert" className="text-danger">{failure.detail}</p>}
      <HostSessions id={id} />
      {desktop ? <button className="d-btn mt-4" onClick={() => hostTool(id, 'detail')}>{t('tree.openDesktop')}</button> : <>
        <div className="am-task-actions my-4">
          {!connected && <button className="d-btn d-primary" disabled={busy} onClick={() => void connect()}>{t('tree.connect')}</button>}
          <button className="d-btn d-primary" onClick={() => openShell(server)}>
            <SquareTerminal size={15}/>{t('overview.open')}
          </button>
          <button className="d-btn" onClick={() => onFilter(id)}>{t('hosts.viewTasks')} · {tasks.length}</button>
          <button className="d-btn" onClick={() => hostTool(id, 'metrics')}><Activity size={15} />{t('tools.metrics')}</button>
        </div>
        {/* Sorting may change the suggested selection. A tmux probe is an
            active SSH operation, so wait for an explicit host selection. */}
        {connected && (isLocalKind(kind) || inspectRuntime) && <HostRuntime serverId={id} />}
        <div className="am-task-links mt-2">
          <button onClick={() => hostTool(id, 'tmux')}>{t('tools.tmux')}</button>
          <button onClick={() => hostTool(id, 'toolkit')}>{t('tools.toolkit')}</button>
        </div>
        <div className="d-between mt-5">
          <strong>{t('panel.workspacesCount', { n: workspaces.length })}</strong>
          <button className="d-icon" aria-label={t(snapshot.projects.length ? 'workspace.new' : 'project.new')}
            onClick={() => open(snapshot.projects.length ? { kind: 'workspace', serverId: id } : { kind: 'project' })}><Plus size={16} /></button>
        </div>
        {!workspaces.length && <button className="d-text mt-3" onClick={() => open(snapshot.projects.length
          ? { kind: 'workspace', serverId: id } : { kind: 'project' })}>{t(snapshot.projects.length ? 'workspace.new' : 'project.new')}</button>}
        {workspaces.map(ws => {
          const members = tasks.filter(a => a.workspace.id === ws.id)
          const project = snapshot.projects.find(p => p.id === ws.projectId)
          return <section className="d-host-work" key={ws.id}>
            <button onClick={() => onFilter(id, ws)} title={ws.remotePath}>
              <strong>{project?.name} / {ws.name || ws.remotePath}</strong>
              <small>{ws.remotePath}</small>
            </button>
            {members.map(item => <button key={item.agent.id} data-state={item.state} onClick={() => onFilter(id, ws, item.agent.id)}>
              <CliMark cli={item.cli} /><span className="truncate">{item.agent.name}</span>
              <span className="d-state">{statusLabel(item, t)}</span>
            </button>)}
            {!members.length && <button className="d-text" onClick={() => open({ kind: 'agent', workspaceId: ws.id })}>{t('agent.new')}</button>}
          </section>
        })}
      </>}
    </div>
  </aside>
}

export function Hosts({ onFilter, active, tasks, available, ...links }: HostsProps & CloudLinks) {
  const t = useT()
  const loading = useAppStore(s => s.loading)
  const loadError = useAppStore(s => s.loadError)
  const connections = useAppStore(s => s.connections)
  const open = useDialogs(s => s.open)
  const model = useHostInventory(active && !loading && !loadError)
  const {reveal,pick,picked} = model
  const narrow = available < 720
  const panel = usePanelWidth('hostDetail', 292, Math.min(620, available - 408),
    Math.max(336, Math.round(available * .34)))
  const requested = useDesktopNav(s => s.hostId)
  const byHost = useMemo(() => {
    const map = new Map<string, Task[]>()
    for (const task of tasks) {
      const rows = map.get(task.host.id) ?? []
      rows.push(task)
      map.set(task.host.id, rows)
    }
    return map
  }, [tasks])

  useEffect(() => {
    if (requested && active) {
      reveal(requested)
      useAppStore.getState().select({ kind: 'server', id:requested })
      useDesktopNav.setState({ hostId: '' })
    }
  }, [requested,active,reveal])

  const automatic = !narrow && model.view==='list' && !model.batch && !picked && model.rows.length===1
  const current = model.detail ?? (automatic ? model.rows[0] : undefined)
  const target = model.view==='list' && !model.batch ? current?.id ?? model.paging.items[0]?.id : undefined
  useEffect(() => {
    if (active && !requested) useDesktopNav.setState({ focusedHost: target ?? '' })
  }, [active,target,requested])

  function choose(id:string){
    pick(id)
    useAppStore.getState().select({kind:'server',id})
  }

  return <div className="d-hosts">
    <header className="d-header">
      <HostViews view="hosts" serverId={target}/>
      {model.view!=='cloud' && <button className="d-btn d-primary" aria-label={t('server.addHost')} title={t('server.addHost')}
        disabled={!!loadError || loading} onClick={()=>open({kind:'server',onSaved:s=>{reveal(s.id);choose(s.id)}})}>
        <Plus size={17}/><span>{t('server.addHost')}</span>
      </button>}
    </header>
    <div className="d-home" data-single={narrow || undefined} data-picked={model.rows.length>1||undefined}>
      <div className="fi-pane" hidden={!!current && narrow}>
        {loadError ? <LoadFailure error={loadError}/> : loading ? <p className="fi-blank">{t('common.loading')}</p> :
        <HostInventory model={model} {...links} inspect={model.inspect}
          render={(server,checkbox,group)=><HostRow key={server.id} server={server} selected={server.id===current?.id}
            reading={model.fleet.items.get(server.id)} checkbox={checkbox} group={group}
            count={byHost.get(server.id)?.length??0} connected={!!connections[server.id]?.connected} choose={()=>choose(server.id)}/>}/>}
      </div>
      {active && current && <HostDetail panel={narrow?undefined:panel} key={current.id} server={current}
        inspectRuntime={picked===current.id} onFilter={onFilter} tasks={byHost.get(current.id)??[]} back={()=>pick('')}/>}
    </div>
  </div>
}
