import assert from 'node:assert/strict'
import test from 'node:test'
import { ChatSession } from '../src/components/rooms/chatSession.ts'
import { codeFile, fileText, hasFileTransfer, maxChatBytes, transferFiles, validateFiles } from '../src/lib/chatFiles.ts'

const file = (name = '计划.md', content = 'review') => new File([content], name)

test('validate the entire batch and apply safe filename rules before reading any bytes', () => {
  assert.equal(validateFiles([]),'missing')
  assert.equal(validateFiles([file('empty.txt','')]),'empty')
  assert.equal(validateFiles([file(),file('test.csv')]),undefined)
  assert.equal(validateFiles(Array(7).fill(file())),'count')
  assert.equal(validateFiles([{name:'a',size:maxChatBytes}]),undefined)
  assert.equal(validateFiles([{name:'a',size:maxChatBytes},file()]),'size')
  for (const name of ['a／b.png','../paid','CON.md','a.exe\u202etxt','a\n',' COM0','Lpt²','abc.','a'.repeat(241),'星'.repeat(81)]) {
    assert.equal(validateFiles([file(),file(name)]),'filename',name)
  }
})

test('keep text paste native and handle both file list and clipboard item representations', () => {
  const image = new File(['blob'], '', {type:'image/png'})
  const item = {kind:'file',getAsFile:() => image}
  const text = {kind:'string'}
  assert.equal(hasFileTransfer({items:[text],types:['text/plain']}),false)
  assert.equal(hasFileTransfer({types:['Files']}),true)
  assert.equal(hasFileTransfer({items:[item]}),true)
  assert.equal(transferFiles({files:[image], items:[text,item]}).length,1)
  assert.equal(transferFiles({items:[item]})[0].name,'clipboard-1.png')
  assert.deepEqual(transferFiles({items:[item,{kind:'file',getAsFile:()=>null}]}),[])
  assert.deepEqual(transferFiles({files:[image],items:[{...item,webkitGetAsEntry:()=>({isDirectory:true})}]}),[])
})

test('only make explicit conversions of short, readable text with normalized line endings',async () => {
  assert.equal(codeFile(file('demo.py')),true)
  assert.equal(codeFile(file('demo.zip')),false)
  assert.equal(codeFile(file('demo.py',' '.repeat(16001))),false)
  assert.equal(await fileText(file('main.go','x\r\n  y\r\n')),'x\n  y\n')
  await assert.rejects(fileText(file('main.ts','a\0b')))
  await assert.rejects(fileText(file('main.ts',new Uint8Array([255]))))
})

test('a file draft stays local to one conversation and cannot become an assistant request', () => {
  const first = new ChatSession(), second = new ChatSession()
  const item = {ids:[],text:'caption',files:[file()]}
  first.edit(item)
  assert.equal(first.start(3),false)
  assert.equal(second.draft().files,undefined)
  first.edit({ids:[],text:'hi'})
  assert.equal(first.start(3),true)
  first.edit({...item,text:''})
  first.fail('offline')
  assert.equal(first.delivery().restored,false)
  assert.equal(first.draft().files[0],item.files[0])
})

test('switching rooms or opening a setup dialog cannot replace or submit an active upload twice', () => {
  const session = new ChatSession()
  const draft = {ids:[],text:'draft',files:[file()]}
  session.edit(draft)
  const finish = session.beginUpload(draft)
  assert.ok(session.draft().uploading)
  assert.equal(session.beginUpload(draft), undefined)
  assert.equal(session.beginUpload(session.draft()), undefined)
  session.edit({text:'other',ids:[]})
  assert.equal(session.draft().text,'draft')
  finish('disconnected')
  assert.equal(session.draft().uploadError,'disconnected')
  assert.equal(session.draft().files[0],draft.files[0])
  const complete = session.beginUpload(session.draft())
  finish()
  assert.ok(session.draft().uploading)
  complete()
  assert.deepEqual(session.draft(), {text:'',ids:[]})
})
