import { useEffect, useState } from 'react'
import { call, errText } from '../../lib/api'
import type { Staffing } from '../../lib/staffing'

export function useStaffing(room: string) {
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{ room: string; attempt: number; data?: Staffing; error?: string }>()
  useEffect(() => {
    if (!room) return
    let live = true
    void call<Staffing>('OrchService','RoomStaffing', room).then(data => {
      if (live) setResult({room, attempt, data})
    }, e => { if (live) setResult({room, attempt, error: errText(e)}) })
    return () => { live = false }
  }, [room, attempt])
  const current = room && result?.room === room && result.attempt === attempt ? result : undefined
  return { data: current?.data, error: current?.error ?? '', loading: !!room && !current, refresh: () => retry(n => n+1) }
}
