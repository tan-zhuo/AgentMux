import { useRef } from 'react'
import { ArrowLeft, Bot, ChevronRight, FileCode2, FolderOpen, Layers, Monitor, Plus, Search, Server, SquareTerminal, X } from 'lucide-react'
import type { TFunc } from '../../lib/i18n'
import { isDesktopKind, isLocalKind } from '../../lib/types'
import { useAppStore, type Tab } from '../../store/useAppStore'
import { useDialogs } from '../../store/useDialogs'
import { useT } from '../../store/useI18n'
import { cliName } from '../../lib/overview'
import { BrandIcon } from '../BrandIcon'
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
    <div className="ph-row">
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

export function PhoneSessions() {
  const t = useT()
  const tabs = useAppStore(s => s.tabs)
  const hosts = useAppStore(s => s.snapshot.servers).filter(s => !isDesktopKind(s.kind))
  const connections = useAppStore(s => s.connections)
  const add = () => useDialogs.getState().open({ kind: 'server' })
  return (
    <main className="ph-page ph-scroll">
      <header className="ph-header">
        <h1>{t('overview.terminal')}</h1>
        <button className="ph-icon ph-filled" aria-label={t('server.addHost')} onClick={add}><Plus /></button>
      </header>
      {tabs.length === 0 ? (
        <div className="ph-blank">
          <span className="ph-glyph"><SquareTerminal size={32} /></span>
          <h2>{t('phone.noShell')}</h2><p>{t('phone.shellHint')}</p>
        </div>
      ) : (
        <section>
          <h2 className="ph-sub">{t('phone.sessions')} <small>{tabs.length}</small></h2>
          <div className="ph-list">{tabs.map(tab => <TabRow key={tab.id} tab={tab} />)}</div>
        </section>
      )}
      <section>
        <h2 className="ph-sub">{t('phone.quick')}</h2>
        <div className="ph-list">
          {hosts.map(h => <button key={h.id} className="ph-row ph-pick" onClick={() => {
            const store = useAppStore.getState()
            store.select({ kind: 'server', id: h.id })
            store.openTab({ title: h.name, kind: 'shell', serverId: h.id, workspaceId: '', agentId: '', tmuxSession: '' })
          }}>
            <span className="ph-glyph"><Server size={20} /></span>
            <span className="min-w-0 flex-1">
              <strong className="block truncate">{h.name}</strong>
              <small className="block truncate">{isLocalKind(h.kind) ? t('tree.thisComputer') : [h.username, h.host].filter(Boolean).join('@')}</small>
            </span>
            {connections[h.id]?.connected && <i className="ph-dot" data-tone="open" />}
            <ChevronRight size={18} />
          </button>)}
          <button onClick={add} className="ph-row ph-pick text-accent"><Plus size={20} /> {t('server.addHost')}</button>
        </div>
      </section>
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
        <button className="ph-icon" aria-label={t('team.back')} onClick={back}><ArrowLeft size={22} /></button>
        <button className="min-w-0 flex-1 text-left" title={agent ? t('control.agent') : t('phone.manage')}
          onClick={agent ? () => onAgent(agent.id) : onSessions}>
          <strong className="block truncate">{editor ? t('phone.editor') : active?.title}</strong>
          <small className="block truncate">{context}</small>
        </button>
        {keyboard && <button className="ph-icon" aria-label={t('term.find.prompt')} onClick={() => find.current?.()}><Search size={20} /></button>}
        <button className="ph-icon" aria-label={t('phone.manage')} onClick={onSessions}><span className="ph-count">{count}</span></button>
        {active && <button className="ph-icon" aria-label={t('area.closeTab')} onClick={() => void useAppStore.getState().closeTab(active.id)}><X size={20} /></button>}
      </header>
      <div className="flex min-h-0 flex-1"><TerminalArea phone findRef={find} covered={!focused} /></div>
      {keyboard && <TerminalKeyBar />}
    </div>
  )
}
