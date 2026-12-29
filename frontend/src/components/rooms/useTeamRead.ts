import { useEffect, useState } from 'react'
import { errText, on } from '../../lib/api'
import { roomRead, roomRefresh } from '../../lib/roomRefresh'

// Use a stable read function per scope. Never render a prior scope's rows
// while a new query is loading or when the connection has failed.
export function useTeamRead<T>(read: (signal: AbortSignal) => Promise<T>, active = true) {
  const [result, set] = useState<{read: typeof read; data?: T; error?: string}>()
  const [reload, refresh] = useState(0)
  useEffect(() => {
    if (!active) return
    const owner = new AbortController()
    const poll = roomRefresh(async () => {
      if (document.hidden) return
      try {
        const data = await roomRead(read, owner.signal)
        if (!owner.signal.aborted) set({ read, data })
      } catch (e) {
        if (!owner.signal.aborted) set({ read, error: errText(e) })
      }
    }, 300)
    const off = on('team:changed', poll.request)
    const offRooms = on('rooms:changed', poll.request)
    const tick = setInterval(poll.request, 30_000)
    window.addEventListener('focus', poll.request)
    window.addEventListener('agentmux:stream-resumed', poll.request)
    document.addEventListener('visibilitychange', poll.request)
    poll.start()
    return () => {
      off(); offRooms(); poll.stop(); owner.abort(); clearInterval(tick)
      window.removeEventListener('focus', poll.request)
      window.removeEventListener('agentmux:stream-resumed', poll.request)
      document.removeEventListener('visibilitychange', poll.request)
    }
  }, [read, reload, active])
  return { ...(result?.read === read ? result : {}), refresh: () => refresh(n => n+1) }
}
