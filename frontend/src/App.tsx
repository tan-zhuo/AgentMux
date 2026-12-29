import { SelfProfile } from './components/rooms/SelfProfile'
import clsx from 'clsx'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CommandPalette } from './components/CommandPalette'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ContextMenu } from './components/ContextMenu'
import { Dialogs } from './components/Dialogs'
import { showEditMenu } from './lib/editMenu'
import { PhoneApp } from './components/phone/PhoneApp'
import { closeTools, closeUtility, openSettings, useDesktopNav } from './components/desktop/navigation'
import { RightPanel } from './components/RightPanel'
import { Sidebar } from './components/Sidebar'
import { Splitter } from './components/Splitter'
import { StatusBar } from './components/StatusBar'
import { TerminalArea } from './components/TerminalArea'
import { TerminalKeyBar } from './components/TerminalKeyBar'
import { TerminalTextSheet } from './components/TerminalTextSheet'
import { TitleBar } from './components/TitleBar'
import { Toasts } from './components/Toasts'
import { UpdateBanner } from './components/UpdateBanner'
import { TaskOverview, WorkspaceHeader } from './components/TaskOverview'
import { isDesktop, on } from './lib/api'
import { STREAM_RESUMED } from './lib/webTransport'
import { useCompact, useKeyboardInset, useMedium, usePhoneLayout, useTouchDevice, useViewport, useViewportResizing } from './lib/useCompact'
import { usePresence } from './lib/motion'
import { desktopShortcut } from './lib/shortcuts'
import { useFittedPanes, useNavigationPanes, type NavigationPanes } from './lib/panes'
import { SPLITTER, terminalWidth } from './lib/paneLayout'
import type { Agent, ConnState } from './lib/types'
import { RIGHT_DEFAULT, RIGHT_MAX, RIGHT_MIN, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, useAppStore } from './store/useAppStore'
import { useI18n, useT } from './store/useI18n'
import { useTermKeys } from './store/useTermKeys'
import { useTheme } from './store/useTheme'

// Drawing a panel over the terminal is a temporary state. Restore its docked
// visibility when the viewport grows or the split shrinks.
function useDrawerMode(key: 'sidebarOpen' | 'rightOpen', floating: boolean) {
  const docked = useRef<boolean | null>(null)
  useLayoutEffect(() => {
    if (floating && docked.current === null) {
      docked.current = useAppStore.getState()[key]
      useAppStore.setState({ [key]: false })
    } else if (!floating && docked.current !== null) {
      useAppStore.setState({ [key]: docked.current })
      docked.current = null
    }
  }, [floating, key])
}

export default function App() {
  const t = useT()
  const loadAll = useAppStore((s) => s.loadAll)
  const initTheme = useTheme((s) => s.init)
  const initI18n = useI18n((s) => s.init)
  const applyAgents = useAppStore((s) => s.applyAgents)
  const applyConnState = useAppStore((s) => s.applyConnState)
  const sidebarOpen = useAppStore((s) => s.sidebarOpen)
  const rightOpen = useAppStore((s) => s.rightOpen)
  const sidebarWidth = useAppStore((s) => s.sidebarWidth)
  const rightWidth = useAppStore((s) => s.rightWidth)
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth)
  const setRightWidth = useAppStore((s) => s.setRightWidth)
  const setPaletteOpen = useAppStore((s) => s.setPaletteOpen)
  const toggleSidebar = useAppStore((s) => s.toggleSidebar)
  const toggleRight = useAppStore((s) => s.toggleRight)
  const activeTabId = useAppStore((s) => s.activeTabId)
  const initTermKeys = useTermKeys((s) => s.init)
  const compact = useCompact()
  const medium = useMedium()
  const keyboardInset = useKeyboardInset()
  const phone = usePhoneLayout()

  // Each side panel is held through its exit so it can slide shut rather than
  // vanish, and the width transition is switched off while its splitter is
  // being dragged — a transition on a value the pointer is driving makes the
  // seam trail the hand. The window edge drives it too, while the window is
  // being resized and the panels re-fitted to it.
  const side = usePresence(sidebarOpen ? true : null, 300)
  const right = usePresence(rightOpen ? true : null, 300)
  const [resizing, setResizing] = useState(false)
  const windowResizing = useViewportResizing()
  // Nor while the persisted widths are still being read: a width that lands
  // from the store should be where the panel starts, not somewhere it slides to.
  const loading = useAppStore((s) => s.loading)
  const animateWidth = !resizing && !windowResizing && !loading

  const count = useAppStore((s) => s.paneIds.length)
  const overview = useAppStore((s) => s.overview)
  const min = terminalWidth(count)
  const collapsed = useDesktopNav(s => s.collapsed)
  const focus = useDesktopNav(s => s.focus) && !overview
  const layout = useNavigationPanes(min, collapsed, focus || phone)
  const { rail } = layout
  // The project tree is an additional, user-opened tool. Only dock it on
  // wide displays where the fixed project navigation and terminal also fit.
  const floatSide = useViewport(width => width < 1500 || width - rail < min + 264 + SPLITTER) || phone || focus
  const sideReserve = !floatSide && side.value ? 264 + SPLITTER : 0
  const floatRight = useViewport(width => width - rail < min + RIGHT_MIN + SPLITTER + sideReserve)
    || compact || medium || phone || focus
  useDrawerMode('sidebarOpen', floatSide)
  useDrawerMode('rightOpen', floatRight)
  const fit = useFittedPanes(
    !floatSide && side.value ? sidebarWidth : null,
    !floatRight && right.value ? rightWidth : null,
    min, rail,
  )
  const drawerLimit = useViewport(w => Math.max(0, w - rail - 32))
  const covered = !phone && ((floatSide && !!side.value) || (floatRight && !!right.value))

  // Entering a terminal or changing panes restores its context after a
  // host diagnostic. Keep manual tree selections until the next transition.
  useLayoutEffect(() => {
    if (overview || !activeTabId) return
    const store = useAppStore.getState()
    const tab = store.tabs.find(item => item.id === activeTabId)
    if (!tab) return
    if (tab.kind === 'agent' && tab.agentId) store.select({ kind: 'agent', id: tab.agentId })
    else if (tab.workspaceId) store.select({ kind: 'workspace', id: tab.workspaceId })
    else if (tab.serverId) store.select({ kind: 'server', id: tab.serverId })
  }, [activeTabId, overview])

  // An overlay belongs to the task that opened it. Leave a dock in place,
  // but never carry a drawer through the overview onto the next terminal.
  const previousTab = useRef(activeTabId)
  useLayoutEffect(() => {
    const pickedTab = activeTabId && activeTabId !== previousTab.current
    previousTab.current = activeTabId
    if (phone || (!overview && !pickedTab)) return
    const s = useAppStore.getState()
    if (floatSide && s.sidebarOpen) s.toggleSidebar()
    if (floatRight && s.rightOpen) s.toggleRight()
  }, [overview, activeTabId, floatSide, floatRight, phone])

  // When neither side fits, whichever drawer was opened second wins.
  const prevDrawers = useRef({ side: sidebarOpen, right: rightOpen })
  useEffect(() => {
    const prev = prevDrawers.current
    prevDrawers.current = { side: sidebarOpen, right: rightOpen }
    const current = useAppStore.getState()
    if (phone || !floatSide || !floatRight || !current.sidebarOpen || !current.rightOpen) return
    if (!prev.right) toggleSidebar()
    else if (!prev.side) toggleRight()
  }, [phone, floatSide, floatRight, sidebarOpen, rightOpen, toggleSidebar, toggleRight])

  useEffect(() => {
    // Theme first: it only needs one settings read, so the window is painted in
    // the right colours before the (slower) tree snapshot lands.
    void initTheme()
    void initI18n()
    void initTermKeys()
    void loadAll()
  }, [loadAll, initTheme, initI18n, initTermKeys])

  // Backend pushes: agent status polling and connection state changes.
  useEffect(() => {
    const offAgents = on<Agent[]>('agents:updated', (list) => applyAgents(list ?? []))
    const offConn = on<ConnState>('server:state', (s) => s && applyConnState(s))
    // A stream that was away missed whatever changed while it was, and state
    // that only arrives when it changes does not come back on its own: a host
    // that dropped, an agent that finished. Ask once, rather than show
    // yesterday's answer until something else happens to move.
    const refresh = () => {
      // Restoring persisted tabs here would replace live shells and dirty editors.
      const store = useAppStore.getState()
      if (store.loadError) {
        void store.loadAll()
      } else {
        void store.refreshSnapshot()
        void store.refreshConnections()
      }
    }
    const offTree = on('tree:changed', () => { void useAppStore.getState().refreshSnapshot() })
    window.addEventListener(STREAM_RESUMED, refresh)
    return () => {
      offTree()
      offAgents()
      offConn()
      window.removeEventListener(STREAM_RESUMED, refresh)
    }
  }, [applyAgents, applyConnState])

  // The webview's own menu offers Reload and Back, which are meaningless here
  // and destructive — a stray Reload drops every attached terminal view. Text
  // fields get an editing menu instead of nothing, and everything else is
  // handled by the component that was clicked.
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null
      const editable =
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.isContentEditable ||
          el.closest('input, textarea'))
      if (editable) {
        e.preventDefault()
        void showEditMenu(e, el as HTMLElement)
        return
      }
      // Components that want a menu call openContextMenu, which already
      // prevented the default. Anything else simply gets no menu.
      if (!e.defaultPrevented) e.preventDefault()
    }
    document.addEventListener('contextmenu', onMenu)
    return () => document.removeEventListener('contextmenu', onMenu)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || (!e.metaKey && !e.ctrlKey && e.key !== 'Escape')) return
      const store = useAppStore.getState()
      const el = e.target instanceof HTMLElement ? e.target : null
      const terminal = !!el?.closest('.xterm')
      const shortcut = desktopShortcut(e, terminal)
      if (store.paletteOpen) {
        if (shortcut === 'palette') {
          e.preventDefault()
          setPaletteOpen(false)
        }
        return
      }
      if (document.querySelector('dialog[open], [aria-modal=true]:not([inert]), [role=menu]:not([inert])')) {
        if (shortcut === 'palette') e.preventDefault()
        return
      }
      if (e.key === 'Escape' && !phone && store.overview && !el?.closest('input, textarea, select, [contenteditable=true]')) {
        if (useDesktopNav.getState().utility) closeUtility()
        else if (store.toolPage) closeTools()
        return
      }
      if (e.key === 'Escape' && !phone && !store.overview) {
        if (floatSide && sidebarOpen) toggleSidebar()
        else if (floatRight && rightOpen) toggleRight()
        else if (focus) useDesktopNav.getState().toggleFocus()
        return
      }
      if (shortcut === 'settings' && !phone) {
        e.preventDefault()
        if (terminal) e.stopPropagation()
        openSettings()
        return
      }
      if (!shortcut) return
      if (shortcut !== 'palette') {
        if (store.overview || (covered && shortcut !== 'tree')) return
        // Let text editors, search fields and reply boxes own their shortcuts.
        if (!terminal && el?.closest('input, textarea, select, [contenteditable=true], .monaco-editor')) return
      }
      e.preventDefault()
      if (terminal) e.stopPropagation()
      switch (shortcut) {
        case 'palette': setPaletteOpen(true); break
        case 'tree': toggleSidebar(); break
        case 'split': store.requestSplit(); break
        case 'closePane': if (store.activeTabId) store.closePane(store.activeTabId); break
        case 'zoom': store.toggleZoom(); break
        case 'next': store.focusPane(1); break
        case 'previous': store.focusPane(-1); break
      }
    }
    // Only intercept app shortcuts on the way into xterm. Everywhere else
    // the focused widget gets first refusal, including native text inputs.
    const capture = (e: KeyboardEvent) => {
      if (!phone && e.target instanceof HTMLElement && e.target.closest('.xterm') && desktopShortcut(e, true)) onKey(e)
    }
    window.addEventListener('keydown', capture, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [setPaletteOpen, covered, focus, phone, floatSide, floatRight, sidebarOpen, rightOpen, toggleSidebar, toggleRight])

  return (
    <div
      className={clsx('flex h-full w-full flex-col overflow-hidden bg-ink-900', phone ? 'phone-root' : 'desk')}
      // On iOS the page keeps its full height behind the keyboard, so the
      // terminal's last lines and the key bar would both sit under it. Giving
      // the covered height back as padding compresses the whole app above the
      // keyboard instead. Elsewhere this is zero and changes nothing.
      style={keyboardInset ? { paddingBottom: keyboardInset } : undefined}
    >
      {(isDesktop || !phone) && <TitleBar />}
      <UpdateBanner />
      <Workspace phone={phone} covered={covered} layout={layout}>
        {side.value &&
          (fit.side == null ? (
            // Float the tree when docking would squeeze the terminal grid.
            <>
              <button
                type="button"
                aria-label={t('layout.closeSide')}
                className={clsx(
                  'absolute inset-0 z-30 bg-black/45',
                  // Inert on the way out, scrim and drawer both: the scrim
                  // toggles the drawer, so a tap during its fade would bring
                  // back what the previous tap had just closed.
                  side.exiting ? 'animate-fade-out pointer-events-none' : 'animate-fade-in',
                )}
                onClick={toggleSidebar}
              />
              <div
                className={clsx(
                  'bg-[var(--am-surface)] absolute inset-y-0 left-0 z-40 border-r hairline shadow-2xl',
                  side.exiting ? 'animate-drawer-out pointer-events-none' : 'animate-drawer-in',
                )}
                style={{ width: Math.min(sidebarWidth, drawerLimit) }}
              >
                <Sidebar floating />
                {drawerLimit > SIDEBAR_MIN && <Splitter overlay
                  label={t('layout.sideWidth')} value={Math.min(sidebarWidth, drawerLimit)}
                  min={SIDEBAR_MIN} max={Math.min(SIDEBAR_MAX, drawerLimit)} resetTo={SIDEBAR_DEFAULT}
                  onChange={w => setSidebarWidth(w)} onCommit={w => setSidebarWidth(w, true)}
                />}
              </div>
            </>
          ) : (
            <>
              <div
                style={{ width: side.exiting ? 0 : fit.side }}
                className={clsx(
                  'relative shrink-0 overflow-hidden',
                  animateWidth && 'transition-[width] duration-[var(--duration-base)] ease-[var(--ease-out)]',
                  !side.exiting && 'animate-reveal-left',
                )}
              >
                {/* Pinned to its full width inside the clipping wrapper, so the
                    tree slides behind the seam rather than squashing as the
                    panel closes. */}
                <div style={{ width: fit.side }} className="absolute inset-y-0 right-0">
                  <Sidebar />
                </div>
              </div>
              {!side.exiting && (
                <Splitter
                  label={t('layout.sideWidth')}
                  value={fit.side}
                  min={SIDEBAR_MIN}
                  max={fit.sideMax}
                  resetTo={SIDEBAR_DEFAULT}
                  onChange={(w) => setSidebarWidth(w)}
                  onCommit={(w) => setSidebarWidth(w, true)}
                  onDragging={setResizing}
                />
              )}
            </>
          ))}
        <TerminalArea desktop covered={covered} />
        {right.value &&
          (fit.right == null ? (
            // Session tools float when they cannot fit beside the grid.
            <>
              <button
                type="button"
                aria-label={t('layout.closePanel')}
                className={clsx(
                  'absolute inset-0 z-30 bg-black/45',
                  right.exiting ? 'animate-fade-out pointer-events-none' : 'animate-fade-in',
                )}
                onClick={toggleRight}
              />
              <div
                className={clsx(
                  'bg-[var(--am-surface)] absolute inset-y-0 right-0 z-40 border-l hairline shadow-2xl',
                  right.exiting ? 'animate-drawer-out-right pointer-events-none' : 'animate-drawer-in-right',
                )}
                style={{ width: Math.min(rightWidth, drawerLimit) }}
              >
                <RightPanel />
                {drawerLimit > RIGHT_MIN && <Splitter overlay invert
                  label={t('layout.panelWidth')} value={Math.min(rightWidth, drawerLimit)}
                  min={RIGHT_MIN} max={Math.min(RIGHT_MAX, drawerLimit)} resetTo={RIGHT_DEFAULT}
                  onChange={w => setRightWidth(w)} onCommit={w => setRightWidth(w, true)}
                />}
              </div>
            </>
          ) : (
            <>
              {!right.exiting && (
                <Splitter
                  label={t('layout.panelWidth')}
                  value={fit.right}
                  min={RIGHT_MIN}
                  max={fit.rightMax}
                  resetTo={RIGHT_DEFAULT}
                  invert
                  onChange={(w) => setRightWidth(w)}
                  onCommit={(w) => setRightWidth(w, true)}
                  onDragging={setResizing}
                />
              )}
              <div
                style={{ width: right.exiting ? 0 : fit.right }}
                className={clsx(
                  'relative shrink-0 overflow-hidden',
                  animateWidth && 'transition-[width] duration-[var(--duration-base)] ease-[var(--ease-out)]',
                  !right.exiting && 'animate-reveal-right',
                )}
              >
                <div style={{ width: fit.right }} className="absolute inset-y-0 left-0">
                  <RightPanel />
                </div>
              </div>
            </>
          ))}
      </Workspace>
      <SelfProfile />
      <Dialogs />
      <TerminalTextSheet />
      <CommandPalette />
      <ConfirmDialog />
      <ContextMenu />
      <Toasts />
    </div>
  )
}

/** Both views share one grid cell. Keeping the workspace at its full size,
 * including its bars, avoids resizing every live PTY on each round trip. */
function Workspace({ children, phone, covered, layout }: { children: React.ReactNode; phone: boolean; covered: boolean; layout: NavigationPanes }) {
  const overview = useAppStore((s) => s.overview)
  const activeKind = useAppStore((s) => s.tabs.find((tb) => tb.id === s.activeTabId)?.kind)
  const touch = useTouchDevice()
  // The key bar belongs to a terminal. A file browser or an editor has its own
  // controls, and Esc into either of them means nothing.
  if (phone) return <PhoneApp />
  const onTerminal = activeKind !== undefined && activeKind !== 'files' && activeKind !== 'editor' && activeKind !== 'desktop'

  return (
    <TaskOverview layout={layout}>
      <div inert={overview} className={clsx('d-workspace', overview && 'invisible')}>
        <WorkspaceHeader />
        <div className="relative flex min-h-0 flex-1">{children}</div>
        {touch && onTerminal && <div inert={covered}><TerminalKeyBar /></div>}
        <StatusBar />
      </div>
    </TaskOverview>
  )
}
