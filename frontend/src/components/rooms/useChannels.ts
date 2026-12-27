import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, on, rooms, teams } from '../../lib/api'
import { combineMessages, emptyDirectory, type RoomDirectory, type RoomMessage } from '../../lib/rooms'
import type { TeamRun, TeamStatus } from '../../lib/team'

export type Edit = { view: 'people' | 'group' | 'member' | 'department'; id: string }
export type Channels = ReturnType<typeof useChannels>

// Show the latest active or actionable run for each room on the rail and
// mobile switcher. Only summaries are needed outside the open conversation.
function useRoomStatuses(active: boolean) {
  const [statuses, setStatuses] = useState(new Map<string, TeamStatus>())
  useEffect(() => {
    let live = true
    let sequence = 0
    let timer: number
    async function load() {
      const version = ++sequence
      try {
        const latest = new Map<string, TeamStatus>()
        for (const run of await teams.list()) {
          if (run.roomId && !latest.has(run.roomId) && ['running', 'failed', 'review', 'draft'].includes(run.status)) {
            latest.set(run.roomId, run.status)
          }
        }
        if (live && version === sequence) setStatuses(latest)
      } catch {
        if (live && version === sequence) setStatuses(new Map())
      }
    }
    const refresh = () => {
      clearTimeout(timer)
      timer = window.setTimeout(load, 180)
    }
    if (active) refresh()
    const stop = on('team:changed', refresh)
    window.addEventListener('agentmux:stream-resumed', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      live = false
      clearTimeout(timer)
      stop()
      window.removeEventListener('agentmux:stream-resumed', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [active])
  return statuses
}

export function useChannels(active: boolean) {
  const statuses = useRoomStatuses(active)
  const [directory, setDirectory] = useState(emptyDirectory)
  const [loaded, ready] = useState(false)
  const [error, setError] = useState('')
  const [id, choose] = useState('all')
  const [edit, setEdit] = useState<Edit>()
  const [linked, link] = useState<TeamRun>()
  const [reload, refresh] = useState(0)
  function pick(next: string) {
    choose(next)
    setEdit(undefined)
  }
  function receive(value: RoomDirectory) {
    setDirectory(prev => prev.revision > value.revision ? prev : value)
    ready(true)
    setError('')
  }
  useEffect(() => {
    if (!active && loaded) return
    let live = true
    const load = async () => {
      try {
        const data = await rooms.directory()
        if (live) receive(data)
      } catch (e) {
        if (live) setError(errText(e))
      }
    }
    void load()
    const stop = on<string>('rooms:changed', room => { if (!room) void load() })
    const timer = window.setInterval(load, 60000)
    window.addEventListener('agentmux:stream-resumed', load)
    window.addEventListener('focus', load)
    return () => {
      live = false
      stop()
      clearInterval(timer)
      window.removeEventListener('agentmux:stream-resumed', load)
      window.removeEventListener('focus', load)
    }
  }, [active, loaded, reload])
  const save = async (next: RoomDirectory, roomId?: string) => {
    const value = await rooms.save(next)
    receive(value)
    const selected = roomId || id
    pick(value.groups.some(g => g.id === selected) ? selected : 'all')
  }
  return { id, directory, statuses, loaded, error, edit, pick, setEdit, save, linked, link, retry: () => refresh(v => v + 1) }
}

// Fetch messages at the channel boundary, and fetch each linked report only
// when first seen, changed or running. Never mix responses across channels.
export function useRoomFeed(id: string, active: boolean) {
  const [messages, setMessages] = useState<RoomMessage[]>([])
  const [runs, setRuns] = useState<Map<string, TeamRun>>(() => new Map())
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [older, setOlder] = useState(false)
  const [paging, setPaging] = useState(false)
  const [stamp, stampAt] = useState(0)
  const [reload, refresh] = useState(0)
  const pending = useRef(new Set<string>())
  const cache = useRef(new Map<string, TeamRun>())
  const receive = useCallback((run: TeamRun) => {
    if (run.roomId !== id || (cache.current.get(run.id)?.revision ?? -1) >= run.revision) return
    cache.current.set(run.id, run)
    setRuns(new Map(cache.current))
  }, [id])
  const lookup = useCallback(async (runId: string) => {
    const run = await teams.get(runId)
    if (run.roomId !== id) throw new Error('Invalid room reference')
    receive(run)
  }, [id, receive])
  const merge = useCallback(async (rows: RoomMessage[]) => {
    setMessages(old => combineMessages(old, rows, id))
    const ids = rows.filter(row => row.runId && (cache.current.get(row.runId)?.revision ?? -1) < (row.runRevision ?? 0))
      .map(row => row.runId)
    // Bound simultaneous Wails calls even on long histories.
    for (let start = 0; start < ids.length; start += 4) {
      await Promise.all(ids.slice(start, start + 4).map(lookup))
    }
  }, [id, lookup])
  const newest = useRef(0)
  const more = async () => {
    if (paging || !messages.length) return
    setPaging(true)
    try {
      const rows = await rooms.messages(id, messages[0].id)
      await merge(rows)
      setOlder(rows.length === 50)
    } catch (e) { setError(errText(e)) }
    finally { setPaging(false) }
  }
  useEffect(() => {
    if (!active) return
    let live = true
    let reading = false
    let queued = false
    let timer: number
    const load = async () => {
      if (!live) return
      if (reading) { queued = true; return }
      clearTimeout(timer)
      reading = true
      try {
        const rows = await rooms.messages(id)
        if (!live) return
        if (!newest.current) setOlder(rows.length === 50)
        // Fill a gap if more than one page arrived while disconnected.
        let page = rows
        while (newest.current && page.length === 50 && page[0].id > newest.current) {
          page = await rooms.messages(id, page[0].id)
          if (!live) return
          rows.unshift(...page)
        }
        const recent = new Set(rows.map(row => row.runId))
        await merge(rows)
        if (rows.length) newest.current = rows[rows.length - 1].id
        // Events for an older, paged-in run can arrive while reading the
        // latest page. Keep the pending flag until its lookup succeeds.
        for (const run of cache.current.values()) {
          if (!live) return
          if (pending.current.has(run.id) || (!recent.has(run.id) && run.status === 'running')) {
            pending.current.delete(run.id)
            try { await lookup(run.id) }
            catch (e) { pending.current.add(run.id); throw e }
          }
        }
        if (live) {
          stampAt(Date.now())
          setError('')
        }
      } catch (e) {
        if (live) setError(errText(e))
      } finally {
        reading = false
        if (live) {
          setLoading(false)
          const running = [...cache.current.values()].some(r => r.status === 'running')
          timer = window.setTimeout(load, queued ? 100 : running ? 4000 : 30000)
          queued = false
        }
      }
    }
    void load()
    const off = on<string>('rooms:changed', key => { if (key === id) void load() })
    const offTeam = on<string>('team:changed', key => {
      if (cache.current.has(key) || reading) {
        if (cache.current.has(key)) pending.current.add(key)
        void load()
      }
    })
    window.addEventListener('agentmux:stream-resumed', load)
    window.addEventListener('focus', load)
    return () => {
      live = false
      clearTimeout(timer)
      off()
      offTeam()
      window.removeEventListener('agentmux:stream-resumed', load)
      window.removeEventListener('focus', load)
    }
  }, [id, active, lookup, merge, reload])
  return { messages, runs, error, stamp, loading, older, more, paging, receive, merge, refresh: () => refresh(n => n + 1) }
}
