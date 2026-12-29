import type { FleetSample, Reading } from './fleet'
import type { Server, ConnStatus } from './types'

export type Directory = {revision:string; groups:{id:string;name:string}[]; membership:Record<string,string>}
export type HostAction = 'create'|'move'|'rename'|'delete'
export type InventoryFilter = 'all'|'online'|'offline'|'desktop'|'pending'|'fresh'|'stale'|'failed'|'high'|'unread'
export const ungrouped = '#'
export const meters = ['cpu','memory','disk'] as const
export type Meter = typeof meters[number]
export type FleetRank = {server:Server; value:number; sample:FleetSample}
export const pageSize = 30

export function hostIndex(servers: Server[], directory?: Directory) {
  const names = new Map(directory?.groups.map(g=>[g.id,g.name]))
  const counts = new Map<string,number>()
  const groups = new Map<string,string>()
  const terms = new Map<string,string>()
  for (const s of servers) {
    const link = directory?.membership[s.id]
    const group = link && names.has(link) ? link : ungrouped
    groups.set(s.id,group)
    counts.set(group,(counts.get(group)??0)+1)
    const address = s.host.includes(':') && !s.host.startsWith('[') ? '['+s.host+']' : s.host
    terms.set(s.id, [s.name,s.host,s.username,s.kind,s.desktopOs,names.get(group),
      (s.username ? s.username+'@' : '')+address+':'+s.port,...(s.tags??[])].join('\n').toLowerCase())
  }
  return {names,counts,groups,terms}
}

export function scopedHosts(servers:Server[], index:ReturnType<typeof hostIndex>, group:string, query:string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return servers.filter(s => (!group || index.groups.get(s.id)===group) &&
    words.every(word=>index.terms.get(s.id)?.includes(word)))
}

// Only current samples contribute to counters. A host can be above several
// thresholds, but appears only once in the incident and coverage counts.
export function summarizeHosts(servers:Server[], connections:Record<string,ConnStatus>, readings:Map<string,Reading>) {
  const status:Record<InventoryFilter,Server[]> = {all:[],online:[],offline:[],desktop:[],pending:[],fresh:[],stale:[],failed:[],high:[],unread:[]}
  const stats = () => ({sum:0, count:0, top:[] as FleetRank[]})
  const usage = {cpu:stats(),memory:stats(),disk:stats()}
  let fresh = 0, stale = 0, failed = 0, cpu = 0, ram = 0
  for(const server of servers){
    if(server.kind==='desktop'){ status.desktop.push(server); continue }
    if(!connections[server.id]?.connected){ status.offline.push(server); continue }
    status.online.push(server)
    const reading = readings.get(server.id)
    if(!reading || reading.state==='pending'){ status.pending.push(server); continue }
    if(!reading.sample){
      status.unread.push(server)
      if(reading.state==='failed') { status.failed.push(server); failed++ }
      else { status.stale.push(server); stale++ }
      continue
    }
    const sample = reading.sample
    status.fresh.push(server)
    fresh++
    if(reading.state==='high') status.high.push(server)
    if(sample.cores>0 && Number.isFinite(sample.cores)) cpu+=sample.cores
    if(sample.total>0 && Number.isFinite(sample.total)) ram+=sample.total
    for(const key of meters){
      const value = sample[key]
      if(value==null) continue
      const row = usage[key]
      row.sum+=value
      row.count++
      const pos = row.top.findIndex(r=>r.value<value)
      if(pos>=0 || row.top.length<5){
        row.top.splice(pos<0?row.top.length:pos,0,{server,value,sample})
        if(row.top.length>5) row.top.pop()
      }
    }
  }
  status.all = status.online.concat(status.offline,status.desktop)
  return {status,fresh,stale,failed,cpu,ram,usage}
}

export function inventoryPage<T>(rows:T[], requested:number, size=pageSize){
  const pages = Math.max(1,Math.ceil(rows.length/size))
  const page = Math.max(0,Math.min(pages-1,requested))
  const start = page*size
  return {page,pages,start,items:rows.slice(start,start+size)}
}
