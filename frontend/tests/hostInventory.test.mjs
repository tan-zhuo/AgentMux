import test from 'node:test'
import assert from 'node:assert/strict'
import { hostIndex, inventoryPage, scopedHosts, summarizeHosts, ungrouped } from '../src/lib/hostInventory.ts'

test('1,507 hosts: paging, group and multi-token search, with credentials excluded', () => {
  const servers = Array.from({length:1507}, (_,i)=>({ id:'id'+i, name:'Host '+i, host:'2001:db8::'+i, username:'operator', port:2222, tags:['test'],keyPath:'sensitive' }))
  const index = hostIndex(servers,{groups:[{id:'p',name:'North-East'}],membership:{id1506:'p',id0:'deleted'}})
  assert.equal(index.counts.get(ungrouped),1506)
  assert.equal(inventoryPage(servers,1000).items.length,7)
  assert.deepEqual(scopedHosts(servers,index,'','east TEST operator@[2001:db8::1506]:2222'),[servers.at(-1)])
  assert.equal(scopedHosts(servers,index,'p','sensitive').length,0)
  assert.equal(scopedHosts(servers,index,ungrouped,'east').length,0)
})

test('fleet averages, high hosts and ranking ignore expired, disconnected and unknown readings',()=>{
  const servers = Array.from({length:12},(_,id)=>({id:String(id),kind:id===0?'desktop':'ssh'}))
  const connected=Object.fromEntries(servers.map(s=>[s.id,{connected:s.id!=='1'}]))
  const readings=new Map(servers.map((s,i)=>[s.id,i===2?{state:'stale'}:i===3?{state:'failed'}:i===4?{state:'pending'}:
    {state:'high',sample:{cpu:100-i,memory:i===11?77:null,disk:null,cores:4,total:256}}]))
  const {usage,status,fresh,failed,stale,cpu} = summarizeHosts(servers,connected,readings)
  assert.equal(fresh,7)
  assert.equal(failed+stale,2)
  assert.equal(status.online.length,10)
  assert.equal(status.high.length,7)
  assert.equal(status.pending.length,1)
  assert.equal(status.fresh.length,7)
  assert.equal(status.stale[0].id,'2')
  assert.equal(status.failed[0].id,'3')
  assert.equal(cpu,28)
  assert.deepEqual(usage.cpu.top.map(r=>r.value),[95,94,93,92,91])
  assert.equal(usage.memory.count,1)
  assert.equal(usage.disk.count,0)
})
