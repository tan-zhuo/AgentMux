import { Bot, Command, RefreshCw, Server, Settings, ShieldAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { agents as agentApi, errText } from '../lib/api'
import { isDesktopKind } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import { openSettings, useDesktopNav } from './desktop/navigation'
import './desktop/resources.css'

export function StatusBar() {
  const t = useT()
  const snapshot = useAppStore((s) => s.snapshot)
  const connections = useAppStore((s) => s.connections)
  const diagnostics = useAppStore((s) => s.diagnostics)
  const applyAgents = useAppStore((s) => s.applyAgents)
  const refreshConnections = useAppStore((s) => s.refreshConnections)
  const toast = useAppStore((s) => s.toast)
  const setPaletteOpen = useAppStore((s) => s.setPaletteOpen)
  const focus = useDesktopNav(s => s.focus)

  const [lastRefresh, setLastRefresh] = useState(Date.now())
  const [ago, setAgo] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const t = window.setInterval(() => setAgo(Math.floor((Date.now() - lastRefresh) / 1000)), 1000)
    return () => window.clearInterval(t)
  }, [lastRefresh])

  // Desktop hosts are not counted: nothing is held open to one between
  // sessions, so counting them would mean the tally never reads full.
  const reachable = snapshot.servers.filter(s => !isDesktopKind(s.kind))
  const connected = reachable.filter(s => connections[s.id]?.connected).length
  const running = snapshot.agents.filter((a) => a.status === 'running').length

  async function refresh() {
    setBusy(true)
    try {
      applyAgents(await agentApi.refreshAll())
      await refreshConnections()
      setLastRefresh(Date.now())
      setAgo(0)
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setBusy(false)
    }
  }

  const connectionText = t('status.connected', { n: connected, total: reachable.length })
  const runningText = t('status.running', { n: running, total: snapshot.agents.length })

  return (
    <footer className="dr-status">
      <span title={connectionText}>
        <Server size={14} data-active={connected > 0} />
        <span>{connectionText}</span>
      </span>
      <span title={runningText}>
        <Bot size={14} data-active={running > 0} />
        <span>{runningText}</span>
      </span>
      <div className="dr-utilities">
        {diagnostics && !diagnostics.keyLocationOk && (
          <button className="dr-warning" onClick={() => openSettings()}
            title={t('status.keyInFile.title')} aria-label={t('status.keyInFile.title')}>
            <ShieldAlert size={14} /><span>{t('status.keyInFile')}</span>
          </button>
        )}
        <span className="dr-age">{t('status.refreshedAgo', { n: ago })}</span>
        <button onClick={refresh} disabled={busy} title={t('status.refreshNow')} aria-label={t('status.refreshNow')}>
          <RefreshCw size={14} className={busy ? 'animate-spin' : undefined} />
        </button>
        {focus && <>
          <button onClick={() => openSettings()} title={t('settings.title')} aria-label={t('settings.title')}>
            <Settings size={14} />
          </button>
          <button onClick={() => setPaletteOpen(true)} title={t('nav.palette')} aria-label={t('nav.palette')}>
            <Command size={14} />
          </button>
        </>}
      </div>
    </footer>
  )
}
