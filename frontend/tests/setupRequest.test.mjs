import test from 'node:test'
import assert from 'node:assert/strict'
import { setupRequest } from '../src/lib/setupRequest.ts'

test('a direct goal starts a setup draft only for deliberate project language',()=>{
  for (const text of ['我要做一个商城','我想开发一套门店系统','我要做一個商城','请帮我创建取件系统','/立项 内部工单','/project Site','I want to build a shop']){
    assert(setupRequest(text),text)
  }
  for (const text of ['请创建一个员工','请做一份报告','我要做个商城，暂缓开通','我要做一个','我想做什么','我想做一个商城，先讨论一下','不要创建项目','我要做一个商城？','我想做个商城，先不建库','@小王 帮我创建商城','> 我要做一个商城','/立项  ','我要做一个商城\n打个比方','I want to build a shop without a database','I want to build an example']){
    assert(!setupRequest(text),text)
  }
})
