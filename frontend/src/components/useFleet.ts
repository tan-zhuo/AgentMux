import { useEffect, useMemo, useRef, useState } from 'react'
import { callWithSignal } from '../lib/api'
import { fleetExpiry, fleetMonitor, fleetReading, fleetRows, type FleetEntry, type FleetSample, type FleetFilter, type FleetSort, type Reading } from '../lib/fleet'
import type { Server } from '../lib/types'
import { useAppStore } from '../store/useAppStore'

export function useFleet(active: boolean) {
  const servers = useAppStore(s => s.snapshot.servers)
  const connections = useAppStore(s => s.connections)
  const states = useAppStore(s => s.connState)
  const [filter, setFilter] = useState<FleetFilter>('all')
  const [sort, setSort] = useState<FleetSort>('default')
  const [readings, save] = useState(new Map<string, FleetEntry>())
  const [busy, wait] = useState(false)
  const [visible, show] = useState(!document.hidden)
  const [now, tick] = useState(Date.now)
  const monitor = useRef<ReturnType<typeof fleetMonitor> | null>(null)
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
    const poll = fleetMonitor(
      (ids, signal) => callWithSignal<FleetSample[]>(signal, 'MetricsService', 'Fleet', ids),
      (updates, working) => {
        wait(working)
        if (!updates.size) return
        tick(Date.now())
        save(previous => {
          const next = new Map(previous)
          for (const [id, value] of updates) next.set(id, value)
          return next
        })
      },
    )
    monitor.current = poll
    return () => {
      monitor.current = null
      poll.stop()
    }
  }, [enabled])

  useEffect(() => {
    save(previous => {
      let next: Map<string, FleetEntry> | undefined
      for (const [id, entry] of previous) {
        if (online.get(id) !== entry.fingerprint) {
          next ??= new Map(previous)
          next.delete(id)
        }
      }
      return next ?? previous
    })
    if (enabled) monitor.current?.update(online)
  }, [enabled, online])

  // Only wake the panel for an actual expiry. A five-second interval used
  // to rerender every host row even while all counters were unchanged.
  const { items, expiry } = useMemo(() => {
    const items = new Map<string, Reading>()
    let expiry = Infinity
    for (const [id, fingerprint] of online) {
      const value = readings.get(id)
      const hit = value?.fingerprint === fingerprint ? value : undefined
      const reading = fleetReading(now, hit?.at, hit?.sample)
      if (reading.sample) expiry = Math.min(expiry, reading.at + fleetExpiry)
      items.set(id, reading)
    }
    return { items, expiry }
  }, [online, readings, now])
  useEffect(() => {
    if (!enabled || !Number.isFinite(expiry)) return
    const timer = window.setTimeout(() => tick(Date.now()), Math.max(0, expiry - Date.now()))
    return () => clearTimeout(timer)
  }, [enabled, expiry, now])
  return {
    filter, setFilter, sort, setSort, items, busy,
    refresh: () => monitor.current?.refresh(),
    rows: (hosts: Server[]) => fleetRows(hosts, items, filter, sort),
  }
}
