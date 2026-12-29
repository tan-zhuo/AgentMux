import test from 'node:test'
import assert from 'node:assert/strict'
import { ChatSession } from '../src/components/rooms/chatSession.ts'

test('one request per room, separate typed drafts and confirmed replies', () => {
  const first = new ChatSession()
  const other = new ChatSession()
  const draft = {text:'@小禾 里程碑', ids:[], chatId:'pm', destination:'source'}
  first.edit(draft)
  assert(first.start(8, {id:'pm',role:'pm',name:'小禾',duty:'排期'}))
  assert.equal(first.draft().text,'')
  const waiting = first.delivery()
  assert.equal(waiting.draft,draft)
  assert.equal(waiting.person.id,'pm')
  first.edit({text:'下一条',ids:[]})
  assert.equal(first.delivery(), waiting)
  assert(!first.start(8))
  assert.equal(other.delivery(),undefined)
  other.edit({text:'另一个群',ids:[]})
  assert(other.start(4))
  first.finish([{id:7,roomId:'a',text:'ok'}])
  first.clear()
  assert.equal(first.draft().text,'下一条')
  assert.equal(other.delivery().status,'sending')
})

test('a late cancel error cannot replace success or a more recent turn', () => {
  const s = new ChatSession()
  s.edit({ids:[],text:'A'})
  assert(s.start(1))
  const req = s.stopping()
  assert.equal(s.stopping(),undefined)
  s.finish([])
  s.stopFailed(req,'too late')
  assert.equal(s.delivery().status,'received')
  s.clear()
  s.edit({ids:[],text:'B'})
  assert(s.start(2))
  const next = s.stopping()
  s.stopFailed(req,'late')
  assert.equal(s.delivery(),next)
  s.stopFailed(next,'retry cancel')
  assert.equal(s.delivery().status,'sending')
})

test('failure restores only a vacant draft including the original receiver', () => {
  for(const next of [undefined, {ids:['a'],text:''},{ids:[],text:'new'}]) {
    const s = new ChatSession()
    const original={ids:[],text:'@明川 接口',chatId:'backend',destination:'model'}
    s.edit(original)
    assert(s.start(8))
    if(next)s.edit(next)
    s.fail('unreachable')
    assert.equal(s.draft(),next??original)
    assert.equal(s.delivery().restored,!next)
    assert.equal(s.delivery().draft,original)
    s.clear()
    assert.equal(s.draft(),next??original)
  }
})

test('keystrokes do not change the delivery snapshot or keep old subscriptions alive', () => {
  const s = new ChatSession()
  let calls=0, prev, changed=0
  const unsubscribe=s.subscribe(()=>{
    calls++
    if(prev!==s.delivery()){prev=s.delivery();changed++}
  })
  for(let i=0;i<200;i++)s.edit({ids:[],text:String(i)})
  assert.equal(changed,0)
  s.start(1)
  assert.equal(changed,1)
  unsubscribe()
  s.finish([])
  assert.equal(calls,201)
})
