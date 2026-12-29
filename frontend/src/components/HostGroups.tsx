import { FolderPlus, Folders, Pencil, Trash2, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { call, errText } from '../lib/api'
import { ungrouped, type Directory, type HostAction } from '../lib/hostInventory'
import { useT } from '../store/useI18n'
import { useHostText } from './hostText'
import type { Inventory } from './useHostInventory'

type Edit = { action: HostAction; group:string; ids:string[]; data:Directory }

function Editor({edit,model,close}:{edit:Edit;model:Inventory;close:()=>void}){
  const tx = useHostText(), t = useT()
  const {action,group,data,ids} = edit
  const [busy,wait] = useState(false)
  const [error,warn] = useState('')
  const [target,choose] = useState('')
  const [name,setName] = useState(action==='rename'?data.groups.find(g=>g.id===group)?.name??'':'')
  const changed = model.failure || model.directory?.revision !== data.revision
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{ dialog.current?.showModal() },[])
  const deleting = action==='delete'
  const moving = action==='move'
  async function submit(){
    if(busy || changed || (moving && !target)) return
    if(!moving && !deleting && (!name.trim() || [...name.trim()].length>64)){warn(tx('invalid')); return}
    wait(true)
    warn('')
    try{
      const groupId = moving ? (target===ungrouped?'':target) : action==='create'?'':group
      const result = await call<Directory>('ServerService','UpdateHostGroups',{
        action,groupId,revision:data.revision,serverIds:ids,name:name.trim(),
      })
      const next = action==='create' ? result.groups.find(g=>!data.groups.some(old=>old.id===g.id))?.id :
        deleting ? '' : moving ? target : group
      model.saved(result,next??'')
      close()
    }catch(e){
      const message=errText(e)
      warn(message.includes('duplicate_name') ? tx('conflict') : message.includes('invalid_name') ? tx('invalid')
        : /host_group(s_changed|_not_found|_invalid_selection)/.test(message)?tx('changed'):t('toast.failed'))
      model.refresh()
      wait(false)
    }
  }
  return <dialog ref={dialog} className="fi-dialog" aria-label={tx(action)}
    onCancel={e=>{if(busy)e.preventDefault()}} onClose={close}>
    <form onSubmit={e=>{e.preventDefault();void submit()}}>
      <header><h2>{tx(action)}</h2><button type="button" aria-label={t('common.close')} disabled={busy} onClick={close}><X size={18}/></button></header>
      {deleting ? <div className="fi-remove"><strong>{data.groups.find(g=>g.id===group)?.name}</strong>
        <span>{t('overview.hosts')} · {model.index.counts.get(group)??0}</span></div> :
        moving ? <label>{tx('target')}<select className="am-input" autoFocus value={target} onChange={e=>choose(e.target.value)}>
          <option value="" disabled>{tx('target')}</option>
          <option value={ungrouped}>{tx('none')}</option>
          {data.groups.map(g=><option value={g.id} key={g.id}>{g.name}</option>)}
        </select></label> : <label>{tx('groupName')}<input className="am-input" required autoFocus value={name}
          onChange={e=>{setName(e.target.value);warn('')}} placeholder={tx('hint')}/></label>}
      {!!ids.length && <strong>{tx('selected')} {ids.length}</strong>}
      <p>{tx(deleting?'deleteNote':'moveNote')}</p>
      {!busy && (changed || error) && <p role="alert">{changed?tx('changed'):error}</p>}
      <footer><button type="button" className="am-button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
        <button className="am-button" type="submit" data-variant={deleting?'danger':'primary'}
          disabled={busy||changed||(moving?!target:!deleting&&!name.trim())}>{busy?t('common.loading'):tx(action)}</button></footer>
    </form>
  </dialog>
}

export function HostGroups({model:m}:{model:Inventory}){
  const tx = useHostText(), t = useT()
  const {group,index,directory,change,batch,mark} = m
  const [edit,open] = useState<Edit>()
  const enabled = !!directory && !m.failure
  const page = m.paging.items.map(s=>s.id)
  const checked = !!page.length && page.every(id=>batch?.ids.has(id))
  const start = (action:HostAction)=>{
    if(directory) open({action,group,ids:[...(batch?.ids??[])],data:directory})
  }
  return <>
    <div className="fi-folders">
      <label title={tx('group')}><Folders size={16}/><select aria-label={tx('group')} className="fi-group" disabled={!enabled || !!batch}
        value={group} onChange={e=>change({group:e.target.value})}>
        <option value="">{tx('groups')} · {m.servers.length}</option>
        <option value={ungrouped}>{tx('none')} · {index.counts.get(ungrouped)??0}</option>
        {directory?.groups.map(g=><option key={g.id} value={g.id}>{g.name} · {index.counts.get(g.id)??0}</option>)}
      </select></label>
      {!batch && <>
        <button type="button" disabled={!enabled} className="fi-create" aria-label={tx('create')} title={tx('create')} onClick={()=>start('create')}>
          <FolderPlus size={17}/><span>{tx('create')}</span></button>
        {m.hasGroup && <>
          <button type="button" disabled={!enabled} className="fi-rename" aria-label={tx('rename')} title={tx('rename')} onClick={()=>start('rename')}><Pencil size={15}/></button>
          <button type="button" disabled={!enabled} className="fi-delete" aria-label={tx('delete')} title={tx('delete')} onClick={()=>start('delete')}><Trash2 size={16}/></button>
        </>}
      </>}
      {m.view==='list' && <button className="fi-batch" disabled={!batch && (!enabled||!m.rows.length)}
        aria-pressed={!!batch} onClick={()=>batch?m.cancel():mark([],true)}>{batch?t('common.cancel'):tx('batch')}</button>}
    </div>
    {batch && <div className="fi-selection">
      <label><input type="checkbox" disabled={m.expired || !page.length} checked={checked} onChange={e=>mark(page,e.target.checked)}/>{tx('selectPage')}</label>
      <button disabled={m.expired} className="fi-select-all" onClick={()=>mark(m.rows.map(s=>s.id),true)}>{tx('selectAll')} · {m.rows.length}</button>
      <strong>{tx('selected')} {batch.ids.size}</strong>
      <button className="fi-uncheck" aria-label={tx('uncheck')} title={tx('uncheck')} onClick={()=>mark([...batch.ids],false)}><X size={15}/></button>
      <button className="fi-create" disabled={m.expired} onClick={()=>start('create')}>{tx('create')}</button>
      <button className="am-button fi-move" data-variant="primary" disabled={m.expired||!batch.ids.size} onClick={()=>start('move')}>{tx('move')}</button>
    </div>}
    {(m.failure || m.expired) && <p role="alert" className="fi-error">{tx(m.failure?'unavailable':'changed')}
      <button onClick={()=>{m.cancel();m.refresh()}}>{t('common.retry')}</button></p>}
    {edit && m.active && <Editor model={m} edit={edit} close={()=>open(undefined)}/>}
  </>
}
