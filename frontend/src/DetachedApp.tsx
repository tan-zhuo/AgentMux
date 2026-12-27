import { Window } from '@wailsio/runtime'
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ContextMenu } from './components/ContextMenu'
import { DesktopPane } from './components/DesktopPane'
import { EditorPane } from './components/EditorPane'
import { FileBrowser } from './components/FileBrowser'
import { TerminalPane } from './components/TerminalPane'
import { TerminalTextSheet } from './components/TerminalTextSheet'
import { Toasts } from './components/Toasts'
import { Empty } from './components/ui'
import { errText, on, terminal as termApi, windows } from './lib/api'
import type { Agent, DetachedTab } from './lib/types'
import { useAppStore, type Tab } from './store/useAppStore'
import { confirmAction } from './store/useConfirm'
import { useI18n, useT } from './store/useI18n'
import { useTheme } from './store/useTheme'

const lightColor = {
  close: { fill: '#ff5f57', ring: '#e0443e' },
  minimise: { fill: '#febc2e', ring: '#dea123' },
  zoom: { fill: '#28c840', ring: '#1aab29' },
}

/**
 * A window holding a single torn-out tab.
 *
 * It talks to the same backend as the main window and adopts the PTY that was
 * already open, so tearing a tab out continues the session rather than starting
 * a second one beside it.
 */
export function DetachedApp({ token }: { token: string }) {
  const initTheme = useTheme((s) => s.init)
  const initI18n = useI18n((s) => s.init)
  const t = useT()
  const tab = useAppStore(s => s.tabs[0])
  const claim = useRef<Promise<DetachedTab> | null>(null)
  const [error, setError] = useState('')
  const [focused, setFocused] = useState(true)

  useEffect(() => {
    useAppStore.setState({ detached: true, overview: false })
    void initTheme()
    void initI18n()
  }, [initTheme, initI18n])

  // Same reasoning as the main window: the webview's own menu offers Reload,
  // which would throw away this window's adopted session.
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (!e.defaultPrevented) e.preventDefault()
    }
    document.addEventListener('contextmenu', onMenu)
    return () => document.removeEventListener('contextmenu', onMenu)
  }, [])

  useEffect(() => {
    const on = () => setFocused(true)
    const off = () => setFocused(false)
    window.addEventListener('focus', on)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('focus', on)
      window.removeEventListener('blur', off)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    // Claim tokens are single-use, even when StrictMode replays this effect.
    claim.current ??= windows.claim(token)
    claim.current
      .then((d: DetachedTab) => {
        if (cancelled) return
        const adopted: Tab = {
          id: `detached-${token}`,
          title: d.title || 'Terminal',
          kind: d.kind,
          serverId: d.serverId,
          workspaceId: d.workspaceId,
          agentId: d.agentId,
          tmuxSession: d.tmuxSession,
          command: d.command,
          adoptShellId: d.shellId || undefined,
          status: 'pending',
        }
        useAppStore.setState({ tabs: [adopted], activeTabId: adopted.id, paneIds: [adopted.id] })
        void useAppStore.getState().refreshSnapshot().catch(e => useAppStore.getState().toast('error', errText(e)))
      })
      .catch((e) => !cancelled && setError(errText(e)))
    return () => {
      cancelled = true
    }
  }, [token])

  // Closing the window ends its session, the same as closing a tab. For tmux
  // and agent tabs that is a detach, so the remote work carries on.
  useEffect(() => {
    const shutdown = () => {
      const id = useAppStore.getState().tabs.find((t) => t.id === tab?.id)?.shellId
      if (id) void termApi.close(id).catch(() => {})
    }
    window.addEventListener('pagehide', shutdown)
    return () => window.removeEventListener('pagehide', shutdown)
  }, [tab?.id])

  // A rename in the main window has to reach this one too: the title came over
  // with the tab and would otherwise keep naming an agent that no longer exists
  // under that name. The window's own title follows, since that is what the
  // taskbar and the window switcher show.
  useEffect(() => {
    if (!tab?.agentId) return
    return on<Agent[]>('agents:updated', (list) => {
      const agent = (list ?? []).find((a) => a.id === tab.agentId)
      if (!agent?.name) return
      const current = useAppStore.getState().tabs.find((t) => t.id === tab.id)
      if (!current) return
      const tmuxSession = agent.tmuxSession || current.tmuxSession
      if (current.title === agent.name && current.tmuxSession === tmuxSession) return
      useAppStore.getState().setTabState(tab.id, { title: agent.name, tmuxSession })
      void Window.SetTitle(agent.name).catch(() => {})
    })
  }, [tab?.id, tab?.agentId])

  const live = tab
  async function closeWindow() {
    if (live?.dirty && !(await confirmAction({
      title: t('tab.closeUnsaved.title', { name: live.title.replace(/ •$/, '') }),
      message: t('tab.closeUnsaved.message'),
      tone: 'warning',
      confirmLabel: t('tab.closeUnsaved.discard'),
      cancelLabel: t('tab.closeUnsaved.keepEditing'),
    }))) return
    await Window.Close()
  }

  return (
    <div className="desk flex h-full w-full flex-col overflow-hidden">
      <header className="drag-region am-detached-header">
        <div className="no-drag-region flex items-center gap-2">
          <TrafficLight kind="close" focused={focused} onClick={() => void closeWindow()} />
          <TrafficLight kind="minimise" focused={focused} onClick={() => void Window.Minimise()} />
          <TrafficLight kind="zoom" focused={focused} onClick={() => void Window.ToggleMaximise()} />
        </div>
        <span
          className={clsx(
            'ml-2 truncate text-sm font-medium',
            focused ? 'text-ink-100' : 'text-ink-500',
          )}
        >
          {live?.title ?? 'AgentMux'}
        </span>
        <span className="ml-auto text-xs text-ink-300">{t('detached.badge')}</span>
      </header>

      <div className="relative min-h-0 flex-1">
        {error ? (
          <Empty title={t('detached.cannotOpen')} hint={error} />
        ) : !live ? (
          <Empty title={t('detached.opening')} hint={t('detached.opening.hint')} />
        ) : live.kind === 'files' ? (
          <FileBrowser tab={live} />
        ) : live.kind === 'desktop' ? (
          <DesktopPane tab={live} />
        ) : live.kind === 'editor' ? (
          <EditorPane tab={live} active />
        ) : (
          <TerminalPane tab={live} active />
        )}
      </div>

      <TerminalTextSheet />
      <ContextMenu />
      <ConfirmDialog />
      <Toasts />
    </div>
  )
}

function TrafficLight({
  kind,
  focused,
  onClick,
}: {
  kind: keyof typeof lightColor
  focused: boolean
  onClick: () => void
}) {
  const c = lightColor[kind]
  return (
    <button
      type="button"
      aria-label={kind}
      onClick={onClick}
      className="no-drag-region block h-3 w-3 rounded-capsule transition-colors"
      style={{
        backgroundColor: focused ? c.fill : 'var(--color-ink-600)',
        boxShadow: focused ? `inset 0 0 0 0.5px ${c.ring}` : 'none',
      }}
    />
  )
}
