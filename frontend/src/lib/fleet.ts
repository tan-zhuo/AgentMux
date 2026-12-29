import type { Server } from './types'

export type FleetSample = {
  serverId: string
  cpu: number | null
  memory: number | null
  disk: number | null
  mount: string
  load: number | null
  cores: number
  total: number
}

export const fleetExpiry = 60_000
export const fleetSorts = ['default', 'cpu', 'memory', 'disk', 'load'] as const
export type FleetSort = typeof fleetSorts[number]
export type FleetFilter = 'all' | 'high' | 'unread'
export type Reading = { state: 'ready' | 'high'; sample: FleetSample; at: number } |
  { state: 'pending' | 'failed' | 'stale'; sample?: undefined }
export const fleetThresholds = { cpu: 85, memory: 90, disk: 90 }

export function fleetReading(now: number, at?: number, sample?: FleetSample): Reading {
  if (at == null) return { state:'pending' }
  if (!sample) return { state: 'failed' }
  // Never let malformed/partial counters reach toFixed(), CSS, or sorting.
  const counter = (n: number | null, max = Infinity) =>
    n != null && Number.isFinite(n) && n >= 0 && n <= max ? n : null
  const cpu = counter(sample.cpu, 100)
  const memory = counter(sample.memory, 100)
  const disk = counter(sample.disk, 100)
  const load = counter(sample.load)
  if (cpu == null && memory == null && disk == null && load == null) return { state: 'failed' }
  if (cpu !== sample.cpu || memory !== sample.memory || disk !== sample.disk || load !== sample.load) {
    sample = { ...sample, cpu, memory, disk, load }
  }
  // Use the local request start, not a clock on another computer. A stalled
  // request or a hidden tab must not make an old reading look current.
  if (now - at >= fleetExpiry || now < at) return { state:'stale' }
  const high = (sample.cpu ?? -1) >= fleetThresholds.cpu || (sample.memory ?? -1) >= fleetThresholds.memory ||
    (sample.disk ?? -1) >= fleetThresholds.disk
  return { state:high ? 'high' : 'ready', sample, at }
}

export function fleetRows<S extends Pick<Server,'id'>>(hosts: S[], readings: Map<string,Reading>, filter: FleetFilter, sort: FleetSort) {
  const rows = hosts.filter(s => {
    if (filter === 'all') return true
    const state = readings.get(s.id)?.state
    return filter === 'high' ? state === 'high' : state === 'failed' || state === 'stale'
  })
  if (sort === 'default') return rows
  const value = (id:string) => readings.get(id)?.sample?.[sort] ?? -1
  return rows.sort((a,b) => value(b.id) - value(a.id))
}

export type FleetEntry = { fingerprint: string; at: number; sample?: FleetSample }
type ProbeTarget = { id: string; fingerprint: string }
type ReadBatch = (ids: string[], signal: AbortSignal) => Promise<FleetSample[]>

// Maintain one FIFO queue for a visible panel. A connection change only
// invalidates that connection. Restarting at the first host on every event
// can starve the tail of a large cluster and hammer the first six machines.
export function fleetMonitor(
  read: ReadBatch,
  publish: (updates: Map<string, FleetEntry>, busy: boolean) => void,
) {
  const targets = new Map<string, ProbeTarget>()
  const queue = new Set<ProbeTarget>()
  // New arrivals join the tail without continually extending the current
  // pass. Even a flapping connection cannot postpone other hosts' next pass.
  let pass = new Set<ProbeTarget>()
  let pending: AbortController | undefined
  let active: ProbeTarget[] = []
  let next: ReturnType<typeof setTimeout> | undefined
  let closed = false

  function refresh() {
    if (closed || pending || !targets.size) return
    clearTimeout(next)
    next = undefined
    pass = new Set(targets.values())
    for (const target of pass) queue.add(target)
    void drain()
  }

  async function drain() {
    if (closed || pending || !queue.size) return
    publish(new Map(), true)
    while (!closed && queue.size) {
      const batch: ProbeTarget[] = []
      active = batch
      for (const target of queue) {
        batch.push(target)
        queue.delete(target)
        if (batch.length === 6) break
      }
      const at = Date.now()
      const controller = new AbortController()
      pending = controller
      // Slightly longer than the service's 8s deadline. A broken HTTP
      // connection can otherwise keep an entire dashboard waiting forever.
      const timeout = setTimeout(() => controller.abort(), 12_000)
      let values: FleetSample[] = []
      try {
        const result = await read(batch.map(target => target.id), controller.signal)
        if (!controller.signal.aborted && Array.isArray(result)) values = result
      } catch {
        // Preserve successful readings in other batches, mark this one failed.
      } finally {
        clearTimeout(timeout)
        pending = undefined
        active = []
      }
      if (closed) return
      const updates = new Map<string, FleetEntry>()
      for (const target of batch) {
        pass.delete(target)
        if (targets.get(target.id) === target) {
          updates.set(target.id, {
            at, fingerprint: target.fingerprint,
            sample: values.find(v => v?.serverId === target.id),
          })
        }
      }
      publish(updates, queue.size > 0)
      if (!pass.size && !next && !closed && targets.size) next = setTimeout(automatic, 20_000)
    }
  }

  function automatic() {
    next = undefined
    // A newly connected machine may have joined during the idle period.
    // Keep the original scan on schedule without overlapping active calls.
    if (pending) {
      pass = new Set(targets.values())
      for (const target of pass) {
        if (!active.includes(target)) queue.add(target)
      }
    } else refresh()
  }

  function update(online: ReadonlyMap<string, string>) {
    if (closed) return
    const initial = !targets.size
    for (const [id, target] of targets) {
      if (online.get(id) !== target.fingerprint) {
        targets.delete(id)
        queue.delete(target)
        pass.delete(target)
      }
    }
    for (const [id, fingerprint] of online) {
      if (targets.has(id)) continue
      const target = { id, fingerprint }
      targets.set(id, target)
      queue.add(target)
    }
    if (initial) pass = new Set(targets.values())
    if (!targets.size) {
      clearTimeout(next)
      next = undefined
      pending?.abort()
    } else void drain()
  }

  function stop() {
    closed = true
    clearTimeout(next)
    pending?.abort()
    targets.clear()
    queue.clear()
    pass.clear()
  }
  return { update, refresh, stop }
}
