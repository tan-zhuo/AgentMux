import { ChevronLeft, FolderGit2, Pin, PinOff, Plus, SquarePen, Waypoints, X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { useT } from '../../store/useI18n'
import { GroupBadge } from './GroupBadge'
import { useMessageLabels } from './messageLabels'
import { useLibraryText } from './libraryText'
import { useBossText } from './bossText'
import { Sheet } from './RoomParts'

export function RoomDetails({ id, name, description, pinned, side, mobile, close, pin, edit, setup, library, create, hire, hireLabel, children }: {
  id:string; name:string; description:string; pinned:boolean; side:boolean; mobile:boolean
  close:()=>void; pin:()=>void; edit:()=>void; setup:()=>void; library:()=>void
  create:()=>void; hire:()=>void; hireLabel:string; children:ReactNode
}) {
  const t = useT()
  const tx = useMessageLabels()
  const lt = useLibraryText()
  const bt = useBossText()
  useEffect(() => {
    if (!side) return
    const key = (e:KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.key !== 'Escape' || document.querySelector('dialog[open], [aria-modal=true]')) return
      e.preventDefault()
      close()
    }
    window.addEventListener('keydown',key)
    return () => window.removeEventListener('keydown',key)
  }, [side, close])
  const title = t('room.edit')
  const content = <aside className="mx-room-details" aria-label={title}>
    <header>
      <h2>{title}</h2>
      <button className="rw-icon mx-detail-close" aria-label={t('common.close')} onClick={close}>
        {mobile ? <ChevronLeft/> : <X/>}
      </button>
    </header>
    <div className="mx-detail-info">
      <GroupBadge id={id} name={name}/>
      <div className="rw-meta"><strong title={name}>{name}</strong>{description && <small title={description}>{description}</small>}</div>
      {id !== 'all' && <button className="rw-icon mx-detail-edit" title={tx('editGroup')} aria-label={tx('editGroup')} onClick={edit}><SquarePen/></button>}
    </div>
    <div className="mx-room-options">
      <button className="mx-detail-pin" aria-pressed={pinned} onClick={pin}>{pinned ? <PinOff/> : <Pin/>}{tx(pinned?'unpin':'pin')}</button>
      <button className="rw-setup" onClick={setup}><FolderGit2/>{bt('setup')}</button>
      <button onClick={library}><Waypoints/>{lt('library')}</button>
      <button onClick={create}><Plus/>{t('room.create')}</button>
    </div>
    {children}
    <footer><button className="rw-btn" onClick={hire}><Plus/>{hireLabel}</button></footer>
  </aside>
  return side ? content : <Sheet title={title} close={close}>{content}</Sheet>
}
