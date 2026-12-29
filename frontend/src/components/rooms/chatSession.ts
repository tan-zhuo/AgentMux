import type { RoomMessage } from '../../lib/rooms'
import type { RoomReplyRef } from '../../lib/team'
import type { ChatEmployee } from './useBoss'

export interface Draft {
  files?: File[]
  uploading?: boolean
  uploadError?: string
  ids: string[]
  text: string
  chatId?: string
  quote?: { target:string; by:string; excerpt:string }
  thread?: RoomReplyRef
  // Remember the visible destination, never credentials or an API token.
  destination?: string
  setupId?: string
  discussOnly?: boolean
}

export type Outgoing =
  | { status: 'sending' | 'stopping'; draft: Draft; revision: number; person?: ChatEmployee; started: number; stopError?: string }
  | { status: 'failed'; draft: Draft; error: string; restored: boolean }
  | { status: 'received'; messages: RoomMessage[] }

const empty = (): Draft => ({ ids: [], text: '' })

// Scoped to one live RoomHub. Drafts and unconfirmed messages never go to
// localStorage. Only the editor subscribes to keystrokes, even in a long room.
export class ChatSession {
  private current = empty()
  private outgoing?: Outgoing
  private listeners = new Set<() => void>()

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
  private publish() { this.listeners.forEach(fn => fn()) }
  draft = () => this.current
  delivery = () => this.outgoing

  edit = (value: Draft) => {
    if (this.current.uploading) return
    if (this.outgoing?.status === 'failed' && this.outgoing.restored) this.outgoing = undefined
    this.current = value
    this.publish()
  }

  // A pending upload outlives a composer when switching groups. Only its
  // completion may release this draft or make it available for retry.
  beginUpload(draft: Draft) {
    if (this.current !== draft || draft.uploading || this.outgoing || !draft.files?.length) return
    const pending = {...draft, uploading:true, uploadError:undefined}
    this.edit(pending)
    return (error?: string) => {
      if (this.current !== pending) return
      this.current = error ? {...draft, uploadError:error} : empty()
      this.publish()
    }
  }

  start(revision: number, person?: ChatEmployee) {
    if (this.outgoing || this.current.files?.length || !this.current.text.trim()) return false
    this.outgoing = { status: 'sending', revision, draft: this.current, person, started: Date.now() }
    this.current = empty()
    this.publish()
    return true
  }

  stopping() {
    const turn = this.outgoing
    if (turn?.status !== 'sending') return
    this.outgoing = { ...turn, status: 'stopping', stopError: undefined }
    this.publish()
    return this.outgoing
  }

  stopFailed(request: Outgoing, error: string) {
    if (this.outgoing !== request || request.status !== 'stopping') return
    this.outgoing = { ...request, status: 'sending', stopError: error }
    this.publish()
  }

  finish(messages: RoomMessage[]) {
    this.outgoing = { status: 'received', messages }
    this.publish()
  }

  fail(error: string) {
    const turn = this.outgoing
    if (!turn || turn.status === 'received' || turn.status === 'failed') return
    const restored = !this.current.text && !this.current.files?.length && !this.current.ids.length && !this.current.thread
    if (restored) this.current = turn.draft
    this.outgoing = { status: 'failed', draft: turn.draft, error, restored }
    this.publish()
  }

  clear = () => {
    if (this.outgoing?.status === 'received' || this.outgoing?.status === 'failed') {
      this.outgoing = undefined
      this.publish()
    }
  }
}
