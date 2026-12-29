import type { ConversationItem } from '../../lib/conversation'

const minute = 60_000

// Dates use the operator's selected time zone, even on remote clients. A
// legacy handoff can have an ordering anchor without a recorded timestamp.
export function timelineRows(items: ConversationItem[], date: (seconds: number) => string) {
  let prior: ConversationItem | undefined
  let day = ''
  return items.map(item => {
    const nextDay = date(item.at / 1000)
    const start = day !== nextDay
    const gap = prior ? item.at - prior.at : 0
    const timed = item.kind !== 'dialogue' || item.turn.atMs > 0
    const timeBreak = timed && (start || gap >= 5 * minute)
    // Group consecutive notes or stickers without merging their reactions
    // or collapsing the identity of two independent work orders.
    const joined = !start && gap >= 0 && gap < 2 * minute && item.kind === 'post' &&
      !item.message.runId && !item.message.assistant && prior?.kind === 'post' && !prior.message.runId && !prior.message.assistant
    day = nextDay
    prior = item
    return { item, day: start ? day : '', timeBreak, joined }
  })
}
