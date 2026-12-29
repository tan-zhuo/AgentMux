import test from 'node:test'
import assert from 'node:assert/strict'
import { conversationItems } from '../src/lib/conversation.ts'

test('cloud handoffs interleave with the chat without duplicating task reports', () => {
  const messages = [{roomId:'r',runId:'job',id:'start',createdAt:12},{roomId:'r',id:'note',createdAt:20}]
  const events = [{kind:'receipt',at:10},{kind:'changes',at:19},{kind:'approve',at:24}]
  const run = {id:'job',roomId:'r',status:'review',delivery:{events},tasks:[{agentId:'dev',status:'done',result:'report'}]}
  const items = conversationItems(messages,new Map([['job',run]]))
  assert.deepEqual(items.map(i=>[i.key,i.at]),[['post/start',12],['delivery/job/0',12],['delivery/job/1',19],['post/note',20],['delivery/job/2',24]])
  assert.equal(items.filter(i=>i.latest).length,1)
  assert.equal(items.at(-1).event.kind,'approve')
  assert.equal(conversationItems(messages,new Map([['job',{...run,roomId:'other'}]])).length,2)
})
