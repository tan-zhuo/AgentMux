import type { TeamMode } from '../../lib/team'

// Member numbers use the service's 1-based numbering. A draft can override
// any dependency, so only use the preset links until assignments are edited.
export function defaultLinks(mode: TeamMode, size: number): number[][] {
  return Array.from({ length: size }, (_, i) => {
    if (mode === 'review' && i === size - 1) return Array.from({ length: i }, (_, j) => j + 1)
    return mode === 'pipeline' && i ? [i] : []
  })
}

export function isCustomOrder(mode: TeamMode, links: number[][]) {
  const preset = defaultLinks(mode, links.length)
  return links.some((deps, i) => deps.length !== preset[i].length || deps.some(n => !preset[i].includes(n)))
}

export function orderRows(links: number[][]): number[][] {
  const levels: number[] = []
  const rows: number[][] = []
  links.forEach((deps, i) => {
    const level = Math.max(0, ...deps.map((dep) => levels[dep - 1] + 1))
    levels.push(level)
    rows[level] ??= []
    rows[level].push(i)
  })
  return rows
}
