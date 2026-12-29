import { useRef, useState, type ClipboardEvent, type DragEvent, type RefObject } from 'react'
import { errText, rooms } from '../../lib/api'
import { encodeChatFile, fileText, hasFileTransfer, transferFiles, validateFiles } from '../../lib/chatFiles'
import { wrapCodeBlock } from '../../lib/chatCode'
import type { RoomMessage } from '../../lib/rooms'
import { useT } from '../../store/useI18n'
import { useChatFileText } from './chatFileText'
import type { ChatSession, Draft } from './chatSession'

export function useChatDraftFiles({
  room, revision, session, draft, disabled, addressed, textarea, close, warn, post, replace,
}: {
  room: string; revision: number; session: ChatSession; draft: Draft
  disabled: boolean; addressed: boolean; textarea: RefObject<HTMLTextAreaElement | null>
  close: () => void; warn: (text: string) => void; post: (message: RoomMessage) => void
  replace: (next: {text: string; start: number; end: number}, files: File[]) => void
}) {
  const t = useT()
  const label = useChatFileText()
  const picker = useRef<HTMLInputElement>(null)
  const [dragging, drag] = useState(false)
  const files = draft.files ?? []

  function update(next: File[]) {
    session.edit({...draft, files:next, uploadError:undefined})
    warn('')
    textarea.current?.focus({preventScroll:true})
  }
  function add(incoming: File[]) {
    close()
    if (disabled || session.draft() !== draft) return
    if (addressed) return warn(label('conflict'))
    const next = [...files, ...incoming]
    const why = incoming.length ? validateFiles(next) : 'missing'
    if (why) return warn(label(why))
    update(next)
  }
  async function convert(index: number) {
    if (disabled) return
    const file = files[index]
    try {
      const source = await fileText(file)
      if (session.draft() !== draft || !textarea.current?.isConnected) return
      const start = draft.text.length
      const lang = /\.([\w+#-]+)$/.exec(file.name)?.[1].toLowerCase()
      const block = wrapCodeBlock(draft.text + source, start, start + source.length, lang)
      if (!block) return warn(t('room.tooLong'))
      close()
      replace({...block, start:block.text.length, end:block.text.length}, files.filter((_,i) => i !== index))
    } catch { warn(label('binary')) }
  }
  async function send() {
    if (disabled || !files.length || session.draft() !== draft) return
    if (addressed) return warn(label('conflict'))
    const finish = session.beginUpload(draft)
    if (!finish) return
    let prepared = false
    try {
      const payload = await Promise.all(files.map(encodeChatFile))
      prepared = true
      const message = await rooms.postFiles(room, revision, draft.text.trim(), payload)
      // A room switch can unmount this composer while its request is in flight.
      // Keep delivery and the draft bound to the original room's session.
      finish()
      if (textarea.current?.isConnected) post(message)
      else session.finish([message])
    } catch (e) {
      const reason = errText(e)
      const key = !prepared ? 'missing' : reason.includes('invalid or oversized attachment image') ? 'invalid' :
        reason.includes('invalid attachment filename') ? 'filename' :
        reason.includes('room directory changed') ? 'changed' : 'failed'
      finish(label(key))
    }
    requestAnimationFrame(() => textarea.current?.focus({preventScroll:true}))
  }
  const events = {
    onPaste(e: ClipboardEvent) {
      if (!hasFileTransfer(e.clipboardData)) {
        const box = textarea.current
        if (box && e.target === box) {
          const added = e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n')
          if (box.value.length + added.length - (box.selectionEnd - box.selectionStart) > box.maxLength) {
            e.preventDefault()
            warn(t('room.tooLong'))
          }
        }
        return
      }
      e.preventDefault()
      e.stopPropagation()
      add(transferFiles(e.clipboardData))
    },
    onDragOver(e: DragEvent) {
      if (!hasFileTransfer(e.dataTransfer)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
      drag(!disabled)
    },
    onDragLeave(e: DragEvent) {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) drag(false)
    },
    onDrop(e: DragEvent) {
      drag(false)
      if (!hasFileTransfer(e.dataTransfer)) return
      e.preventDefault()
      e.stopPropagation()
      add(transferFiles(e.dataTransfer))
    },
  }
  return {files, picker, dragging, events, add, convert, send, remove:(i: number) => update(files.filter((_, j) => i !== j))}
}
