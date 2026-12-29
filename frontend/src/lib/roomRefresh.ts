import type { RoomMessage } from './rooms'

// A stalled read must not hold the queue indefinitely. Use an ordinary
// controller for desktop webviews that do not provide AbortSignal.timeout.
export async function roomRead<T>(work: (signal: AbortSignal) => Promise<T>, owner?: AbortSignal, timeout = 15_000) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (owner?.aborted) throw owner.reason
  owner?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, timeout)
  try {
    const value = await work(controller.signal)
    if (!controller.signal.aborted) return value
  } catch (e) {
    if (!controller.signal.aborted) throw e
  } finally {
    clearTimeout(timer)
    owner?.removeEventListener('abort', cancel)
  }
  if (owner?.aborted) throw owner.reason
  throw new RoomReadTimeout('Room refresh timed out. Check your connection and retry.')
}

export class RoomReadTimeout extends Error {}

// One refresh at a time, followed by at most one trailing refresh. Don't
// restart the delay on each event: an active team may never go quiet.
export function roomRefresh(work: () => Promise<void>, delay: number) {
  let stopped = false
  let reading = false
  let queued = false
  let timer: ReturnType<typeof setTimeout> | undefined
  async function run() {
    timer = undefined
    if (stopped) return
    reading = true
    try { await work() }
    finally {
      reading = false
      if (queued) {
        queued = false
        request()
      }
    }
  }
  function request() {
    if (stopped || timer !== undefined) return
    if (reading) queued = true
    else timer = setTimeout(run, delay)
  }
  return {
    request,
    start() { if (!reading && timer === undefined) void run() },
    stop() { stopped = true; clearTimeout(timer) },
  }
}

export const roomPageSize = 50

// The cursor is exclusive, and IDs are monotonic within a room. A stale or
// invalid cursor must never cause an unbounded loop on reconnect.
export async function readRoomPages(room: string, until: number,
  read: (room: string, before: number) => Promise<RoomMessage[]>, live: () => boolean, before = 0) {
  const pages: RoomMessage[][] = []
  do {
    const page = await read(room, before)
    if (!live()) return []
    if (page.length > roomPageSize || page.some((row, i) =>
      row.roomId !== room || !Number.isSafeInteger(row.id) || row.id <= (i ? page[i - 1].id : 0) ||
      before && row.id >= before)) throw new Error('Invalid room history')
    pages.push(page)
    if (page.length < roomPageSize) break
    before = page[0].id
  } while (until && before > until)
  return pages.length === 1 ? pages[0] : pages.reverse().flat()
}

// A bad reference must not prevent other reports or reactions from arriving.
// Remove keys before sending each batch so notifications received during the
// request can requeue those same keys for the next pass.
export async function readChanges<K, V>(pending: Set<K>, read: (key: K) => Promise<V>,
  publish: (items: V[]) => void, live: () => boolean) {
  const missed = new Map<K, unknown>()
  const keys = [...pending]
  for (let i = 0; i < keys.length && live(); i += 4) {
    const batch = keys.slice(i, i + 4)
    for (const key of batch) pending.delete(key)
    const result = await Promise.allSettled(batch.map(async key => read(key)))
    if (!live()) break
    const values: V[] = []
    result.forEach((r, index) => {
      if (r.status === 'fulfilled') values.push(r.value)
      else missed.set(batch[index], r.reason)
    })
    if (values.length) publish(values)
    // On a complete network stall, leave the remaining keys in the queue
    // for the next reconnect instead of blocking it behind dozens of timeouts.
    if (result.every(r => r.status === 'rejected' && r.reason instanceof RoomReadTimeout)) break
  }
  return missed
}
