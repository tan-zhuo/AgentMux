import type { SplitAxis } from '../store/useAppStore'

const CELL_MIN_W = 330
const CELL_MIN_H = 176
export const TERMINAL_MIN = 620
export const SPLITTER = 4

// The icon strip and the project list are separate panes. Neither should
// accidentally consume the other one's space or squeeze a live terminal.
export const MENU_MIN = 64
export const PROJECTS_MIN = 196
export const INBOX_MIN = 228

export function navigationLimits(width: number, terminalMin: number, menu: number) {
  const space = width - menu
  return {
    // Keep the task list and inspector usable side by side.
    projects: width < 1000 ? 0 : Math.min(440, space - Math.max(740, terminalMin)),
    inbox: width < 900 ? 0 : Math.min(460, space - 550),
  }
}

export function menuLimit(width: number, terminalMin: number) {
  // On a narrow screen the strip stays compact, leaving room for content.
  const body = width >= 1000 ? Math.max(740, terminalMin) + PROJECTS_MIN : 550 + INBOX_MIN
  return Math.max(MENU_MIN, Math.min(184, width - body))
}

// Reserve roughly 80 terminal columns first. A split should have room for
// two or three readable columns before we spend any width on docked panels.
export function terminalWidth(count: number) {
  return count > 4 ? 3 * CELL_MIN_W : count > 1 ? 2 * CELL_MIN_W : TERMINAL_MIN
}

export type Grid = { cols: number; rows: number }

/**
 * Keep the requested axis whenever it fits. Otherwise compare whole grids:
 * fixing width alone can undo the height check and turn nine panes into
 * nine three-line strips. In a genuinely small window maximize the worse
 * dimension relative to its minimum. A partial last row stretches to fit.
 */
export function paneGrid(count: number, axis: SplitAxis, w: number, h: number): Grid {
  if (count < 2) return { cols: 1, rows: 1 }
  const major = count <= 3 ? count : Math.ceil(Math.sqrt(count))
  const minor = Math.ceil(count / major)
  const preferred = axis === 'cols' ? major : minor
  const grid = (cols: number) => ({ cols, rows: Math.ceil(count / cols) })
  if (!w || !h) return grid(preferred)

  let best = preferred
  let score = 0
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols)
    const fit = Math.min(1, w / (cols * CELL_MIN_W), h / (rows * CELL_MIN_H))
    if (fit > score || (fit === score && Math.abs(cols - preferred) < Math.abs(best - preferred))) {
      best = cols
      score = fit
    }
  }
  return grid(best)
}
