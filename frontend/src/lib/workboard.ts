import type { WorkboardItem, WorkboardRow } from './rooms'

export const loadFilters = ['all', 'blocked', 'overdue', 'loaded', 'unassigned'] as const
export type LoadFilter = typeof loadFilters[number]
export type LoadSort = 'attention' | 'highFirst' | 'lowFirst'

// An unassigned worker can still be involved in a failed or unaccepted job.
// Avoid suggesting spare capacity just because they have no upcoming stages.
export function matchesLoad(row: WorkboardRow, filter: LoadFilter): boolean {
  switch (filter) {
    case 'all': return true
    case 'overdue': return row.overdue > 0
    case 'blocked': return row.blocked > 0
    case 'loaded': return row.load > 0
    case 'unassigned': return row.load === 0 && !row.items?.length && row.roomOpen === 0
  }
}

function contains(text: string, query: string) {
  return text.normalize('NFKC').toLowerCase().includes(query.normalize('NFKC').trim().toLowerCase())
}

export function searchWorkboard(rows: WorkboardRow[], query: string) {
  if (!query.trim()) return rows
  return rows.filter(row => contains(row.name, query) || row.items?.some(item => contains(item.goal, query)))
}

export function workboardRows(rows: WorkboardRow[], filter: LoadFilter, sort: LoadSort) {
  return rows.filter(row => matchesLoad(row, filter)).sort((a, b) => {
    if (sort === 'attention') {
      const risk = b.blocked - a.blocked || b.overdue - a.overdue
      if (risk) return risk
    }
    return sort === 'lowFirst' ? a.load - b.load : b.load - a.load
  })
}

const priority = {blocked: 0, active: 1, review: 2, waiting: 3, done: 4}
export function workboardItems(items: WorkboardItem[], filter: LoadFilter, query = '') {
  return [...items].sort((a, b) => {
    if (query.trim()) {
      const hit = Number(contains(b.goal, query)) - Number(contains(a.goal, query))
      if (hit) return hit
    }
    if (filter === 'overdue') {
      const due = Number(b.reason === 'overdue') - Number(a.reason === 'overdue')
      if (due) return due
    }
    return priority[a.state] - priority[b.state] || b.updatedAt - a.updatedAt
  })
}
