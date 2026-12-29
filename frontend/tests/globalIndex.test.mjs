import test from 'node:test'
import assert from 'node:assert/strict'
import {buildIndex, findIndexed} from '../src/lib/globalIndex.ts'

test('global search maps team identity and related projects without indexing runtime payloads',()=>{
  const index=buildIndex({
    projects:[{id:'p',name:'商城',description:'线上订单'}],
    workspaces:[{id:'w',projectId:'p',serverId:'h',name:'网关研发',remotePath:'/srv/api'}],
    servers:[{id:'h',name:'Node-25',username:'ops',port:22,host:'dev.internal',tags:['edge'],keyPath:'secret-path'}],
    agents:[{id:'a',name:'API Worker',command:'codex --token secret-command',workspaceId:'w',employeeNo:520},
      {id:'b',name:'已离职',command:'claude',workspaceId:'w',archived:true}],
  },[{kind:'command',id:'c',title:'secret-task'},{kind:'shell',title:'维护终端',serverId:'h',id:'t',command:'secret-env'}],
    {profiles:[{agentId:'a',nickname:'晴天',title:'开发',departmentId:'d',duty:'支付接口'}],
      departments:[{id:'d',name:'平台组'}],groups:[{name:'支付群',id:'r',projectId:'p',scopeStamp:'epoch2'}]},
    {groups:[{name:'华东',id:'g'}],membership:{h:'g'}})
  assert.equal(findIndexed(index,'华东 ＮＯＤＥ-２５ edge')[0].id,'h')
  assert.equal(findIndexed(index,'华东')[0].kind,'group')
  assert.equal(findIndexed(index,'支付群')[0].scopeStamp,'epoch2')
  assert.equal(findIndexed(index,'CODEx 平台组 接口')[0].id,'a')
  assert.deepEqual(findIndexed(index,'晴天').map(item=>item.kind),['employee','project'])
  assert.deepEqual(findIndexed(index,'网关研发').map(item=>item.kind),['workspace','employee','project'])
  assert.equal(findIndexed(index,'维护终端')[0].id,'t')
  assert.equal(findIndexed(index,'secret').length,0)
  assert.equal(findIndexed(index,'已离职').length,0)
})
