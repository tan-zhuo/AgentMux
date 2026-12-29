import { shallow } from 'zustand/shallow'
import { RIGHT_MAX, RIGHT_MIN, SIDEBAR_MAX, SIDEBAR_MIN } from '../store/useAppStore'
import { useViewport } from './useCompact'
import { INBOX_MIN, MENU_MIN, menuLimit, navigationLimits, PROJECTS_MIN, SPLITTER, TERMINAL_MIN } from './paneLayout'
import { usePanelWidth } from './usePanelWidth'

export function useNavigationPanes(terminalMin: number, collapsed: boolean, hidden: boolean) {
  const width = useViewport(w => w)
  const menu = usePanelWidth('menu', MENU_MIN, menuLimit(width, terminalMin), 76)
  const limits = navigationLimits(width, terminalMin, menu.value)
  const projects = usePanelWidth('projects', PROJECTS_MIN, limits.projects,
    Math.min(304, Math.max(236, Math.round(width * .20))))
  const inbox = usePanelWidth('inbox', INBOX_MIN, limits.inbox, Math.min(350, Math.max(268, Math.round(width * .22))))
  const docked = !collapsed && limits.projects >= PROJECTS_MIN
  const rail = hidden || width < 640 ? 0 : menu.value + (docked ? projects.value : 0)
  return { menu, rail, projects: docked ? projects : null,
    inbox: !collapsed && limits.inbox >= INBOX_MIN ? inbox : null }
}

export type NavigationPanes = ReturnType<typeof useNavigationPanes>

export type PaneFit = {
  /** Width each docked panel gets, or null for one with no dock: closed,
   *  floating, or — the right one — squeezed out for want of room. */
  side: number | null
  right: number | null
  /** How wide each may be dragged with the other where it is. */
  sideMax: number
  rightMax: number
}

/**
 * Fits the side panels into a viewport beside a terminal of usable width.
 *
 * The stored widths were chosen on some other window — a monitor, usually —
 * and are honoured where they fit. Where they do not, the right panel yields
 * first, down to its minimum, then the sidebar down to its; and if the two
 * minima and the terminal still do not add up, the right panel gives up its
 * dock altogether and the caller floats it instead. The stored values are
 * left as they are throughout: widen the window and the panels come back.
 *
 * `side` and `right` are what each docked panel asks for, or null for one
 * that is not docked at all.
 */
export function fitPanes(viewport: number, side: number | null, right: number | null, terminalMin = TERMINAL_MIN): PaneFit {
  // Room beside the terminal for one panel, and for two.
  const alone = viewport - terminalMin - SPLITTER
  const shared = alone - SPLITTER

  if (side != null && right != null && shared >= SIDEBAR_MIN + RIGHT_MIN) {
    const s = Math.min(side, shared - RIGHT_MIN)
    const r = Math.min(right, shared - s)
    return {
      side: s,
      right: r,
      sideMax: Math.min(SIDEBAR_MAX, shared - RIGHT_MIN),
      rightMax: Math.min(RIGHT_MAX, shared - s),
    }
  }
  // One panel, or two that cannot both dock: the sidebar has the right of way.
  return {
    side: side == null ? null : Math.min(side, Math.max(SIDEBAR_MIN, alone)),
    right: side == null && right != null ? Math.min(right, Math.max(RIGHT_MIN, alone)) : null,
    sideMax: Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, alone)),
    rightMax: Math.min(RIGHT_MAX, Math.max(RIGHT_MIN, alone)),
  }
}

/** `fitPanes` against the live viewport, re-fitted as the window changes. */
export function useFittedPanes(side: number | null, right: number | null, terminalMin = TERMINAL_MIN, rail = 0): PaneFit {
  return useViewport((width) => fitPanes(width - rail, side, right, terminalMin), shallow)
}
