import { useEffect, useLayoutEffect, useRef } from 'react'
import { create } from 'zustand'
import { hostTools, agentTools } from './useTools'
import { teams } from '../lib/api'
import { focusAccountAccess } from '../lib/accountSearch'
import type { Hit } from '../lib/globalIndex'
import { useAppStore } from '../store/useAppStore'
import type { TeamRun } from '../lib/team'
import { openAccountAccess, openHosts, openProject, openRooms, openSettings, openTeam, openTools } from './desktop/navigation'
import type { Channels, RoomSearchTarget } from './rooms/useChannels'
import { useSearchText } from './searchText'

export const useLocationRequest = create<{pending?:Hit}>(()=>({}))
export const located = ()=>useLocationRequest.setState({pending:undefined})

export function locate(hit:Hit){
  window.dispatchEvent(new CustomEvent('agentmux:locate',{detail:hit}))
}

type Phone = {
  navigate:(page:'rooms'|'resources'|'accounts'|'home'|'team')=>void
  project:(id:string)=>void
  advanced:()=>void
  settings:()=>void
}
export function useSearchNavigation(channels:Channels,phone?:Phone){
  const tx = useSearchText()
  const last = useRef<AbortController|null>(null)
  useEffect(()=>()=>last.current?.abort(),[])
  useLayoutEffect(()=>{
    function route(event:Event){
      const hit:Hit=(event as CustomEvent).detail
      const store=useAppStore.getState()
      const {kind,id}=hit
      const missing=()=>store.toast('warn',tx('changed'))
      const request=()=>useLocationRequest.setState({pending:hit})
      last.current?.abort()
      located()
      if(kind==='terminal'){
        if(!store.tabs.some(tab=>tab.id===id)) return missing()
        store.setActiveTab(id)
        store.setOverview(false)
        return
      }
      if(kind==='project'||kind==='workspace'){
        const project=kind==='project'?id:store.snapshot.workspaces.find(s=>s.id===id)?.projectId
        if(!project || !store.snapshot.projects.some(p=>p.id===project))return missing()
        if(kind==='workspace')request()
        if(phone){ phone.navigate('home'); phone.project(project) }
        else openProject(project)
        return
      }
      if(kind==='group'||kind==='host'||kind==='cloud'||kind==='page'&&(id==='cloud'||id==='wall'||id==='list')){
        if(kind==='host' && !store.snapshot.servers.some(h=>h.id===id)) return missing()
        if(phone || kind!=='host') request()
        if(phone) phone.navigate('resources')
        else openHosts(kind==='host'?id:undefined)
        return
      }
      if(kind==='account'||kind==='page' && id==='accounts'){
        focusAccountAccess(kind==='account'?hit.title:'',kind==='account'?id:undefined)
        if(phone)phone.navigate('accounts')
        else openAccountAccess()
        return
      }
      if(kind==='memory'||kind==='skill'||kind==='tool'){
        const panel=kind==='tool'?[...hostTools,...agentTools].find(tool=>tool===id):kind==='memory'?'memory':'skills'
        if(!panel)return missing()
        if(kind!=='tool')request()
        if(phone)store.setRightPanel(panel)
        else openTools(panel)
        return
      }
      function team(run?:TeamRun){
        if(run) channels.link(run)
        if(phone){phone.navigate('team');if(run) phone.advanced()}
        else openTeam('','',run?'advanced':'library')
      }
      if(kind==='page'){
        if(id==='team') team()
        else if(id==='project') {if(phone){phone.navigate('home');phone.project('')}else openProject('')}
        else if(id==='settings') {if(phone)phone.settings();else openSettings()}
        return
      }
      if(kind==='task'&&!hit.roomId){
        const owner=new AbortController()
        last.current=owner
        void teams.get(id,owner.signal).then(run=>{
          if(owner.signal.aborted)return
          if(run.id!==id || run.roomId) missing()
          else team(run)
        }).catch(()=>{if(!owner.signal.aborted)missing()})
        return
      }
      if(phone)phone.navigate('rooms')
      else openRooms()
      void channels.openSearch(hit as RoomSearchTarget)
    }
    window.addEventListener('agentmux:locate',route)
    return ()=>window.removeEventListener('agentmux:locate',route)
  })
}
