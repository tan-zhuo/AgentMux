import { useLocationRequest, located } from './useSearchNavigation'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { callWithSignal, on } from '../lib/api'
import { fleetRows } from '../lib/fleet'
import { hostIndex, inventoryPage, scopedHosts, summarizeHosts, ungrouped, type Directory, type InventoryFilter } from '../lib/hostInventory'
import { loadHostCloud } from '../lib/hostCloud'
import { useAppStore } from '../store/useAppStore'
import { useFleet } from './useFleet'

type View = 'list'|'wall'|'cloud'
type Scope = {group:string; query:string; filter:InventoryFilter; page:number}
const initial: Scope = {group:'',query:'',filter:'all',page:0}

function useDirectory(active:boolean) {
  const [directory,save] = useState<Directory>()
  const [failure,failed] = useState(false)
  const [revision,change] = useState(0)
  const refresh = useCallback(()=>change(n=>n+1),[])
  const owner = useRef<AbortController | null>(null)
  useEffect(()=>{
    if (!active) return
    const request = new AbortController()
    owner.current = request
    callWithSignal<Directory>(request.signal,'ServerService','HostGroups').then(result=>{
      if (request.signal.aborted) return
      save(result)
      failed(false)
    }).catch(()=>{ if (!request.signal.aborted) failed(true) })
    return ()=>request.abort()
  },[revision,active])
  useEffect(()=>{
    if (!active) return
    const stop = on('host-groups:changed',refresh)
    window.addEventListener('focus',refresh)
    window.addEventListener('agentmux:stream-resumed',refresh)
    return ()=>{
      stop()
      window.removeEventListener('focus',refresh)
      window.removeEventListener('agentmux:stream-resumed',refresh)
    }
  },[active,refresh])
  function update(next:Directory){
    owner.current?.abort()
    save(next)
    failed(false)
    refresh()
  }
  return {directory, failure, refresh, update}
}

export function useHostInventory(active:boolean, phone=false) {
  const servers = useAppStore(s=>s.snapshot.servers)
  const connections = useAppStore(s=>s.connections)
  const [view,show] = useState<View>('list')
  const [screen,expand] = useState(false)
  const [scope,setScope] = useState(initial)
  const [batch,selectBatch] = useState<{ids:Set<string>; revision:string}>()
  const [cloudCount,count] = useState<number>()
  const [picked,pick] = useState('')
  const visible = active && view!=='cloud'
  const {directory,failure,refresh,update} = useDirectory(visible)
  const fleet = useFleet(visible && !['desktop','offline'].includes(scope.filter))
  const {items,sort,prioritize} = fleet
  useEffect(()=>{
    if (!visible) return
    const controller = new AbortController()
    loadHostCloud(controller.signal).then(data=>{
      if(!controller.signal.aborted) count(data.count)
    }).catch(()=>{ if(!controller.signal.aborted) count(undefined) })
    return ()=>controller.abort()
  },[visible])

  const index = useMemo(()=>hostIndex(servers,directory),[servers,directory])
  const {group,filter,query} = scope
  const matches = useMemo(()=>scopedHosts(servers,index,group,query),[servers,index,group,query])
  const summary = useMemo(()=>summarizeHosts(matches,connections,items),[matches,connections,items])
  const filtered = summary.status[filter]
  const rows = useMemo(()=>fleetRows(filtered,items,'all',sort),[filtered,items,sort])
  const paging = inventoryPage(rows,scope.page,phone?20:30)
  const selected = paging.items.find(s=>s.id===picked)
  // Never retarget an explicit selection to an unrelated host when a live
  // filter or metric sort changes the page under the user's pointer.
  const detail = view==='list' && !batch ? selected : undefined
  const hasGroup = !!group && group!==ungrouped
  const expired = !!batch && (batch.revision!==directory?.revision || failure)
  useLayoutEffect(()=>{
    if(visible) prioritize(view==='list'?paging.items.map(s=>s.id):[],detail?.id)
  })
  const reset = useCallback(()=>{
    setScope(initial)
    show('list')
    pick('')
    selectBatch(undefined)
    expand(false)
  },[])
  const target = useLocationRequest(s=>s.pending)
  useLayoutEffect(()=>{
    if(!active || !target) return
    const {kind,id}=target
    if(kind==='cloud') {
      reset()
      show('cloud')
      return // The live inventory resolves the saved room and environment pair.
    }
    if(kind==='group') {
      reset()
      setScope({...initial,group:id})
    } else if(kind==='page' && (id==='wall'||id==='cloud'||id==='list')) {
      reset()
      show(id)
    } else return
    located()
  },[active,target,reset])
  const {setSort} = fleet
  const reveal = useCallback((id:string)=>{
    reset()
    setSort('default')
    pick(id)
  },[reset,setSort])
  const size = phone ? 20 : 30
  const at = picked ? rows.findIndex(s=>s.id===picked) : -1
  useLayoutEffect(()=>{
    if(at>=0 && Math.floor(at/size)!==scope.page) setScope(s=>({...s,page:Math.floor(at/size)}))
    if(at<0 && picked && active) pick('')
  },[active,at,picked,scope.page,size])
  useEffect(()=>{
    if(hasGroup && directory && !index.names.has(group)) {
      setScope(s=>({...s,group:'',page:0}))
      selectBatch(undefined)
    }
  },[hasGroup,group,index,directory])

  function navigate(to:View) {
    selectBatch(undefined)
    pick('')
    show(to)
    if (to!=='wall') expand(false)
    else setScope(s=>({...s,filter:'all',page:0}))
  }
  function change(next:Partial<Scope>){
    setScope({...scope,page:0,...next})
    pick('')
    if(next.page===undefined) selectBatch(undefined)
  }
  function drill(filter:InventoryFilter, nextGroup=group){
    navigate('list')
    change({filter,group:nextGroup})
  }
  function inspect(id:string){
    drill('all')
    pick(id)
    useAppStore.getState().select({kind:'server',id})
  }
  function mark(ids:string[],check:boolean){
    if(!directory || expired) return
    const next = new Set(batch?.ids)
    for(const id of ids) { if(check) next.add(id); else next.delete(id) }
    selectBatch({ids:next,revision:directory.revision})
    pick('')
  }
  function saved(next:Directory,nextGroup:string){
    update(next)
    change({group:nextGroup,query:'',filter:'all'})
  }
  return {view,navigate,screen,expand,scope,change,drill,index,matches,summary,rows,paging,cloudCount,connections,
    active,phone,servers,fleet,group,filter,query,directory,failure,refresh,saved,hasGroup,
    picked,pick,detail,inspect,reveal,reset,batch,mark,expired,cancel:()=>selectBatch(undefined)}
}

export type Inventory = ReturnType<typeof useHostInventory>
