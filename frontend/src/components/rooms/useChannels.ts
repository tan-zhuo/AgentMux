import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, on, rooms, teams, type RoomPreview } from '../../lib/api'
import { combineMessages, emptyDirectory, type RoomDirectory, type RoomMessage } from '../../lib/rooms'
import { readChanges, readRoomPages, roomPageSize, RoomReadTimeout, roomRefresh } from '../../lib/roomRefresh'
import { awaitingWork, type TeamRun } from '../../lib/team'
import { useI18n } from '../../store/useI18n'
import { useAppStore } from '../../store/useAppStore'
import { missingResult, searchRoom, type RoomDestination, type RoomSearchTarget } from './roomSearch'
export type { RoomSearchTarget } from './roomSearch'

function roomError(error: unknown) {
  if (!(error instanceof RoomReadTimeout)) return errText(error)
  return {
    zh: '群聊刷新超时，请检查连接后重试。',
    'zh-Hant': '群聊重新整理逾時，請檢查連線後重試。',
    ja: 'グループの更新がタイムアウトしました。接続を確認して再試行してください。',
    en: error.message,
  }[useI18n.getState().lang]
}

export type Edit = { view: 'people' | 'group' | 'member' | 'department'; id: string }
export type Channels = ReturnType<typeof useChannels>

// Fetch all snippets in a single request. Coalesce bursts when several agents
// finish together, and refresh after reconnecting even when the room is closed.
function useRoomPreviews(active: boolean) {
  const [previews, setPreviews] = useState(new Map<string, RoomPreview>())
  useEffect(() => {
    let live = true
    const owner = new AbortController()
    const reads = roomRefresh(async () => {
      if (document.hidden) return
      try {
        const latest = await rooms.previews(owner.signal)
        if (live) setPreviews(new Map(latest.map(item => [item.roomId, item])))
      } catch { /* Keep the last good snippets while offline. */ }
    }, 160)
    const refresh = reads.request
    reads.start()
    const offTeam = on('team:changed', refresh)
    const offRoom = on('rooms:changed', refresh)
    const poll = active ? window.setInterval(refresh, 60000) : undefined
    window.addEventListener('agentmux:stream-resumed', refresh)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      live = false
      owner.abort()
      reads.stop()
      clearInterval(poll)
      offRoom()
      offTeam()
      window.removeEventListener('agentmux:stream-resumed', refresh)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [active])
  return previews
}

export function useChannels(active: boolean) {
  const previews = useRoomPreviews(active)
  const [directory, setDirectory] = useState(emptyDirectory)
  const [loaded, ready] = useState(false)
  const [error, setError] = useState('')
  const [id, choose] = useState('all')
  // Pin only opaque room IDs. No message content or credentials leave the core.
  const [pins, setPins] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('agentmux.room.pins') || '[]')
      return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []
    } catch { return [] }
  })
  function pin(room: string) {
    const next = pins.includes(room) ? pins.filter(key => key !== room) : [...pins, room]
    setPins(next)
    try { localStorage.setItem('agentmux.room.pins', JSON.stringify(next)) } catch { /* Private session. */ }
  }
  const [edit, setEdit] = useState<Edit>()
  const [linked, link] = useState<TeamRun>()
  const [reload, refresh] = useState(0)
  const [destination, reveal] = useState<RoomDestination>()
  const seeking = useRef<AbortController | undefined>(undefined)
  const serial = useRef(0)
  const cancelSearch = useCallback(() => {
    seeking.current?.abort()
    seeking.current = undefined
    reveal(undefined)
  }, [])
  useEffect(() => () => seeking.current?.abort(), [])
  function pick(next: string) {
    cancelSearch()
    choose(next)
    setEdit(undefined)
  }
  const latest = useRef(emptyDirectory)
  const receive = useCallback((value: RoomDirectory) => {
    if (latest.current.revision > value.revision) return
    latest.current = value
    setDirectory(prev => prev.revision > value.revision ? prev : value)
    ready(true)
    setError('')
  }, [])
  const openSearch = useCallback(async (target: RoomSearchTarget) => {
    cancelSearch()
    const owner = new AbortController()
    seeking.current = owner
    const missing = missingResult(useI18n.getState().lang)
    try {
      const directory = await rooms.directory(owner.signal)
      const room = searchRoom(target, directory)
      if (!room) throw new Error(missing)
      if (target.scope === 'project' && !useAppStore.getState().snapshot.projects.some(p => p.id === target.scopeId)) {
        throw new Error(missing)
      }
      const hit: RoomDestination = { target, room, serial: ++serial.current }
      if (target.kind === 'message') {
        const message = await rooms.message(room, Number(target.id), owner.signal)
        if (message.roomId !== room || String(message.id) !== target.id) throw new Error(missing)
        hit.message = message
      } else if (target.kind === 'task') {
        const run = await teams.get(target.id, owner.signal)
        if (run.roomId !== room || run.id !== target.id) throw new Error(missing)
        hit.run = run
      }
      if (owner.signal.aborted) return
      if (latest.current.revision > directory.revision && searchRoom(target, latest.current) !== room) throw new Error(missing)
      receive(directory)
      setEdit(undefined)
      choose(room)
      reveal(hit)
    } catch (e) {
      if (!owner.signal.aborted) useAppStore.getState().toast('error', roomError(e))
    } finally {
      if (seeking.current === owner) seeking.current = undefined
    }
  }, [cancelSearch, receive])
  const needsDirectory = active || !loaded
  useEffect(() => {
    if (!needsDirectory) return
    let live = true
    const owner = new AbortController()
    // File versions change independently of the directory revision.
    // Never replace a new grant list with a slower, earlier response.
    let sequence = 0
    const reads = roomRefresh(async () => {
      if (document.hidden) return
      const current = sequence
      try {
        const data = await rooms.directory(owner.signal)
        if (live && current === sequence) receive(data)
      } catch (e) {
        if (live && current === sequence) setError(roomError(e))
      }
    }, 60)
    const load = () => {
      sequence++
      reads.request()
    }
    reads.start()
    const stop = on<string>('rooms:changed', room => { if (!room) load() })
    const timer = window.setInterval(load, 60000)
    window.addEventListener('agentmux:stream-resumed', load)
    window.addEventListener('focus', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      live = false
      owner.abort()
      stop()
      reads.stop()
      clearInterval(timer)
      window.removeEventListener('agentmux:stream-resumed', load)
      window.removeEventListener('focus', load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [needsDirectory, reload, receive])
  const save = async (next: RoomDirectory, roomId?: string) => {
    const value = await rooms.save(next)
    receive(value)
    const selected = roomId || id
    pick(value.groups.some(g => g.id === selected) ? selected : 'all')
  }
  return { id, pins, pin, destination, cancelSearch, openSearch, directory, previews, loaded, error, edit, pick, setEdit, save, linked, link, retry: () => refresh(v => v + 1) }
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
  // This ref lives for the room, across the progress and chat tab remounts.
  const jumpTarget = useRef('')
  const pending = useRef(new Set<string>())
  const cache = useRef(new Map<string, TeamRun>())
  const oldest = useRef(0)
  const newest = useRef(0)
  const loadingOlder = useRef(false)
  const reader = useRef<AbortSignal | undefined>(undefined)
  const requestRuns = useRef<() => void>(() => {})
  const retry = useRef<() => void>(() => {})
  const acceptRuns = useCallback((batch: TeamRun[]) => {
    let changed = false
    for (const run of batch) {
      if (run.roomId !== id || (cache.current.get(run.id)?.revision ?? -1) >= run.revision) continue
      cache.current.set(run.id, run)
      changed = true
    }
    if (changed) setRuns(new Map(cache.current))
  }, [id])
  const receive = useCallback((run: TeamRun) => acceptRuns([run]), [acceptRuns])
  const stage = useCallback((rows: RoomMessage[]) => {
    if (!rows.length) return
    setMessages(old => combineMessages(old, rows, id))
    for (const row of rows) {
      if (row.roomId === id && row.runId && (cache.current.get(row.runId)?.revision ?? -1) < (row.runRevision ?? 0)) {
        pending.current.add(row.runId)
      }
    }
  }, [id])
  const merge = useCallback(async (rows: RoomMessage[]) => {
    stage(rows)
    if (pending.current.size) requestRuns.current()
  }, [stage])
  // A direct hit may be years older than the loaded window. Keep that one
  // record outside the paging cursor so "load earlier" never skips a page.
  const [position, locate] = useState<RoomMessage>()
  const seek = useCallback((message: RoomMessage) => {
    if (message.roomId !== id) return
    jumpTarget.current = 'rw-post/' + message.id
    locate(message)
    if (oldest.current && message.id >= oldest.current) stage([message])
    if (message.runId) {
      pending.current.add(message.runId)
      requestRuns.current()
    }
  }, [id, stage])
  const more = async () => {
    if (loadingOlder.current || !older || !messages.length) return
    const signal = reader.current
    loadingOlder.current = true
    setPaging(true)
    try {
      const rows = await readRoomPages(id, 0, (room, before) => rooms.messages(room, before, signal),
        () => !signal?.aborted, oldest.current || messages[0].id)
      if (signal?.aborted) return
      if (rows.length) oldest.current = rows[0].id
      setOlder(rows.length === roomPageSize)
      await merge(rows)
    } catch (e) { if (!signal?.aborted) setError(roomError(e)) }
    finally { loadingOlder.current = false; setPaging(false) }
  }
  useEffect(() => {
    if (!active) return
    let live = true
    const owner = new AbortController()
    reader.current = owner.signal
    const visible = () => live && !document.hidden
    let needPage = true
    let recover = true
    let timer: number
    const fetching = new Set<string>()
    const dirty = pending.current
    const updates = roomRefresh(async () => {
      if (!visible()) return
      const withPage = needPage
      try {
        if (withPage) {
          needPage = false
          const until = recover ? oldest.current : newest.current
          // Consume the flag before awaiting. A reconnect mid-request must
          // trigger a second recovery, even after a successful first one.
          recover = false
          const page = await readRoomPages(id, until, (room, before) => rooms.messages(room, before, owner.signal), visible)
          if (!visible()) return
          // A recovery page can overlap older unloaded history. Preserve the
          // user's scroll window instead of growing it on every focus event.
          const rows = oldest.current ? page.filter(row => row.id >= oldest.current) : page
          if (!newest.current) setOlder(rows.length === roomPageSize)
          if (!oldest.current && rows.length) oldest.current = rows[0].id
          if (rows.length) newest.current = Math.max(newest.current, rows[rows.length - 1].id)
          stage(rows)
          const recent = new Set(rows.map(row => row.runId))
          for (const run of cache.current.values()) {
            if (!recent.has(run.id) && (run.status === 'running' || awaitingWork(run))) dirty.add(run.id)
          }
        }
        const missed = await readChanges(dirty, async key => {
          fetching.add(key)
          const run = await teams.get(key, owner.signal)
          if (run.roomId !== id || run.id !== key) throw new Error('Invalid room reference')
          return run
        }, acceptRuns, visible)
        if (!visible()) {
          for (const key of fetching) dirty.add(key)
          return
        }
        fetching.clear()
        for (const key of missed.keys()) dirty.add(key)
        stampAt(Date.now())
        if (missed.size) setError(roomError(missed.values().next().value))
        else if (withPage) setError('')
      } catch (e) {
        recover = true
        if (live) setError(roomError(e))
      } finally {
        if (live) {
          setLoading(false)
          if (withPage) {
            clearTimeout(timer)
            const running = [...cache.current.values()].some(r => r.status === 'running')
            timer = window.setTimeout(load, running ? 4000 : 30000)
          }
        }
      }
    }, 80)
    const load = () => { needPage = true; updates.request() }
    const resume = () => { recover = true; load() }
    // Only request the affected rows. A burst of reactions to one message
    // should never translate into one HTTP / Wails call per event.
    const reactions = new Set<number>()
    const changes = roomRefresh(async () => {
      const missed = await readChanges(reactions, async key => {
        const row = await rooms.message(id, key, owner.signal)
        if (row.roomId !== id || row.id !== key) throw new Error('Invalid room reference')
        return row
      }, rows => { void merge(rows) }, visible)
      if (missed.size && visible()) resume()
    }, 80)
    requestRuns.current = updates.request
    retry.current = resume
    updates.start()
    const off = on<string>('rooms:changed', key => { if (key === id) load() })
    const offReaction = on<{ roomId: string; messageId: number }>('rooms:reaction', ({ roomId, messageId }) => {
      if (roomId !== id || !visible()) return
      if (!oldest.current || messageId > newest.current) { load(); return }
      if (messageId < oldest.current) {
        if (loadingOlder.current) resume()
        return
      }
      reactions.add(messageId)
      changes.request()
    })
    const offTeam = on<string>('team:changed', key => {
      if (cache.current.has(key) || fetching.has(key)) {
        dirty.add(key)
        updates.request()
      }
    })
    window.addEventListener('agentmux:stream-resumed', resume)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      live = false
      owner.abort()
      for (const key of fetching) dirty.add(key)
      updates.stop()
      changes.stop()
      clearTimeout(timer)
      off()
      offTeam()
      offReaction()
      window.removeEventListener('agentmux:stream-resumed', resume)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [id, active, stage, merge, acceptRuns])
  return { messages, position, seek, runs, error, stamp, loading, older, more, paging, receive, merge, jumpTarget, refresh: () => retry.current() }
}
