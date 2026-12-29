import { TerminalTypeControl } from './TerminalTypeControl'
import clsx from 'clsx'
import {
  Bot,
  ChevronsRight,
  Columns2,
  Expand,
  ExternalLink,
  FileCode2,
  FolderTree,
  Layers,
  Maximize2,
  Minimize2,
  Monitor,
  PackagePlus,
  PanelRight,
  Rows2,
  Search,
  Shrink,
  SplitSquareHorizontal,
  TerminalSquare,
  X,
  XCircle,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { cliName } from '../lib/overview'
import { focusTerminal } from '../store/useTermKeys'
import { CliMark } from './desktop/CliMark'
import { SessionStatus } from './desktop/SessionDetail'
import { TerminalComposer } from './desktop/TaskDetail'
import { useDesktopNav } from './desktop/navigation'
import './desktop/terminal.css'
import { isDesktop } from '../lib/api'
import { isDesktopKind } from '../lib/types'
import { paneGrid, type Grid } from '../lib/paneLayout'
import { useSlideIntoPlace, useSlidingPill } from '../lib/motion'
import { MAX_PANES, useAppStore, type Tab } from '../store/useAppStore'
import { openContextMenu, separator } from '../store/useContextMenu'
import { useT } from '../store/useI18n'
import { useDialogs } from '../store/useDialogs'
import { DesktopPane } from './DesktopPane'
import { EditorPane } from './EditorPane'
import { FileBrowser } from './FileBrowser'
import { TerminalPane } from './TerminalPane'
import { Tooltip } from './Tooltip'
import { IconButton, iconButtonClass } from './ui'

/** No pane may be dragged below this share of the axis it sits on. */
const MIN_SHARE = 0.1

function equalShares(n: number): number[] {
  return Array.from({ length: n }, () => 1 / n)
}

function sum(ns: number[]): number {
  return ns.reduce((a, b) => a + b, 0)
}

/** Where a pane sits, as percentages of the terminal area.
 *
 *  Computed rather than measured: a CSS grid would need its cells measured
 *  before the absolutely-positioned tabs could be placed into them, and a frame
 *  of wrong geometry is a frame of wrongly-sized terminal. */
function paneRect(
  index: number,
  count: number,
  grid: Grid,
  colShares: number[],
  rowShares: number[],
): React.CSSProperties {
  if (count <= 1) return { inset: 0 }
  const row = Math.floor(index / grid.cols)
  const col = index % grid.cols
  // A last row with fewer panes than the others divides itself between them in
  // the same proportions, so eight panes are three, three and two rather than a
  // hole where the ninth would have been.
  const inRow = Math.min(grid.cols, count - row * grid.cols)
  const span = colShares.slice(0, inRow)
  const total = sum(span)
  return {
    left: `${(sum(span.slice(0, col)) / total) * 100}%`,
    top: `${sum(rowShares.slice(0, row)) * 100}%`,
    width: `${(span[col] / total) * 100}%`,
    height: `${rowShares[row] * 100}%`,
  }
}

/** Tabs that are open but not on screen stay mounted, laid out, and invisible.
 *
 *  Hiding them with `display: none` would collapse the terminal to zero columns
 *  and make xterm reflow every line the moment it came back. They are laid out
 *  at the size of the first pane rather than of the whole area, so a tab swapped
 *  into the split needs no resize — or at most the one a short last row implies
 *  — instead of being reflowed to a width nobody is looking at. */
function hiddenRect(
  count: number,
  grid: Grid,
  colShares: number[],
  rowShares: number[],
): React.CSSProperties {
  return { ...paneRect(0, count, grid, colShares, rowShares), visibility: 'hidden' }
}

/**
 * The draggable seams between panes.
 *
 * One set of column shares is used by every row and one set of row shares by
 * every column, so the grid stays a grid: dragging a seam moves it in all the
 * rows at once rather than knocking the panes out of alignment. Only full rows
 * carry vertical seams — a short last row divides itself proportionally, and a
 * handle there would sit somewhere no boundary exists.
 *
 * The shares are not persisted. A grid that changes shape starts even again,
 * which is the only honest thing to restore when the cells themselves are
 * different cells.
 */
function PaneSeams({
  count,
  grid,
  colShares,
  rowShares,
  onCols,
  onRows,
}: {
  count: number
  grid: Grid
  colShares: number[]
  rowShares: number[]
  onCols: (shares: number[]) => void
  onRows: (shares: number[]) => void
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const t = useT()

  function startDrag(e: React.PointerEvent, axis: 'x' | 'y', boundary: number, key: string) {
    const rect = rootRef.current?.getBoundingClientRect()
    if (!rect) return
    e.preventDefault()
    const shares = axis === 'x' ? colShares : rowShares
    const from = [...shares]
    const span = axis === 'x' ? rect.width : rect.height
    const origin = axis === 'x' ? e.clientX : e.clientY
    const before = from[boundary - 1]
    const after = from[boundary]
    setDragging(key)

    const move = (ev: PointerEvent) => {
      const moved = ((axis === 'x' ? ev.clientX : ev.clientY) - origin) / span
      // Neither neighbour may be squeezed past the floor, so a seam stops rather
      // than collapsing the pane on the other side of it.
      const delta = Math.max(MIN_SHARE - before, Math.min(moved, after - MIN_SHARE))
      const next = [...from]
      next[boundary - 1] = before + delta
      next[boundary] = after - delta
      if (axis === 'x') onCols(next)
      else onRows(next)
    }
    const done = () => {
      setDragging(null)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', done)
      window.removeEventListener('pointercancel', done)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', done)
    window.addEventListener('pointercancel', done)
  }

  const seams: React.ReactNode[] = []

  for (let row = 0; row < grid.rows; row++) {
    const inRow = Math.min(grid.cols, count - row * grid.cols)
    if (inRow < grid.cols) continue
    for (let b = 1; b < grid.cols; b++) {
      const key = `x${b}`
      seams.push(
        <div
          key={`${key}-${row}`}
          onPointerDown={(e) => startDrag(e, 'x', b, key)}
          onDoubleClick={() => onCols(equalShares(grid.cols))}
          title={t('area.splitter')}
          style={{
            left: `${sum(colShares.slice(0, b)) * 100}%`,
            top: `${sum(rowShares.slice(0, row)) * 100}%`,
            height: `${rowShares[row] * 100}%`,
          }}
          className={clsx(
            'pointer-events-auto absolute -ml-[3px] w-[7px] cursor-col-resize touch-none transition-colors duration-[var(--duration-quick)]',
            dragging === key ? 'bg-accent/50' : 'hover:bg-accent/30',
          )}
        />,
      )
    }
  }

  for (let b = 1; b < grid.rows; b++) {
    const key = `y${b}`
    seams.push(
      <div
        key={key}
        onPointerDown={(e) => startDrag(e, 'y', b, key)}
        onDoubleClick={() => onRows(equalShares(grid.rows))}
        title={t('area.splitter')}
        style={{ top: `${sum(rowShares.slice(0, b)) * 100}%` }}
        className={clsx(
          'pointer-events-auto absolute inset-x-0 -mt-[3px] h-[7px] cursor-row-resize touch-none transition-colors duration-[var(--duration-quick)]',
          dragging === key ? 'bg-accent/50' : 'hover:bg-accent/30',
        )}
      />,
    )
  }

  return (
    // Transparent to the mouse except on the handles themselves, so a click in a
    // pane still reaches the terminal.
    <div ref={rootRef} className="pointer-events-none absolute inset-0 z-10">
      {seams}
    </div>
  )
}

const kindIcon = {
  shell: TerminalSquare,
  tmux: Layers,
  agent: Bot,
  command: PackagePlus,
  files: FolderTree,
  editor: FileCode2,
  desktop: Monitor,
}

/** How far the pointer must leave the strip before a drag becomes a tear-off
 *  rather than a reorder. Generous enough that a sloppy horizontal drag does
 *  not accidentally spawn a window. */
const TEAR_OFF_DISTANCE = 90

// Reordering and resizing can leave a tab mid-animation. Its offsets
// describe where it will land, while scrollIntoView follows the transform.
// Only scroll this strip so the surrounding workspace stays in place.
function revealTab(strip: HTMLElement, tab: HTMLElement) {
  const left = tab.offsetLeft
  const right = left + tab.offsetWidth
  if (left < strip.scrollLeft) strip.scrollLeft = left
  else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth
}

interface DragState {
  id: string
  /** Index the tab started at, used to detect a no-op drop. */
  fromIndex: number
  pointerId: number
  startX: number
  startY: number
  /** Offset of the grab point inside the tab, so it does not jump on grab. */
  grabOffset: number
  moved: boolean
  tearing: boolean
}

// Only a change of terminal focus should move the panel target. A click
// on a different tree resource is allowed to inspect it in the meantime.
function selectTabResource(tab: Tab) {
  const { selection, select } = useAppStore.getState()
  const resource = tab.kind === 'agent' && tab.agentId
    ? { kind: 'agent' as const, id: tab.agentId }
    : tab.workspaceId
      ? { kind: 'workspace' as const, id: tab.workspaceId }
      : { kind: 'server' as const, id: tab.serverId }
  if (resource.id && (selection.kind !== resource.kind || selection.id !== resource.id)) {
    select(resource)
  }
}

function DesktopControls() {
  const t = useT()
  const focus = useDesktopNav(s => s.focus)
  const toggleFocus = useDesktopNav(s => s.toggleFocus)
  const open = useAppStore(s => s.rightOpen) && !focus
  function togglePanel() {
    const store = useAppStore.getState()
    if (!focus) return store.toggleRight()
    // Exit focus and let the dock restore its saved visibility before
    // explicitly opening the panel, even if it was previously collapsed.
    flushSync(toggleFocus)
    store.setRightPanel('detail')
  }
  return (
    <>
      <IconButton onClick={togglePanel} tip={t(open ? 'panel.collapse' : 'terminal.showPanel')} aria-pressed={open}>
        <PanelRight />
      </IconButton>
      <IconButton onClick={toggleFocus} tip={t(focus ? 'terminal.exitFocus' : 'terminal.focus')} aria-pressed={focus}>
        {focus ? <Minimize2 /> : <Maximize2 />}
      </IconButton>
    </>
  )
}

function EmptyDesktop() {
  const t = useT()
  const hasHosts = useAppStore(s => s.snapshot.servers.some(server => !isDesktopKind(server.kind)))
  const open = useDialogs(s => s.open)
  return (
    <div className="dterm-empty">
      <TerminalSquare size={32} />
      <h2>{t('area.noTerminals')}</h2>
      {hasHosts && <p>{t('terminal.emptyHint')}</p>}
      <button type="button" className="d-btn d-primary" onClick={() => open({ kind: hasHosts ? 'split' : 'server' })}>
        {t(hasHosts ? 'overview.open' : 'tree.addServer')}
      </button>
    </div>
  )
}

export function TerminalArea({
  phone = false, covered = false, desktop = !phone, findRef,
}: { phone?: boolean; covered?: boolean; desktop?: boolean; findRef?: RefObject<(() => void) | null> }) {
  const overview = useAppStore((s) => s.overview)
  const t = useT()
  const tabs = useAppStore((s) => s.tabs)
  const activeTabId = useAppStore((s) => s.activeTabId)
  const agents = useAppStore((s) => s.snapshot.agents)
  const connections = useAppStore(s => desktop ? s.connections : null)
  const setActiveTab = useAppStore((s) => s.setActiveTab)
  const closeTab = useAppStore((s) => s.closeTab)
  const ownFind = useRef<(() => void) | null>(null)
  const find = findRef ?? ownFind
  const current = tabs.find(item => item.id === activeTabId)
  const canFind = current && !['files', 'desktop', 'editor'].includes(current.kind)

  // Only one confirmation can be open. A retained tab means its owner
  // declined to discard an edit, so stop the entire close operation.
  async function closeGroup(group: Tab[]) {
    for (const item of group) {
      await closeTab(item.id)
      if (useAppStore.getState().tabs.some(tab => tab.id === item.id)) break
    }
  }

  const moveTab = useAppStore((s) => s.moveTab)
  const detachTab = useAppStore((s) => s.detachTab)
  const panes = useAppStore((s) => s.paneIds)
  const splitAxis = useAppStore((s) => s.splitAxis)
  const closePane = useAppStore((s) => s.closePane)
  const splitWith = useAppStore((s) => s.splitWith)
  const toggleZoom = useAppStore((s) => s.toggleZoom)
  // A zoom only exists inside a split; one pane already fills the area.
  const paneZoom = useAppStore((s) => s.paneZoom)
  const zoomed = (phone || paneZoom) && panes.length > 1

  useLayoutEffect(() => {
    if (!desktop || !activeTabId) return
    const tab = useAppStore.getState().tabs.find(tab => tab.id === activeTabId)
    if (tab) selectTabResource(tab)
  }, [activeTabId, desktop])

  function activate(tab: Tab) {
    if (desktop && tab.id === activeTabId) {
      selectTabResource(tab)
      focusTerminal()
    }
    setActiveTab(tab.id)
  }

  // The grid shape depends on the space available, so the space is measured.
  const areaRef = useRef<HTMLDivElement | null>(null)
  const [area, setArea] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth
      const h = el.clientHeight
      setArea((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Dragged seam positions. Held as shares of the axis and only for the shape
  // they were dragged in: a grid of a different size falls back to even, which
  // is what the mismatched length below means.
  const [draggedCols, setDraggedCols] = useState<number[]>([])
  const [draggedRows, setDraggedRows] = useState<number[]>([])
  const setSplitAxis = useAppStore((s) => s.setSplitAxis)
  const openDialog = useDialogs((s) => s.open)

  const stripRef = useRef<HTMLDivElement | null>(null)
  const drag = useRef<DragState | null>(null)

  // The tab strip scrolls sideways once there are more tabs than fit, and a
  // vertical wheel does not move a horizontally-scrolling element on its own.
  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (delta === 0) return
      e.preventDefault()
      el.scrollLeft += delta
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Returning from another page may restore the same focused session
  // after the user scrolled away from it. Toolbar width also changes as
  // the available split directions change with the height of the grid.
  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip || overview || !activeTabId || strip.scrollWidth <= strip.clientWidth) return
    const tab = strip.querySelector<HTMLElement>('[data-current="true"]')
    if (tab) revealTab(strip, tab)
  }, [activeTabId, tabs, overview, area.w, area.h, panes.length])

  // Browse without attaching an unread PTY or marking its prompt seen.
  // Enter and Space still activate the focused button normally.
  function browseTabs(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const strip = stripRef.current
    if (!strip || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    const labels = Array.from(strip.querySelectorAll<HTMLButtonElement>('.dterm-label'))
    const from = labels.indexOf(e.currentTarget)
    const step = e.key === 'ArrowLeft' ? -1 : 1
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? labels.length - 1
      : (from + step + labels.length) % labels.length
    e.preventDefault()
    labels[to].focus({ preventScroll: true })
  }

  const [dragId, setDragId] = useState<string | null>(null)
  /** Where the dragged tab is shown, and will land: its index in the order
   *  the drop would produce. */
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const [tearing, setTearing] = useState(false)

  // While a tab is dragged the strip shows the order its drop would produce,
  // so the other tabs make way and the drag previews its own result. The
  // store's order is untouched until release.
  const shownTabs = useMemo(() => {
    if (!dragId || dropIndex === null) return tabs
    const from = tabs.findIndex((t) => t.id === dragId)
    if (from < 0 || from === dropIndex) return tabs
    const next = tabs.slice()
    next.splice(dropIndex, 0, ...next.splice(from, 1))
    return next
  }, [tabs, dragId, dropIndex])

  // One raised pill marks the active tab and slides to the next, as in the
  // side panels; keyed on the shown order so it follows a tab that is dragged
  // or whose neighbour closed. The tabs themselves slide into any new place:
  // making way during a drag, closing up after a close.
  const pill = useSlidingPill(stripRef, activeTabId ?? '', shownTabs)
  useSlideIntoPlace(stripRef)

  /** Where the dragged tab belongs for a pointer at `clientX`: after every
   *  other tab whose middle it has passed. Measured from the real geometry —
   *  labels differ in length — and from the other tabs only: the dragged one
   *  sits wherever the last answer put it, and asking it would make the
   *  answer chase itself. A tab, once passed, moves a whole tab-width away
   *  from the pointer, which is what keeps the order from flapping. */
  function slotAt(clientX: number, draggedId: string): number {
    const strip = stripRef.current
    if (!strip) return 0
    let slot = 0
    for (const el of Array.from(strip.querySelectorAll<HTMLElement>('[data-tab-id]'))) {
      if (el.dataset.tabId === draggedId) continue
      const r = el.getBoundingClientRect()
      if (clientX >= r.left + r.width / 2) slot++
    }
    return slot
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>, tab: Tab, index: number) {
    // Left button only; the close button stops propagation itself.
    if (e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    drag.current = {
      id: tab.id,
      fromIndex: index,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      grabOffset: e.clientX - rect.left,
      moved: false,
      tearing: false,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    activate(tab)
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return

    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return
    d.moved = true

    const strip = stripRef.current?.getBoundingClientRect()
    // Tearing into a native window only exists on the desktop; in a browser
    // or on a phone a stray vertical drag must not try to open one.
    const outside =
      isDesktop &&
      !!strip &&
      (e.clientY > strip.bottom + TEAR_OFF_DISTANCE ||
        e.clientY < strip.top - TEAR_OFF_DISTANCE ||
        e.clientX < strip.left - TEAR_OFF_DISTANCE ||
        e.clientX > strip.right + TEAR_OFF_DISTANCE)

    if (outside !== d.tearing) {
      d.tearing = outside
      setTearing(outside)
    }
    setDragId(d.id)
    setDropIndex(outside ? null : slotAt(e.clientX, d.id))
  }

  async function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    drag.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* already released */
    }

    const wasTearing = d.tearing
    const slot = dropIndex
    // The order the strip has been showing becomes the real one in the same
    // render that ends the drag, so nothing moves on release.
    if (d.moved && !wasTearing && slot !== null && slot !== d.fromIndex) {
      moveTab(d.fromIndex, slot)
    }
    setDragId(null)
    setDropIndex(null)
    setTearing(false)

    if (!d.moved || !wasTearing) return
    // Open the new window roughly where the tab was dropped, so it lands
    // under the pointer the way a browser's does.
    const w = Math.max(720, Math.round(window.innerWidth * 0.62))
    const h = Math.max(480, Math.round(window.innerHeight * 0.72))
    await detachTab(d.id, Math.round(e.screenX - d.grabOffset), Math.round(e.screenY - 20), w, h)
  }

  const grid = paneGrid(panes.length, splitAxis, area.w, area.h)
  const colShares = draggedCols.length === grid.cols ? draggedCols : equalShares(grid.cols)
  const rowShares = draggedRows.length === grid.rows ? draggedRows : equalShares(grid.rows)
  // Flipping is only worth offering when it would land on a different shape: at
  // 2×2, or once a narrow window has forced a single column, both axes agree.
  const flipped = paneGrid(panes.length, splitAxis === 'cols' ? 'rows' : 'cols', area.w, area.h)
  const canFlip = grid.cols !== flipped.cols || grid.rows !== flipped.rows

  return (
    // Positioned: the tear-out hint below the strip is placed against this.
    <div
      inert={covered}
      className={clsx('relative flex min-w-0 flex-1 flex-col bg-ink-950', desktop && 'dterm-workspace')}
    >
      {!phone && <div className="dterm-bar flex shrink-0 items-stretch border-b">
        {/* `isolate`, so that a tab's own fill — kept beneath it at negative
            z-index — sits above the bar and below the pill: the pill passes
            under a filled tab on its way and must not vanish behind it. */}
        <div
          ref={stripRef}
          // Clicking the tab icon or closing a background tab must not
          // blur the terminal or the reply field that still owns input.
          onMouseDown={e => { if (desktop && e.button === 0) e.preventDefault() }}
          className="dterm-tabs no-scrollbar relative isolate flex min-w-0 flex-1 items-stretch overflow-x-auto"
        >
          {/* The raised pill, as in the side panels and the segmented control:
              selection is a lift that slides, not a colour that reappears. It
              fades with the tab under it while that tab is dragged. */}
          <span
            aria-hidden
            style={pill.style}
            className={clsx(
              'pointer-events-none absolute top-0 left-0',
              'dterm-pill',
              pill.ready &&
                'transition-[transform,width,opacity] duration-[var(--duration-base)] ease-[var(--ease-spring)]',
              dragId !== null && dragId === activeTabId && 'opacity-50',
            )}
          />
          {shownTabs.map((tab) => {
            const index = tabs.indexOf(tab)
            const Icon = kindIcon[tab.kind]
            const active = tab.id === activeTabId
            // The agent behind this tab wants a look — the badge shows on
            // background tabs only, because focusing the tab is the look.
            const agent = tab.kind === 'agent' && tab.agentId
              ? agents.find(a => a.id === tab.agentId)
              : undefined
            // In a split, more than one tab is on screen. Both are lifted out of
            // the strip's background; only the focused one is marked, because
            // "which pane am I typing into" is the question a split raises.
            // Zoomed, the strip says what it always says: what you can see.
            const inPane = panes.includes(tab.id)
            const onScreen = inPane && (!zoomed || active)
            const isDragging = dragId === tab.id
            return (
              <div
                key={tab.id}
                data-tab-id={tab.id}
                data-current={active}
                data-visible={onScreen}
                data-pill-key={tab.id}
                data-flip-key={tab.id}
                // Double-clicking the tab zooms its pane. The pane itself cannot
                // take the gesture: inside a terminal a double-click selects a
                // word, and inside the file browser it opens what was hit.
                onDoubleClick={() => {
                  // It means "show me this one big" — and on the pane that is
                  // already filling the area, the opposite.
                  if (active && zoomed) {
                    toggleZoom()
                    return
                  }
                  if (!active) setActiveTab(tab.id)
                  if (!zoomed) toggleZoom()
                }}
                onPointerDown={(e) => onPointerDown(e, tab, index)}
                onPointerMove={onPointerMove}
                onPointerUp={(e) => void onPointerUp(e)}
                onPointerCancel={() => {
                  drag.current = null
                  setDragId(null)
                  setDropIndex(null)
                  setTearing(false)
                }}
                onContextMenu={(e) =>
                  openContextMenu(e, [
                    {
                      label: t('area.ownPane'),
                      icon: SplitSquareHorizontal,
                      hint: inPane
                        ? t('area.alreadySplit')
                        : panes.length >= MAX_PANES
                          ? t('area.paneLimit', { n: MAX_PANES })
                          : undefined,
                      disabled: inPane || panes.length >= MAX_PANES,
                      onSelect: () => splitWith(tab.id),
                    },
                    {
                      label: zoomed && active ? t('area.backToSplit') : t('area.fillWithThis'),
                      icon: zoomed && active ? Shrink : Expand,
                      hint: t('area.fill.hint'),
                      disabled: panes.length < 2 || !inPane,
                      onSelect: () => {
                        if (active && zoomed) {
                          toggleZoom()
                          return
                        }
                        if (!active) setActiveTab(tab.id)
                        if (!zoomed) toggleZoom()
                      },
                    },
                    {
                      label: t('area.closePane'),
                      icon: Minimize2,
                      hint: t('area.closePane.hint'),
                      disabled: !inPane || panes.length < 2,
                      onSelect: () => closePane(tab.id),
                    },
                    // Tearing into a native window is a desktop-only trick.
                    ...(isDesktop
                      ? [
                          separator,
                          {
                            label: t('area.newWindow'),
                            icon: ExternalLink,
                            onSelect: () =>
                              void detachTab(
                                tab.id,
                                Math.round(window.screenX + 80),
                                Math.round(window.screenY + 80),
                                Math.max(720, Math.round(window.innerWidth * 0.62)),
                                Math.max(480, Math.round(window.innerHeight * 0.72)),
                              ),
                          },
                        ]
                      : []),
                    separator,
                    {
                      label: t('area.closeTab'),
                      icon: X,
                      onSelect: () => void closeTab(tab.id),
                    },
                    {
                      label: t('area.closeOthers'),
                      icon: XCircle,
                      disabled: tabs.length < 2,
                      onSelect: () => closeGroup(tabs.filter(other => other.id !== tab.id)),
                    },
                    {
                      label: t('area.closeRight'),
                      icon: ChevronsRight,
                      disabled: index >= tabs.length - 1,
                      onSelect: () => closeGroup(tabs.slice(index + 1)),
                    },
                  ])
                }
                className={clsx(
                  // touch-pan-x: a finger swiping sideways scrolls the strip
                  // natively (the browser cancels our pointer drag, which
                  // onPointerCancel tidies up); a mouse still reorders tabs.
                  'group relative flex min-w-0 shrink-0 touch-pan-x items-center select-none',
                  'dterm-tab',
                  'transition-[color,opacity] duration-[var(--duration-quick)]',
                  active
                    ? 'text-ink-100'
                    : onScreen
                      ? 'text-ink-300 hover:text-ink-200'
                      : 'text-ink-400 hover:text-ink-200',
                  isDragging && 'opacity-50',
                )}
              >
                {agent
                  ? <CliMark cli={cliName(agent.command)} />
                  : <Icon size={16} className="shrink-0 opacity-70" />}
                <button
                  type="button"
                  aria-current={active}
                  title={tab.title}
                  className="dterm-label truncate"
                  onKeyDown={browseTabs}
                  onFocus={e => {
                    const tab = e.currentTarget.parentElement
                    if (stripRef.current && tab) revealTab(stripRef.current, tab)
                  }}
                  // Pointer activation already happened on capture.
                  onClick={e => { if (e.detail === 0) activate(tab) }}
                >
                  {tab.title}
                </button>
                {agent && tab.status !== 'opening' && tab.status !== 'closed' && tab.status !== 'error' && (
                  <SessionStatus agent={agent} disconnected={!connections?.[tab.serverId]?.connected} />
                )}
                {tab.status === 'opening' && (
                  <span className="dterm-status animate-breathe" data-state="opening" role="img"
                    title={t('desktop.pane.connecting')} aria-label={t('desktop.pane.connecting')} />
                )}
                {(tab.status === 'closed' || tab.status === 'error') && (
                  <span className="dterm-status" data-state={tab.status} role="img"
                    title={tab.error || t('serverDetail.disconnected')}
                    aria-label={t(tab.status === 'error' ? 'term.openFailed' : 'serverDetail.disconnected')} />
                )}
                <Tooltip label={t('area.closeTab')}>
                  <button
                    aria-label={t('area.closeTab') + ' · ' + tab.title}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      void closeTab(tab.id)
                    }}
                    className={clsx(
                      'dterm-close',
                      'pressable ml-0.5 rounded-[5px] p-0.5 text-ink-500 opacity-0 group-hover:opacity-100 hover:bg-ink-100/10 hover:text-ink-100 focus-visible:opacity-100 active:bg-ink-100/15',
                      // Hover reveals it, and a touch screen has no hover: there
                      // the active tab shows its close outright, as a 28px
                      // square with a halo to 36, and the other tabs hide
                      // theirs completely — a transparent button at the end of
                      // a tab would close it when the tab was meant.
                      'touch:relative touch:flex touch:h-7 touch:w-7 touch:items-center touch:justify-center touch:p-0',
                      'touch:before:absolute touch:before:-inset-1',
                      active ? 'touch:opacity-100' : 'touch:invisible',
                    )}
                  >
                    <X size={11} />
                  </button>
                </Tooltip>
              </div>
            )
          })}
        </div>

        <div className="dterm-controls flex shrink-0 items-center" onMouseDown={e => e.preventDefault()}>
          {canFind && <TerminalTypeControl/>}
          {canFind && <IconButton onClick={() => find.current?.()} tip={t('term.find.prompt')}>
            <Search />
          </IconButton>}
          {panes.length > 1 && canFlip && (
            <IconButton
              onClick={() => setSplitAxis(splitAxis === 'cols' ? 'rows' : 'cols')}
              tip={
                splitAxis === 'cols'
                  ? t('area.stackPanes', { cols: flipped.cols, rows: flipped.rows })
                  : t('area.sideBySide', { cols: flipped.cols, rows: flipped.rows })
              }
            >
              {splitAxis === 'cols' ? <Rows2 size={13} /> : <Columns2 size={13} />}
            </IconButton>
          )}
          {panes.length > 1 && (
            <IconButton
              onClick={toggleZoom}
              tip={zoomed ? t('area.unzoom') : t('area.zoom')}
            >
              {zoomed ? <Shrink size={13} /> : <Expand size={13} />}
            </IconButton>
          )}
          {panes.length > 1 && (
            <IconButton
              onClick={() => activeTabId && closePane(activeTabId)}
              tip={t('area.closePane.title')}
            >
              <Minimize2 size={13} />
            </IconButton>
          )}
          {/* A click is deliberate, so it asks what the pane should show —
              including a shell or an agent that is not open yet. ⌘\ is the
              impatient path and takes the next tab without asking. */}
          {tabs.length > 0 && <IconButton
            onClick={() => openDialog({ kind: 'split' })}
            disabled={panes.length >= MAX_PANES}
            tip={
              panes.length >= MAX_PANES
                ? t('area.paneLimit.title', { n: MAX_PANES })
                : t('area.addPane.title')
            }
          >
            {panes.length < 2 ? <Columns2 /> : <SplitSquareHorizontal size={13} />}
          </IconButton>}
          <DesktopControls />
        </div>
      </div>}

      {tearing && (
        <div className="dterm-detach">
          <span className="animate-rise-in">
            {t('area.releaseToDetach')}
          </span>
        </div>
      )}

      <div ref={areaRef} className="relative min-h-0 flex-1 bg-ink-800">
        {tabs.length === 0 ? (
          desktop ? <EmptyDesktop /> : <div className="dterm-empty"><TerminalSquare size={32} />
            <h2>{t('phone.noShell')}</h2><p>{t('phone.shellHint')}</p>
          </div>
        ) : (
          // Every tab stays mounted as a sibling of every other, and a split
          // only changes where each one is positioned. Moving a pane into a
          // grid cell would reparent it, and React reparenting means unmount —
          // which for a terminal means losing the scrollback and the shell.
          tabs.map((tab) => {
            const index = panes.indexOf(tab.id)
            const shown = index !== -1
            const focused = tab.id === activeTabId
            // Zoomed, the focused pane takes the area and its neighbours are
            // parked at pane size rather than hidden at full size, so putting
            // the split back costs no reflow.
            const filling = zoomed && focused
            const framed = shown && !zoomed && panes.length > 1
            return (
              <div
                key={tab.id}
                data-terminal={desktop && !['files', 'desktop', 'editor'].includes(tab.kind) ? (framed ? 'split' : 'single') : undefined}
                onPointerDownCapture={() => shown && !focused && setActiveTab(tab.id)}
                className="group/pane absolute overflow-hidden"
                style={
                  filling
                    ? { inset: 0 }
                    : shown && !zoomed
                      ? paneRect(index, panes.length, grid, colShares, rowShares)
                      : hiddenRect(panes.length, grid, colShares, rowShares)
                }
              >
                {tab.kind === 'files' ? (
                  <FileBrowser tab={tab} />
                ) : tab.kind === 'desktop' ? (
                  <DesktopPane tab={tab} />
                ) : tab.kind === 'editor' ? (
                  <EditorPane tab={tab} active={!covered && !overview && focused} />
                ) : (
                  <TerminalPane tab={tab} findRef={focused ? find : undefined} active={!covered && !overview && focused} visible={!overview && shown && (!zoomed || focused)} />
                )}

                {/* xterm paints an opaque background over the wrapper's outline.
                    Draw the focus frame on top, without stealing clicks or space. */}
                {framed && <div aria-hidden className={clsx(
                  'pointer-events-none absolute inset-0 z-10 border',
                  focused ? 'border-accent' : 'border-ink-400/30',
                )} />}

                {/* Reading one pane of a nine-way grid needs it bigger, and a
                    terminal cannot spare a double-click — inside one that
                    selects a word. So the zoom is a control of its own, on the
                    pane it acts on, appearing on hover. */}
                {!phone && panes.length > 1 && (shown || filling) && (
                  // The corner belongs to a wrapper: the button's touch halo
                  // positions it relative, which an `absolute` of its own
                  // would lose. And where there is no hover to reveal it, it
                  // is simply shown.
                  <span className="dterm-zoom absolute top-1.5 right-1.5 flex">
                    <button
                      onClick={() => {
                        if (!focused) setActiveTab(tab.id)
                        toggleZoom()
                      }}
                      aria-label={t(zoomed ? 'area.unzoom' : 'area.zoom')}
                      title={t(zoomed ? 'area.unzoom' : 'area.zoom')}
                      className={clsx(
                        iconButtonClass,
                        'opacity-0',
                        'transition-opacity duration-[var(--duration-quick)]',
                        'group-hover/pane:opacity-100 hover:text-ink-100 focus-visible:opacity-100 touch:opacity-100',
                      )}
                    >
                      {zoomed ? <Shrink size={12} /> : <Expand size={12} />}
                    </button>
                  </span>
                )}
              </div>
            )
          })
        )}

        {!zoomed && panes.length > 1 && (
          <PaneSeams
            count={panes.length}
            grid={grid}
            colShares={colShares}
            rowShares={rowShares}
            onCols={setDraggedCols}
            onRows={setDraggedRows}
          />
        )}
      </div>
      {desktop && <TerminalComposer />}
    </div>
  )
}
