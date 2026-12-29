import { call, isDesktop, isShellDesktop, rooms } from '../../lib/api'
import type { RoomAttachment, RoomMessage } from '../../lib/rooms'
import { maxChatBytes } from '../../lib/chatFiles'

export const photoTypes = new Set(['image/jpeg','image/png','image/gif','image/webp'])

export function attachmentName(input: string) {
  const name = input.replace(/[<>:"/\\|?*\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,'_').replace(/^[. ]+|[. ]+$/g,'')
  return name || 'attachment'
}

export function signature(data: Uint8Array, type:string) {
  const head = String.fromCharCode(...data.subarray(0,12))
  switch(type) {
    case 'image/png': return head.startsWith('\x89PNG\r\n\x1a\n')
    case 'image/jpeg': return head.startsWith('\xff\xd8\xff')
    case 'image/gif': return /^GIF8[79]a/.test(head)
    case 'image/webp': return head.startsWith('RIFF') && head.slice(8)==='WEBP'
    default: return false
  }
}

// Reject swapped or oversized responses before constructing a Blob. Only
// server-checked raster types may be displayed, never SVG, HTML or a URL.
export async function readAttachment(message:Pick<RoomMessage,'id'|'roomId'>,file:RoomAttachment,signal:AbortSignal) {
  if(!Number.isSafeInteger(file.size) || file.size<=0 || file.size>maxChatBytes) throw Error()
  const result = await rooms.file(message.roomId,message.id,file.id,signal)
  signal.throwIfAborted()
  if(result.name!==file.name || result.mime!==file.mime || result.data.length!==Math.ceil(file.size/3)*4) throw Error()
  const raw = atob(result.data)
  if(raw.length!==file.size) throw Error()
  const bytes = new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++) bytes[i] = raw.charCodeAt(i)
  const type = photoTypes.has(file.mime) && signature(bytes,file.mime) ? file.mime : 'application/octet-stream'
  return new Blob([bytes], {type})
}

type Picker = (options:{suggestedName:string})=>Promise<FileSystemFileHandle>

export async function saveAttachment(message:RoomMessage,file:RoomAttachment,signal:AbortSignal,ready?:Blob) {
  if(isDesktop) {
    // The bound window service obtains both the file and the destination
    // itself. No client-selected filesystem path crosses the bridge.
    await call<boolean>('WindowService','SaveRoomAttachment',message.roomId,message.id,file.id)
    return
  }
  const name = attachmentName(file.name)
  const picker = (window as Window & {showSaveFilePicker?:Picker}).showSaveFilePicker
  if(!picker && isShellDesktop) throw Error('remote-window')
  // File System Access requires a live user gesture, before the first await.
  const destination = await picker?.call(window,{suggestedName:name})
  signal.throwIfAborted()
  const blob = ready ?? await readAttachment(message,file,signal)
  signal.throwIfAborted()
  if(destination) {
    const stream = await destination.createWritable()
    try {
      signal.throwIfAborted()
      await stream.write(blob)
      signal.throwIfAborted()
      await stream.close()
    } catch(e) {
      await stream.abort().catch(()=>{})
      throw e
    }
    return
  }
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob.slice(0,blob.size,'application/octet-stream'))
  link.href = url
  link.download = name
  link.rel = 'noopener'
  document.body.append(link)
  try { link.click() }
  finally {
    link.remove()
    window.setTimeout(()=>URL.revokeObjectURL(url),30000)
  }
}

export function attachmentTicket() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
}

// Android WebView cannot download blob: URLs. After an actual tap the shell
// transfers a dedicated MessagePort to this top-level origin. Only a nonce
// travels in the custom scheme. No native JS interface or local path is exposed.
export async function androidAttachment(ticket:string, message:RoomMessage, file:RoomAttachment, signal:AbortSignal, ready?:Blob) {
  const port = await new Promise<MessagePort>((resolve,reject)=>{
    const timeout = window.setTimeout(abort,5000)
    function stop() {
      clearTimeout(timeout)
      signal.removeEventListener('abort',abort)
      window.removeEventListener('message',receive)
    }
    function abort() { stop(); reject(Error('android')) }
    function receive(event: MessageEvent) {
      if(event.source!==null || event.data!=='agentmux-attachment:'+ticket || event.ports.length!==1) return
      stop()
      resolve(event.ports[0])
    }
    signal.addEventListener('abort',abort,{once:true})
    window.addEventListener('message',receive)
  })
  try {
    signal.throwIfAborted()
    const blob = ready ?? await readAttachment(message,file,signal)
    signal.throwIfAborted()
    // Backpressure prevents Binder's transaction limit and avoids sending
    // the full attachment through the WebView bridge in one allocation.
    await new Promise<void>((resolve,reject)=>{
      let offset = 0
      const timeout = window.setTimeout(abort,60000)
      function stop() {
        clearTimeout(timeout)
        signal.removeEventListener('abort',abort)
        port.onmessage=null
      }
      function abort() { stop(); reject(Error('android')) }
      signal.addEventListener('abort',abort,{once:true})
      port.onmessage = async ({data})=>{
        if(data==='received') { stop(); resolve(); return }
        if(data!=='next' || offset>=blob.size) { abort(); return }
        try {
          const part = new Uint8Array(await blob.slice(offset,offset+48*1024).arrayBuffer())
          signal.throwIfAborted()
          offset+=part.byteLength
          port.postMessage(btoa(String.fromCharCode(...part)))
        } catch { abort() }
      }
      port.postMessage(JSON.stringify({name:attachmentName(file.name),size:blob.size}))
    })
  } catch(e) {
    port.postMessage('cancel')
    throw e
  } finally { port.close() }
}
