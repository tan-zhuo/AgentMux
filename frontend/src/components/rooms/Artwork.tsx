import { useEffect, useRef, useState } from 'react'
import { ImageOff, ImagePlus, LoaderCircle, Pencil, Check, X } from 'lucide-react'
import { errText, on, rooms } from '../../lib/api'
import { isBuiltin } from '../../lib/expressions'
import { confirmAction } from '../../store/useConfirm'
import { useT } from '../../store/useI18n'
import { Sticker } from './Stickers'

function CustomImage({ id }: { id: string }) {
  const t = useT()
  const [data, update] = useState<string>()
  const [reload, retry] = useState(0)
  const el = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let live = true
    update(undefined)
    const observer = new IntersectionObserver(entries => {
      if (!live || !entries.some(e => e.isIntersecting)) return
      observer.disconnect()
      void rooms.stickerImage(id).then(image => { if (live) update(image) })
        .catch(() => { if (live) update('') })
    }, { rootMargin: '120px' })
    observer.observe(el.current!)
    return () => { live = false; observer.disconnect() }
  }, [id, reload])
  return <span className="rw-custom-image" ref={el}>
    {data === undefined ? <LoaderCircle className="animate-spin" size={16}/> :
      data ? <img draggable={false} alt={t('room.sticker')} src={'data:image/png;base64,' + data}/> :
        <span title={t('common.retry')} onClick={e => {
          e.stopPropagation()
          retry(n => n + 1)
        }}><ImageOff size={18}/></span>}
  </span>
}

export function Artwork({ id, size }: { id: string; size: number }) {
  return isBuiltin(id) ? <Sticker id={id} size={size}/> : <CustomImage key={id} id={id}/>
}

async function readImage(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) throw Error()
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx || !image.naturalWidth || !image.naturalHeight) throw Error()
    const ratio = Math.min(1, 288 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio))
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } finally { URL.revokeObjectURL(url) }
}

export function CustomLibrary({ send }: { send: (id: string) => void }) {
  const t = useT()
  const [ids, update] = useState<string[]>([])
  const [loading, wait] = useState(true)
  const [busy, setBusy] = useState(false)
  const [editing, edit] = useState(false)
  const [error, warn] = useState('')
  const [image, preview] = useState('')
  const [reload, refresh] = useState(0)
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let live = true
    let generation = 0
    async function load() {
      const seq = ++generation
      try {
        const items = await rooms.stickerLibrary()
        if (live && seq === generation) update(items)
      } catch (e) { if (live) warn(errText(e)) }
      finally { if (live) wait(false) }
    }
    void load()
    const dispose = on('rooms:stickers', load)
    return () => { live = false; dispose() }
  }, [reload])

  async function choose(f?: File) {
    if (!f || busy) return
    warn('')
    if (ids.length >= 64) return warn(t('room.customFull'))
    setBusy(true)
    try { preview(await readImage(f)) }
    catch { warn(t('room.customInvalid')) }
    finally { setBusy(false) }
  }
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const f = e.clipboardData?.files[0]
      if (f) { e.preventDefault(); void choose(f) }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })
  async function save() {
    if (!image || busy) return
    setBusy(true)
    warn('')
    try {
      await rooms.addSticker(image.split(',')[1])
      preview('')
      refresh(n => n + 1)
    } catch (e) { warn(errText(e)) }
    finally { setBusy(false) }
  }
  async function remove(id: string) {
    if (busy) return
    if (!(await confirmAction({ title: t('room.customRemove'), message: t('room.customRemoveHint'),
      confirmLabel: t('common.delete'), tone: 'warning' }))) return
    setBusy(true)
    try {
      await rooms.removeSticker(id)
      refresh(n => n + 1)
      if (ids.length <= 1) edit(false)
    } catch (e) { warn(errText(e)) }
    finally { setBusy(false) }
  }
  return <div className="rw-custom" onDragOver={e => e.preventDefault()}
    onDrop={e => { e.preventDefault(); void choose(e.dataTransfer.files[0]) }}>
    <input hidden ref={file} type="file" className="rw-import-file" accept="image/png,image/jpeg,image/webp"
      onChange={e => { void choose(e.target.files?.[0]); e.target.value = '' }}/>
    {error && <p role="alert">{error}</p>}
    {image ? <div className="rw-import-preview">
      <img alt={t('room.sticker')} src={image}/>
      <p>{t('room.customSave')}</p>
      <div className="rw-row"><button className="rw-btn" disabled={busy} onClick={() => preview('')}>{t('common.cancel')}</button>
        <button className="rw-btn rw-primary rw-import-save" disabled={busy} onClick={save}>{t('common.save')}</button></div>
    </div> : <>
      <div className="rw-row rw-custom-top"><strong>{t('room.custom')} · {ids.length}/64</strong>
        {!!ids.length && <button className="rw-icon" aria-pressed={editing} aria-label={t(editing ? 'common.close' : 'common.delete')}
          onClick={() => edit(!editing)}>{editing ? <Check/> : <Pencil/>}</button>}</div>
      {loading ? <span>{t('common.loading')}</span> : <div className="rw-sticker-grid">
        {!editing && <button className="rw-import" disabled={busy} onClick={() => file.current?.click()} title={t('room.addSticker')}>
          <ImagePlus size={24}/>{!ids.length && <><strong>{t('room.customHelp')}</strong><small>{t('room.customTypes')}</small></>}</button>}
        {ids.map(id => <button key={id} data-sticker={id} disabled={busy}
          aria-label={t(editing ? 'common.delete' : 'room.quickSticker')}
          onClick={() => editing ? void remove(id) : send(id)}>
          <CustomImage id={id}/>{editing && <span className="rw-delete-sticker"><X size={13}/></span>}
        </button>)}
      </div>}
    </>}
  </div>
}
