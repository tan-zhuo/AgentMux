import { TerminalTypeControl } from '../TerminalTypeControl'
import { useMemo, useRef, useState } from 'react'
import { Bot, ChevronLeft, ChevronRight, FileCode2, FolderOpen, Laptop, Layers, Monitor, Plus, Search, Server, SquareTerminal, X } from 'lucide-react'
import { hostIndex, inventoryPage, scopedHosts } from '../../lib/hostInventory'
import type { TFunc } from '../../lib/i18n'
import { phoneAddress } from './phoneAddress'
import { isDesktopKind, isLocalKind } from '../../lib/types'
import { useAppStore, type Tab } from '../../store/useAppStore'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { cliName } from '../../lib/overview'
import { BrandIcon } from '../BrandIcon'
import { HostPager } from '../HostPager'
import { TerminalArea } from '../TerminalArea'
import { TerminalKeyBar } from '../TerminalKeyBar'

const tabIcons = { agent: Bot, tmux: Layers, shell: SquareTerminal, command: SquareTerminal, files: FolderOpen, editor: FileCode2, desktop: Monitor }

function tabLabel(tab: Tab, t: TFunc) {
  if (tab.tmuxSession) return tab.tmuxSession
  switch (tab.kind) {
    case 'files': return t('phone.files')
    case 'editor': return t('phone.editor')
    case 'desktop': return t('server.kind.desktop')
    case 'command': return t('agent.command')
    case 'agent': return 'Agent'
    case 'tmux': return 'tmux'
    case 'shell': return 'Shell'
  }
}

function useTabContext(tab: Tab | undefined) {
  const t = useT()
  const snapshot = useAppStore(s => s.snapshot)
  if (!tab) return ''
  const host = snapshot.servers.find(h => h.id === tab.serverId)
  const ws = snapshot.workspaces.find(w => w.id === tab.workspaceId && w.serverId === tab.serverId)
  const project = snapshot.projects.find(p => p.id === ws?.projectId)
  return [project?.name, host?.name, ws && ws.name !== host?.name && ws.name,
    tab.kind !== 'editor' && tabLabel(tab, t)].filter(Boolean).join(' · ')
}

function TabRow({ tab }: { tab: Tab }) {
  const t = useT()
  const context = useTabContext(tab)
  const Icon = tabIcons[tab.kind]
  const command = useAppStore(s => tab.kind === 'agent' ? s.snapshot.agents.find(a => a.id === tab.agentId)?.command : undefined)
  return (
    <div className="ph-row" data-shortcut={tab.kind}>
      <button className="ph-pick" onClick={() => {
        const store = useAppStore.getState()
        store.setActiveTab(tab.id)
        store.setOverview(false)
      }}>
        <span className="ph-glyph">
          {command ? <BrandIcon brand={cliName(command)} size={21} fallback={Icon} /> : <Icon size={21} />}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate">{tab.title}</strong>
          <small className="block truncate">{context}</small>
        </span>
        <i className="ph-dot" data-tone={tab.status} />
      </button>
      <button className="ph-icon" aria-label={t('area.closeTab') + ' ' + tab.title}
        onClick={() => void useAppStore.getState().closeTab(tab.id)}><X size={18} /></button>
    </div>
  )
}

export function HostSessions({ serverId, workspaceId }: { serverId: string; workspaceId?: string }) {
  const t = useT()
  const tabs = useAppStore(s => s.tabs).filter(tab =>
    tab.serverId === serverId && (!workspaceId || tab.workspaceId === workspaceId))
  return tabs.length ? <section className="ph-host-sessions">
    <h2 className="ph-sub">{t('phone.sessions')} <small>{tabs.length}</small></h2>
    <div className="ph-list">{tabs.map(tab => <TabRow key={tab.id} tab={tab} />)}</div>
  </section> : null
}

function QuickShells({ add }: { add: () => void }) {
  const t = useT()
  const servers = useAppStore(s => s.snapshot.servers)
  const connections = useAppStore(s => s.connections)
  const [query, setQuery] = useState('')
  const [page, change] = useState(0)
  const section = useRef<HTMLElement>(null)
  // Reuse inventory matching and paging without starting a second metrics poll.
  const hosts = useMemo(() => servers.filter(s => !isDesktopKind(s.kind)), [servers])
  const searching = !!query.trim()
  const index = useMemo(() => searching ? hostIndex(hosts) : null, [hosts, searching])
  const matches = useMemo(() => index ? scopedHosts(hosts, index, '', query) : hosts, [hosts, index, query])
  const paging = inventoryPage(matches, page, 20)
  function search(value: string) {
    setQuery(value)
    change(0)
  }
  function turn(next: number) {
    change(next)
    section.current?.scrollIntoView({ block: 'start' })
  }
  return (
    <section className="pd-quick" ref={section}>
      <h2 className="ph-sub">{t('phone.quick')} <small>{matches.length}</small></h2>
      {(hosts.length > 8 || query) && <div className="pd-search">
        <Search size={17} />
        <input type="search" aria-label={t('phone.findHost')} placeholder={t('phone.findHost')}
          autoCapitalize="off" autoComplete="off" spellCheck={false} enterKeyHint="search"
          value={query} onChange={e => search(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }} />
        {query && <button className="ph-icon" aria-label={t('tree.clear')} onClick={() => search('')}><X size={18} /></button>}
      </div>}
      {query && !matches.length && <p className="ph-blank" role="status">{t('palette.noMatches')}</p>}
      <HostPager paging={paging} total={matches.length} change={turn} />
      <div className="ph-list">
        {paging.items.map(h => {
          const Icon = isLocalKind(h.kind) ? Laptop : Server
          return <button key={h.id} className="ph-row ph-pick" onClick={() => {
            const store = useAppStore.getState()
            store.select({ kind: 'server', id: h.id })
            store.openTab({ title: h.name, kind: 'shell', serverId: h.id, workspaceId: '', agentId: '', tmuxSession: '' })
          }}>
            <span className="ph-glyph"><Icon size={20} /></span>
            <span className="min-w-0 flex-1">
              <strong className="block truncate">{h.name}</strong>
              <small className="block truncate">{phoneAddress(h, t)}</small>
            </span>
            {connections[h.id]?.connected && <i className="ph-dot" data-tone="open" aria-label={t('serverDetail.connected')} />}
            <ChevronRight size={18} />
          </button>
        })}
        <button onClick={add} className="ph-row ph-pick text-accent"><span className="ph-glyph"><Plus size={20} /></span>{t('server.addHost')}</button>
      </div>
      <HostPager paging={paging} total={matches.length} change={turn} />
    </section>
  )
}

export function PhoneSessions({ back }: { back: () => void }) {
  const t = useT()
  const tabs = useAppStore(s => s.tabs)
  const add = () => useDialogs.getState().open({ kind: 'server' })
  return (
    <main className="ph-page ph-scroll ph-directory ph-sessions">
      <header className="ph-header pd-backbar">
        <button className="ph-icon" aria-label={t('team.back')} onClick={back}><ChevronLeft size={24}/></button>
        <h1>{t('phone.manage')}</h1>
        <button className="ph-icon ph-filled" aria-label={t('server.addHost')} onClick={add}><Plus /></button>
      </header>
      {tabs.length === 0 ? (
        <div className="ph-blank pd-no-shell">
          <span className="ph-glyph"><SquareTerminal size={23} /></span>
          <div><h2>{t('phone.noShell')}</h2><p>{t('phone.shellHint')}</p></div>
        </div>
      ) : (
        <section>
          <h2 className="ph-sub">{t('phone.sessions')} <small>{tabs.length}</small></h2>
          <div className="ph-list">{tabs.map(tab => <TabRow key={tab.id} tab={tab} />)}</div>
        </section>
      )}
      <QuickShells add={add} />
    </main>
  )
}

// The PTYs and editor buffers stay mounted and measured even when their
// full-screen view is behind another page.
export function PhoneTerminal({ focused, onSessions, onAgent, back }: {
  focused: boolean; onSessions: () => void; onAgent: (id: string) => void; back: () => void
}) {
  const t = useT()
  const active = useAppStore(s => s.tabs.find(t => t.id === s.activeTabId))
  const find = useRef<(() => void) | null>(null)
  const count = useAppStore(s => s.tabs.length)
  const context = useTabContext(active)
  const agent = useAppStore(s => active?.kind === 'agent' && s.snapshot.agents.find(a => a.id === active.agentId))
  const editor = active?.kind === 'editor'
  const keyboard = active && ['agent', 'shell', 'tmux', 'command'].includes(active.kind)
  return (
    <div className="ph-terminal" inert={!focused} style={{ visibility: focused ? 'visible' : 'hidden' }}>
      <header className="ph-bar">
        <button className="ph-icon" aria-label={t('team.back')} onClick={back}><ChevronLeft size={24} /></button>
        <button className="min-w-0 flex-1 text-left" title={agent ? t('control.agent') : t('phone.manage')}
          onClick={agent ? () => onAgent(agent.id) : onSessions}>
          <strong className="block truncate">{editor ? t('phone.editor') : active?.title}</strong>
          <small className="block truncate">{context}</small>
        </button>
        {keyboard && <TerminalTypeControl phone/>}
        {keyboard && <button className="ph-icon" aria-label={t('term.find.prompt')} onClick={() => find.current?.()}><Search size={20} /></button>}
        <button className="ph-icon" aria-label={t('phone.manage')} onClick={onSessions}><span className="ph-count">{count}</span></button>
        {active && <button className="ph-icon" aria-label={t('area.closeTab')} onClick={() => void useAppStore.getState().closeTab(active.id)}><X size={20} /></button>}
      </header>
      <div className="flex min-h-0 flex-1"><TerminalArea phone findRef={find} covered={!focused} /></div>
      {keyboard && <TerminalKeyBar />}
    </div>
  )
}
