import type { SplitAxis } from '../store/useAppStore'

const CELL_MIN_W = 330
const CELL_MIN_H = 176
export const TERMINAL_MIN = 620
export const SPLITTER = 4

// Collapse navigation before shrinking the terminal grid.
export function railWidth(width: number, collapsed: boolean, terminalMin: number) {
  const normal = width <= 1160 ? 177 : width <= 1280 ? 191 : Math.min(254, Math.round(width * 0.16))
  if (width < 640) return 0
  return collapsed || width < 1000 || width - normal < terminalMin ? 64 : normal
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
