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
  distro?: string
  arch?: string
  cpuModel?: string
  product?: string
}

export const fleetExpiry = 60_000
export const fleetSorts = ['default', 'cpu', 'memory', 'disk', 'load'] as const
export type FleetSort = typeof fleetSorts[number]
export type FleetFilter = 'all' | 'high' | 'unread'
export type Reading = { state: 'ready' | 'high'; sample: FleetSample; at: number } |
  { state: 'pending' | 'failed' | 'stale'; sample?: undefined }
export const fleetThresholds = { cpu: 85, memory: 90, disk: 90 }

export function fleetReading(now: number, at?: number, sample?: FleetSample): Reading {
  if (at == null || !Number.isFinite(at)) return { state:'pending' }
  if (!sample) return { state: 'failed' }
  // Never let malformed/partial counters reach toFixed(), CSS, or sorting.
  const counter = (n: number | null, max = Infinity) =>
    n != null && Number.isFinite(n) && n >= 0 && n <= max ? n : null
  const cpu = counter(sample.cpu, 100)
  const memory = counter(sample.memory, 100)
  const disk = counter(sample.disk, 100)
  const load = counter(sample.load)
  if (cpu == null && memory == null && disk == null && load == null) return { state: 'failed' }
  const positiveInteger = (n:number) => Number.isSafeInteger(n) && n > 0 ? n : 0
  const cores = positiveInteger(sample.cores), total = positiveInteger(sample.total)
  const mount = disk != null && typeof sample.mount === 'string' ? sample.mount.slice(0, 512) : ''
  if (cpu !== sample.cpu || memory !== sample.memory || disk !== sample.disk || load !== sample.load ||
    cores !== sample.cores || total !== sample.total || mount !== sample.mount) {
    sample = { ...sample, cpu, memory, disk, load, cores, total, mount }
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

const maxHosts = 6
const refreshMs = 20_000
const timeoutMs = 12_000

// A single queue owns every due host. Alternate a page/selection batch with
// the oldest queued batch. Changing pages never resets the queue or cooldown.
export function fleetMonitor(
  read: ReadBatch,
  publish: (updates: Map<string, FleetEntry>, busy: boolean) => void,
) {
  const targets = new Map<string, ProbeTarget>()
  const queue = new Set<ProbeTarget>()
  const cooling = new Map<ProbeTarget, number>()
  const running = new Set<string>()
  const requests = new Set<{ batch: ProbeTarget[]; cancel: () => void }>()
  let priority: string[] = []
  let preferPage = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let busy = false

  function report(updates = new Map<string, FleetEntry>()) {
    // A large fleet can be continuously rotating. Don't disable a manual
    // refresh of the page just because another page is being sampled.
    const working = priority.length ? priority.some(id => {
      const host = targets.get(id)
      return host && (running.has(id) || queue.has(host))
    }) : !!requests.size
    if (updates.size || working !== busy) {
      busy = working
      publish(updates, busy)
    }
  }

  function schedule() {
    if (closed || timer != null || !cooling.size) return
    // Entries are appended in completion order. One wakeup suffices for all
    // peers due at the same time, even on a dashboard with thousands of rows.
    const due = cooling.values().next().value!
    timer = setTimeout(() => {
      timer = undefined
      const now = Math.max(due, Date.now())
      for (const [host, until] of cooling) {
        if (until > now) break
        cooling.delete(host)
        queue.add(host)
      }
      schedule()
      drain()
    }, Math.max(0, due - Date.now()))
  }

  function start(batch: ProbeTarget[]) {
    const controller = new AbortController()
    const at = Date.now()
    const job = { batch, cancel() { controller.abort(); finish([]) } }
    requests.add(job)
    const deadline = setTimeout(job.cancel, timeoutMs)
    function finish(values: FleetSample[]) {
      // Abort can arrive even if a platform never resolves the underlying
      // RPC. Retire the reservation exactly once and ignore any late result.
      if (!requests.delete(job)) return
      clearTimeout(deadline)
      if (closed) return
      const updates = new Map<string, FleetEntry>()
      const due = Date.now() + refreshMs
      for (const host of batch) {
        running.delete(host.id)
        if (targets.get(host.id) !== host) continue
        cooling.set(host, due)
        updates.set(host.id, {
          at, fingerprint: host.fingerprint,
          sample: values.find(v => v?.serverId === host.id),
        })
      }
      schedule()
      drain(updates)
    }
    try {
      void read(batch.map(h => h.id), controller.signal).then(
        result => finish(Array.isArray(result) ? result : []),
        () => finish([]),
      )
    } catch {
      // Some bridges can fail synchronously before returning a promise.
      queueMicrotask(() => finish([]))
    }
  }

  function drain(updates?: Map<string, FleetEntry>) {
    if (closed) return
    // At one second per batch, a single six-host lane can cover 360 hosts
    // before expiry. Above that, isolate slow peers in three lanes of two
    // without increasing the number of simultaneous SSH commands.
    const width = targets.size > maxHosts * fleetExpiry / 1000 ? 2 : maxHosts
    while (queue.size && running.size < maxHosts) {
      const batch: ProbeTarget[] = []
      function take(host: ProbeTarget | undefined) {
        if (host && !running.has(host.id) && queue.delete(host)) {
          running.add(host.id)
          batch.push(host)
        }
        return batch.length === width || running.size === maxHosts
      }
      if (preferPage) {
        for (const id of priority) if (take(targets.get(id))) break
      }
      if (batch.length < width && running.size < maxHosts) {
        for (const host of queue) if (take(host)) break
      }
      if (!batch.length) break
      preferPage = !batch.some(host => priority.includes(host.id)) || !preferPage
      start(batch)
    }
    report(updates)
  }

  function update(online: ReadonlyMap<string, string>, prior?: ReadonlyMap<string, FleetEntry>) {
    if (closed) return
    for (const [id, host] of targets) {
      if (online.get(id) === host.fingerprint) continue
      targets.delete(id)
      queue.delete(host)
      cooling.delete(host)
    }
    const arrivals: ProbeTarget[] = []
    for (const [id, fingerprint] of online) {
      if (!targets.has(id)) {
        const target = { id, fingerprint }
        targets.set(id, target)
        arrivals.push(target)
      }
    }
    if (prior?.size) {
      // Reopening a panel after only a partial scan must not repeatedly
      // restart at the beginning of the host list.
      const age = (h: ProbeTarget) => {
        const hit = prior.get(h.id)
        return hit?.fingerprint === h.fingerprint ? hit.at : -Infinity
      }
      arrivals.sort((a, b) => age(a) - age(b))
    }
    for (const target of arrivals) queue.add(target)
    if (!targets.size) {
      clearTimeout(timer)
      timer = undefined
    }
    for (const job of requests) {
      if (job.batch.every(host => !online.has(host.id))) job.cancel()
    }
    drain()
  }

  function prioritize(ids: readonly string[], detailId?: string) {
    if (closed) return
    const next = [...new Set(detailId ? [detailId, ...ids] : ids)]
    if (next.length === priority.length && next.every((id, i) => id === priority[i])) return
    priority = next
    // Keep the current turn. Toggling pages repeatedly must never steal an
    // already reserved FIFO turn from the rest of the fleet.
    report()
  }

  function refresh() {
    if (closed || (requests.size && !priority.length)) return
    for (const target of targets.values()) {
      if (running.has(target.id) || (requests.size && !priority.includes(target.id))) continue
      cooling.delete(target)
      queue.add(target)
    }
    drain()
  }

  function stop() {
    closed = true
    clearTimeout(timer)
    for (const job of requests) job.cancel()
    targets.clear()
    queue.clear()
    cooling.clear()
    running.clear()
  }
  return { update, prioritize, refresh, stop }
}
