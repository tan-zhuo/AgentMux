import type { Tab } from '../store/useAppStore'
import { cliName } from './overview.ts'
import { employeeCode } from './staff.ts'
import type { RoomDirectory } from './rooms'
import type { Snapshot } from './types'
import type { HostCloudSnapshot } from './hostCloud'
import type { Directory } from './hostInventory'
import type { RoomSearchTarget } from '../components/rooms/roomSearch'

export type SearchKind = RoomSearchTarget['kind'] | 'cloud' | 'tool' | 'project' | 'workspace' | 'host' | 'group' | 'account' | 'terminal' | 'memory' | 'skill' | 'page'
export type Hit = Omit<RoomSearchTarget,'kind'> & {
  kind:SearchKind; title:string; detail:string; at?:number; status?:string
}
export type IndexItem = Hit & {terms:string}
export const normalize = (value:string)=>value.normalize('NFKC').toLowerCase().trim()

export function buildIndex(snapshot:Snapshot, tabs:Tab[], directory?:RoomDirectory, hosts?:Directory, cloud?:HostCloudSnapshot) {
  const out:IndexItem[]=[]
  const add=(kind:SearchKind,id:string,title:string,detail:string,...keywords:string[])=>{
    out.push({kind,id,title,detail,terms:normalize([title,detail,...keywords].filter(Boolean).join('\n'))})
  }
  const spaces=new Map(snapshot.workspaces.map(s=>[s.id,s]))
  const servers=new Map(snapshot.servers.map(s=>[s.id,s.name]))
  const projects=new Map(snapshot.projects.map(p=>[p.id,p.name]))
  const profiles=new Map(directory?.profiles.map(p=>[p.agentId,p]))
  const departments=new Map(directory?.departments.map(d=>[d.id,d.name]))
  const groups=new Map(hosts?.groups.map(g=>[g.id,g.name]))
  const related=new Map<string,string[]>()
  function include(id:string,...terms:string[]){
    const row=related.get(id)??[]
    row.push(...terms)
    related.set(id,row)
  }
  for(const r of directory?.groups??[]){
    add('room',r.id,r.name,[projects.get(r.projectId??''),r.topic].filter(Boolean).join(' · '))
    if('scopeStamp' in r && typeof r.scopeStamp==='string') out[out.length-1].scopeStamp=r.scopeStamp
    if(r.projectId) include(r.projectId,r.name)
  }
  for(const a of snapshot.agents){
    const w=spaces.get(a.workspaceId)
    if(!w || a.archived) continue
    const profile=profiles.get(a.id)
    const name=profile?.nickname||a.name
    const code=employeeCode(a.employeeNo)
    const role=[code,profile?.title,departments.get(profile?.departmentId??''),projects.get(w.projectId),cliName(a.command)].filter(Boolean)
    add('employee',a.id,name,role.join(' · '),a.name,profile?.duty??'',w.name)
    include(w.projectId,a.name,name,code)
  }
  for(const w of spaces.values()){
    include(w.projectId,w.name,w.remotePath)
    add('workspace',w.id,w.name||w.remotePath,[projects.get(w.projectId),servers.get(w.serverId),w.remotePath].filter(Boolean).join(' · '))
  }
  for(const p of snapshot.projects) add('project',p.id,p.name,p.description||'',related.get(p.id)?.join('\n')??'')
  for(const [id,name] of groups) add('group',id,name,'')
  for(const h of snapshot.servers) {
    const group=groups.get(hosts?.membership[h.id]??'')
    add('host',h.id,h.name,[group,h.host && h.host+':'+h.port,...(h.tags??[])].filter(Boolean).join(' · '),h.username,h.kind)
  }
  const rooms=new Map(cloud?.groups.map(g=>[g.id,g]))
  for(const link of cloud?.environments??[]){
    const group=rooms.get(link.roomId)
    if(!group) continue
    const detail=[link.provider,group.name,group.projectName,link.repo?.repository,link.member].filter(Boolean).join(' · ')
    const terms=normalize([link.name,detail,link.environmentId,link.repo?.base].join('\n'))
    out.push({kind:'cloud',id:link.id,roomId:link.roomId,title:link.name,detail,terms})
  }
  for(const tab of tabs){
    // Commands and editor paths can contain credentials or other sensitive arguments.
    if(tab.kind==='command') continue
    add('terminal',tab.id,tab.title,servers.get(tab.serverId)??'',tab.kind)
  }
  return out
}

export function findIndexed(items:IndexItem[],query:string){
  const q=normalize(query)
  const parts=q.split(/\s+/)
  const found:{item:IndexItem;rank:number}[]=[]
  for(const item of items){
    if(!parts.every(p=>item.terms.includes(p))) continue
    const name=normalize(item.title)
    found.push({item,rank:name===q?0:name.startsWith(q)?1:name.includes(q)?2:3})
  }
  return found.sort((a,b)=>a.rank-b.rank).map(x=>x.item)
}
