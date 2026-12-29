import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { callWithSignal } from '../lib/api'
import { fleetExpiry, fleetMonitor, fleetReading, fleetRows, type FleetEntry, type FleetSample, type FleetFilter, type FleetSort, type Reading } from '../lib/fleet'
import type { Server } from '../lib/types'
import { useAppStore } from '../store/useAppStore'

type Cached = FleetEntry & { reading: Reading }
const pending: Reading = { state: 'pending' }
const stale: Reading = { state: 'stale' }

export function useFleet(active: boolean) {
  const servers = useAppStore(s => s.snapshot.servers)
  const connections = useAppStore(s => s.connections)
  const states = useAppStore(s => s.connState)
  const [filter, setFilter] = useState<FleetFilter>('all')
  const [sort, setSort] = useState<FleetSort>('default')
  const cache = useRef(new Map<string, Cached>())
  const [readings, save] = useState(new Map<string, Cached>())
  const [busy, wait] = useState(false)
  const [visible, show] = useState(!document.hidden)
  const [now, tick] = useState(Date.now)
  const monitor = useRef<ReturnType<typeof fleetMonitor> | null>(null)
  const focus = useRef<{ ids: readonly string[]; detailId?: string }>({ ids: [] })
  const prioritize = useCallback((ids: readonly string[], detailId?: string) => {
    const prev = focus.current
    if (detailId === prev.detailId && ids.length === prev.ids.length && ids.every((id, i) => prev.ids[i] === id)) return
    focus.current = { ids: [...ids], detailId }
    monitor.current?.prioritize(ids, detailId)
  }, [])
  const refresh = useCallback(() => monitor.current?.refresh(), [])
  useEffect(() => {
    const wake = () => show(!document.hidden)
    document.addEventListener('visibilitychange', wake)
    return () => document.removeEventListener('visibilitychange', wake)
  }, [])

  // Tags, display names, lease counts and search edits are not connection changes.
  const online = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of servers) {
      if (s.kind !== 'desktop' && connections[s.id]?.connected) {
        map.set(s.id, JSON.stringify([s.kind, s.host, s.port, s.username, s.jumpServerId, states[s.id]?.at]))
      }
    }
    return map
  }, [servers, connections, states])

  const enabled = active && visible
  useEffect(() => {
    if (!enabled) {
      wait(false)
      return
    }
    tick(Date.now())
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      timer = undefined
      tick(Date.now())
      save(new Map(cache.current))
    }
    const poll = fleetMonitor(
      (ids, signal) => callWithSignal<FleetSample[]>(signal, 'MetricsService', 'Fleet', ids),
      (updates, working) => {
        wait(working)
        if (!updates.size) return
        const time = Date.now()
        for (const [id, entry] of updates) {
          cache.current.set(id, { ...entry, reading: fleetReading(time, entry.at, entry.sample) })
        }
        // Avoid re-sorting a large grid after every individual RPC, even
        // when a proxy returns hundreds of failed batches in quick succession.
        timer ??= setTimeout(flush, cache.current.size > 60 ? 160 : 0)
      },
    )
    poll.prioritize(focus.current.ids, focus.current.detailId)
    monitor.current = poll
    return () => {
      clearTimeout(timer)
      monitor.current = null
      poll.stop()
    }
  }, [enabled])

  useEffect(() => {
    const entries = cache.current
    let removed = false
    for (const [id, entry] of entries) {
      if (online.get(id) !== entry.fingerprint) {
        entries.delete(id)
        removed = true
      }
    }
    if (removed) save(new Map(entries))
    if (enabled) monitor.current?.update(online, entries)
  }, [enabled, online])

  // Reuse individual readings so memoized host rows outside the updated
  // batch are unchanged. Coalesce expiry wakeups for neighbouring batches.
  const { items, expiry } = useMemo(() => {
    const items = new Map<string, Reading>()
    let expiry = Infinity
    for (const [id, fingerprint] of online) {
      const hit = readings.get(id)
      let reading = hit?.fingerprint === fingerprint ? hit.reading : pending
      if (reading.sample) {
        const until = reading.at + fleetExpiry
        if (until <= now || reading.at > now) reading = stale
        else expiry = Math.min(expiry, until)
      }
      items.set(id, reading)
    }
    return { items, expiry }
  }, [online, readings, now])
  useEffect(() => {
    if (!enabled || !Number.isFinite(expiry)) return
    const timer = window.setTimeout(() => tick(Date.now()), Math.max(0, expiry - Date.now()))
    return () => clearTimeout(timer)
  }, [enabled, expiry])
  const rows = useCallback((hosts: Server[]) => fleetRows(hosts, items, filter, sort), [items, filter, sort])
  return { filter, setFilter, sort, setSort, items, busy, prioritize, refresh, rows, enabled }
}
