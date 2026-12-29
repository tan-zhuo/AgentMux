import { Download, FileArchive, FileSpreadsheet, FileText, Image as ImageIcon, ImageOff, LoaderCircle, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getShellOrigin } from '../../lib/api'
import type { RoomAttachment, RoomMessage } from '../../lib/rooms'
import { useI18n, useT } from '../../store/useI18n'
import { androidAttachment, attachmentName, attachmentTicket, photoTypes, readAttachment, saveAttachment } from './chatFile'
import './chatAttachments.css'

const text = {
  files:['附件','附件','添付ファイル','Attachments'],
  preview:['预览图片','預覽圖片','画像をプレビュー','Preview image'],
  zoom:['放大','放大','拡大','Zoom in'],
  fit:['适应窗口','符合視窗','画面に合わせる','Fit to window'],
  failed:['无法下载附件，请检查连接后重试。','無法下載附件，請檢查連線後重試。','接続を確認して再試行してください。','Could not download. Check your connection and try again.'],
  retry:['预览失败，点击重试','預覽失敗，點選重試','再試行する','Preview failed. Retry'],
  browser:['请在浏览器中打开此服务下载附件。','請在瀏覽器中開啟此服務下載附件。','ブラウザーでこのサービスを開いてダウンロードしてください。','Open this service in a browser to download the file.'],
  android:['无法打开系统保存窗口，请更新应用后重试。','無法開啟系統儲存視窗，請更新應用程式後重試。','保存画面を開けません。アプリを更新して再試行してください。','Cannot open the system picker. Update the app and retry.'],
  exists:['文件已存在，请换个名称。','檔案已存在，請更換名稱。','ファイル名を変更してください。','File already exists. Choose another name.'],
}
function useLabels() {
  const lang = useI18n(s=>s.lang)
  return (key:keyof typeof text)=>text[key][{zh:0,'zh-Hant':1,ja:2,en:3}[lang]]
}

function size(n:number) {
  return n<1024 ? n+' B' : n<1048576 ? (n/1024).toFixed(1)+' KiB' : (n/1048576).toFixed(1)+' MiB'
}

// Keep a small warm margin around the viewport. A long transcript should not
// retain decoded images, and a superseded request must never replace a new URL.
function usePreview(message:RoomMessage,file:RoomAttachment,enabled:boolean,pinned:boolean) {
  const root = useRef<HTMLDivElement>(null)
  const [image,set] = useState<{url:string;blob:Blob}>()
  const [visible,show] = useState(false)
  const [failed,fail] = useState(false)
  const [attempt,again] = useState(0)
  useEffect(()=>{
    if(!enabled || !root.current) return
    if(!('IntersectionObserver' in window)) {show(true);return}
    const observer = new IntersectionObserver(entries=>{
      show(entries.some(e=>e.isIntersecting))
    },{rootMargin:'160px'})
    observer.observe(root.current)
    return ()=>observer.disconnect()
  },[enabled])
  const load = enabled && (visible || pinned) && !failed
  const {roomId,id} = message
  const {id:fileId,mime,name,size} = file
  useEffect(()=>{
    if(!load) {set(undefined);return}
    const owner = new AbortController()
    let url = ''
    void readAttachment({roomId,id},{id:fileId,name,mime,size},owner.signal).then(blob=>{
      if(owner.signal.aborted) return
      if(blob.type!==mime) {fail(true);return}
      url=URL.createObjectURL(blob)
      set({url,blob})
    }).catch(()=>{ if(!owner.signal.aborted) fail(true) })
    return ()=>{
      owner.abort()
      if(url) URL.revokeObjectURL(url)
    }
  },[roomId,id,fileId,mime,name,size,load,attempt])
  return {root,image,failed,fail,retry:()=>{fail(false);again(n=>n+1)}}
}

type Props = { message:RoomMessage; file:RoomAttachment }
function Attachment({message,file}:Props) {
  const t=useT(), tx=useLabels()
  const photo = photoTypes.has(file.mime)
  const name = attachmentName(file.name)
  const [open,view] = useState(false)
  const [zoom,scale] = useState(false)
  const [saving,wait] = useState(false)
  const [error,warn] = useState<keyof typeof text>()
  const modal = useRef<HTMLDialogElement>(null)
  const request = useRef<AbortController|null>(null)
  const {root,image,failed,fail,retry} = usePreview(message,file,photo,open)
  const [ticket,renew]=useState(attachmentTicket)
  const android = !!getShellOrigin()
  useEffect(()=>()=>request.current?.abort(),[])
  useLayoutEffect(()=>{
    const dialog = modal.current
    if(!open || !dialog || !image) return
    function back(event:Event) {event.preventDefault();event.stopImmediatePropagation();view(false)}
    dialog.showModal()
    window.addEventListener('agentmux:back',back,true)
    return ()=>{
      window.removeEventListener('agentmux:back',back,true)
      dialog.close()
    }
  },[open,image])
  async function download() {
    if(request.current) return
    const owner = new AbortController()
    request.current = owner
    wait(true)
    warn(undefined)
    try {
      if(android) await androidAttachment(ticket,message,file,owner.signal,image?.blob)
      else await saveAttachment(message,file,owner.signal,image?.blob)
    } catch(e) {
      if(owner.signal.aborted || e instanceof DOMException && e.name==='AbortError') return
      const error = String(e)
      warn(error.includes('remote-window')?'browser':error.includes('android')?'android':error.includes('attachment_exists')?'exists':'failed')
    } finally {
      request.current=null
      if(!owner.signal.aborted) {
        if(android) renew(attachmentTicket())
        wait(false)
      }
    }
  }
  const label = t('files.menu.download')+' · '+name
  const ButtonIcon = saving ? LoaderCircle : Download
  const badge = <ButtonIcon size={17} className={saving?'animate-spin':''} aria-hidden="true"/>
  function action() {
    return android ? <a className="rw-attachment-download" aria-label={label} title={label} aria-disabled={saving}
      href={'agentmux-attachment://save/'+ticket} onClick={event=>{
        if(request.current) {event.preventDefault();return}
        void download()
      }}>{badge}</a> :
      <button type="button" className="rw-attachment-download" disabled={saving} aria-label={label}
        title={label} onClick={()=>void download()}>{badge}</button>
  }
  const Icon = photo ? ImageIcon : /\.(7z|rar|tar|gz|zip)$/i.test(name) ? FileArchive :
    /\.(csv|xlsx?|ods)$/i.test(name) ? FileSpreadsheet : FileText
  const extension = /\.[a-z0-9]{1,10}$/i.exec(name)?.[0] ?? ''
  const problem = error && <span className="rw-attachment-error" role="alert">{tx(error)}</span>
  return <div className="rw-attachment" data-file={file.id} ref={root} data-photo={photo}>
    {photo && <button className="rw-attachment-image" type="button" disabled={!failed&&!image}
      aria-label={(failed?tx('retry'):tx('preview'))+' · '+name}
      onClick={()=>{if(failed) retry();else {scale(false);view(true)}}}>
      {failed ? <span><ImageOff size={20}/>{tx('retry')}</span> :
        image ? <img src={image.url} alt={name} decoding="async" draggable={false} onError={()=>fail(true)}/> :
          <LoaderCircle className="animate-spin" size={20}/>}
    </button>}
    <div className="rw-attachment-meta">
      {!photo && <span className="rw-attachment-icon"><Icon size={21}/></span>}
      <div className="rw-attachment-caption">
        <span className="rw-attachment-name" title={name} dir="ltr">
          <bdi>{extension?name.slice(0,-extension.length):name}</bdi><span>{extension}</span>
        </span>
        <small>{size(file.size)}</small>
      </div>
      {action()}
    </div>
    {!open && problem}
    {open && image && createPortal(
      <dialog ref={modal} className="rw-photo-viewer" aria-label={tx('preview')+' · '+name}
        onCancel={e=>{e.preventDefault();view(false)}} onKeyDown={e=>e.stopPropagation()}>
        <header>
          <strong dir="auto" title={name}>{name}</strong>
          <button type="button" aria-label={tx(zoom?'fit':'zoom')} onClick={()=>scale(!zoom)}>
            {zoom?<ZoomOut size={19}/>:<ZoomIn size={19}/>}
          </button>
          {action()}
          <button type="button" aria-label={t('common.close')} onClick={()=>view(false)}><X size={20}/></button>
        </header>
        <div className="rw-photo-canvas" data-zoom={zoom} onClick={e=>{if(e.target===e.currentTarget)view(false)}}>
          <img src={image.url} alt={name} draggable={false} onClick={()=>scale(!zoom)}/>
        </div>
        {problem}
      </dialog>,document.body)}
  </div>
}

export function ChatAttachments({message}:{message:RoomMessage}) {
  const tx=useLabels()
  if(!message.attachments?.length) return null
  return <div className="rw-attachments" role="group" aria-label={tx('files')}>
    {message.attachments.map(file=><Attachment key={JSON.stringify([message.roomId,message.id,file.id])} message={message} file={file}/>)}
  </div>
}
