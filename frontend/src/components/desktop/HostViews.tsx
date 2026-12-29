import { Server, SquareTerminal, Wrench } from 'lucide-react'
import { isDesktopKind } from '../../lib/types'
import { useAppStore } from '../../store/useAppStore'
import { useT } from '../../store/useI18n'
import { useMessageLabels } from '../rooms/messageLabels'
import { closeTools, openHostList, openTools } from './navigation'

type HostView = 'hosts' | 'terminal' | 'tools'

// The list, live terminal and tools can each point at a different machine.
// Use the visible view's host, never a stale resource-tree selection.
export function HostViews({ view, serverId }: { view: HostView; serverId?: string }) {
  const t = useT()
  const tx = useMessageLabels()
  const count = useAppStore(s => s.tabs.length)

  function showTerminal() {
    if (view === 'terminal') return
    if (view === 'tools') closeTools()
    const store = useAppStore.getState()
    if (store.overview) store.setOverview(false)
  }

  function showTools() {
    if (view === 'tools') return
    const store = useAppStore.getState()
    const host = store.snapshot.servers.find(s => s.id === serverId)
    store.select(host ? { kind: 'server', id: host.id } : { kind: 'none' })
    openTools(host && isDesktopKind(host.kind) ? 'detail' : 'metrics')
  }

  return <div className="d-host-views" role="group" aria-label={t('hosts.title')}>
    <button aria-pressed={view === 'hosts'} title={t('hosts.title')} onClick={() => { if (view !== 'hosts') openHostList(serverId) }}>
      <Server size={16}/><span>{t('hosts.title')}</span>
    </button>
    <button aria-pressed={view === 'terminal'} title={t('overview.workspace')} onClick={showTerminal}>
      <SquareTerminal size={16}/><span>{t('overview.terminal')}</span>
      {count > 0 && <small>{count}</small>}
    </button>
    <button aria-pressed={view === 'tools'} title={t('tools.title')} onClick={showTools}>
      <Wrench size={16}/><span>{tx('tools')}</span>
    </button>
  </div>
}
