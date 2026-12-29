import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { roomRead, roomRefresh } from '../../lib/roomRefresh'
import { useBossText } from './bossText'
import { callWithSignal, errText, on } from '../../lib/api'
import type { ITRole } from '../../lib/itRoles'
import type { RoomMessage } from '../../lib/rooms'
import type { ChatSession } from './chatSession'

export type ChatEmployee = { id:string; role:ITRole; name:string; duty:string; avatar?:string }
interface Source {id:string; name:string; provider:string; model:string; personal:boolean}
export interface BossState {
  inherited?:boolean
  defaultId?:string
  setup?:import('../../lib/launch').SetupState
  autoSetup?:import('../../lib/launch').AutoSetup
  revision:number; enabled:boolean; unavailable:boolean; desktop:boolean
  sources:Source[]; models:Source[]; sourceId:string; model:string; auto:boolean; employees:ChatEmployee[]
}

export function useBoss(room:string, active:boolean, revision:number, session:ChatSession) {
  const bt = useBossText()
  const [state,replace] = useState<BossState>()
  const [reload,refresh] = useState(0)
  const [error,warn] = useState('')
  const [open,show] = useState(false)
  const noteKey = 'agentmux.room.note.'+room
  const [note,setNote] = useState(() => {
    try { return localStorage.getItem(noteKey)==='1' }
    catch { return true }
  })
  function local(value:boolean) {
    setNote(value)
    try {
      if(value) localStorage.setItem(noteKey,'1')
      else localStorage.removeItem(noteKey)
    } catch { /* session only */ }
  }

  const outgoing = useSyncExternalStore(session.subscribe, session.delivery)
  const epoch = useRef(0)
  function set(next: BossState) {
    epoch.current++
    replace(next)
    warn('')
  }
  function retry() {refresh(n=>n+1)}
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const options = roomRefresh(async () => {
      const version = epoch.current
      try {
        const next = await roomRead(signal => callWithSignal<BossState>(signal,'CloudService','BossOptions',room), controller.signal)
        if (!controller.signal.aborted && version === epoch.current) set(next)
      } catch (e) {
        if (!controller.signal.aborted && version === epoch.current) warn(errText(e))
      }
    }, 120)
    options.start()
    const off = on<string>('rooms:changed', key => { if (!key || key===room) options.request() })
    window.addEventListener('agentmux:stream-resumed',options.request)
    window.addEventListener('focus',options.request)
    return () => {
      controller.abort()
      off()
      options.stop()
      window.removeEventListener('focus',options.request)
      window.removeEventListener('agentmux:stream-resumed',options.request)
    }
  },[room,revision,active,reload])

  async function speak(person:ChatEmployee|undefined, text:string, setupId?:string) {
    if (!state?.enabled || note || !session.start(state.revision,person)) return
    const version = epoch.current
    // Allow the 150s server deadline plus a small transport grace period.
    // A lost acknowledgement must never lead to an automatic second charge.
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 170_000)
    try {
      const result = await callWithSignal<{state:BossState;messages:RoomMessage[]}>(controller.signal,'CloudService',setupId?'BossStartProject':'BossSpeak',room,state.revision,setupId??person?.id??'',text)
      if (version === epoch.current) set(result.state)
      session.finish(result.messages)
    } catch (e) {
      session.fail(controller.signal.aborted || e instanceof TypeError ? bt('unknown') : errText(e))
      retry()
    } finally {
      clearTimeout(timer)
    }
  }

  async function stop() {
    const request = session.stopping()
    if (!request) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 15_000)
    try { await callWithSignal(controller.signal,'CloudService','BossCancel',room,request.revision) }
    catch (e) { session.stopFailed(request,errText(e)) }
    finally { clearTimeout(timer) }
  }

  const people = state?.enabled ? state.employees : []
  const source = state?.sources.find(s=>s.id===state.sourceId)
  const pending = outgoing?.status === 'sending' || outgoing?.status === 'stopping' ? outgoing : undefined
  const failed = outgoing?.status === 'failed' ? outgoing : undefined
  const enabled = !!state?.enabled && !note
  const destination = enabled ? JSON.stringify([state.sourceId,state.model,...(state.defaultId ? [state.defaultId] : [])]) : 'note'
  const single=state?.setup?.status==='armed' ? state.setup : undefined
  const reusable=(!state?.setup || state.setup.status==='ready') ? state?.autoSetup : undefined
  const armed=enabled ? single??reusable : undefined
  const expires=single?.expires
  useEffect(()=>{
    if (!active || !expires) return
    const timeout=window.setTimeout(retry,Math.max(1_000,expires-Date.now()+200))
    return ()=>window.clearTimeout(timeout)
  },[expires,active])
  return { room, armed, state, source, people, enabled, set, open, show, note, local, refresh:retry, error,
    session, pending, failed, outgoing, speak, stop, destination }
}
export type BossControl = ReturnType<typeof useBoss>
