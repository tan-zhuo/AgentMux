import test from 'node:test'
import assert from 'node:assert/strict'
import { codeAt, codeSpans, wrapCodeBlock } from '../src/lib/chatCode.ts'
import { parseMentions } from '../src/lib/rooms.ts'

const people = [
  {id:'leader',name:'Ada',leads:true,agent:{employeeNo:1}},
  {id:'dev',name:'林雨',agent:{employeeNo:7}},
]

test('only prose mentions address people, even with full-width @, aliases and employee numbers', () => {
  const inline = '`send @Ada ＠组长 @#7 @unknown`'
  const block = '```ts\n  @Ada\n  const m = "@林雨"\n\t＠组长 @#1 @unknown @\n```'
  const snippet = inline+'\n'+block
  assert.deepEqual(parseMentions(snippet, people), {ids:[],unresolved:[],body:snippet})
  assert.deepEqual(parseMentions('@林雨 '+snippet+'\n@#7 @missing', people),
    {ids:['dev'],unresolved:['missing'],body:snippet})
  assert.deepEqual(parseMentions('＠组长 '+block+'\n@林雨', people),
    {ids:['leader','dev'],unresolved:[],body:block})
  assert.deepEqual(parseMentions('`@Ada` @林雨 `@#7`', people),
    {ids:['dev'],unresolved:[],body:'`@Ada`  `@#7`'})
})

test('code spans use textarea offsets, preserve CRLF, indentation and blank lines', () => {
  const code = '  if (x) {\r\n\treturn `@Ada`  \r\n}\r\n'
  const md = '🧪 `a * b`\r\n```c++\r\n'+code+'\r\n```\r\n@林雨'
  const [inline,block] = codeSpans(md)
  assert.equal(inline.code,'a * b')
  assert.equal(md.slice(inline.start,inline.end),'`a * b`')
  assert.equal(block.code,code)
  assert.equal(block.language,'c++')
  assert.equal(block.closed,true)
  for (const span of [inline,block]) {
    assert.equal(codeAt(md,span.start),undefined)
    assert.equal(codeAt(md,span.start+1),span.kind)
    assert.equal(codeAt(md,span.end-1),span.kind)
    assert.equal(codeAt(md,span.end),undefined)
  }
  assert.equal(codeAt(md,md.indexOf('@Ada')),'block')
  assert.equal(codeAt(md,md.indexOf('@林雨')),undefined)
  assert.deepEqual(parseMentions(md,people).ids,['dev'])
})

test('in-progress inline code protects one line, an unfinished block protects all remaining lines', () => {
  for (const [input,kind] of [['use `ping @Ada','inline'],['```','block'],['```py\n  @Ada\n  @林雨','block']]) {
    assert.equal(codeAt(input,input.length),kind)
    assert.deepEqual(parseMentions(input,people),{ids:[],unresolved:[],body:input})
  }
  assert.deepEqual(parseMentions('`x @Ada\n@林雨 done',people),
    {ids:['dev'],unresolved:[],body:'`x @Ada\n done'})
  assert.equal(codeAt('``',1),'inline')
  assert.equal(codeAt('```js\nconst x = 1\n```',21),undefined)
})

test('multiple blocks and longer delimiters leave nested examples and HTML inert', () => {
  const code = '```js\n  @Ada\n```\n<img src=x onerror=alert(1)>\n**bold**'
  const text = '``literal ` @Ada``\n````md\n'+code+'\n````\n```<script>\n@林雨\n```'
  const tokens = codeSpans(text)
  assert.deepEqual(tokens.map(t=>[t.kind,t.language,t.code]),[
    ['inline','','literal ` @Ada'],['block','md',code],['block','','@林雨'],
  ])
  assert.deepEqual(parseMentions(text,people),{ids:[],unresolved:[],body:text})
  assert.equal(codeSpans('```\n```')[0].code,'')
})

test('toolbar inserts a standalone block and keeps the caret or selection inside', () => {
  assert.deepEqual(wrapCodeBlock('',0,0),{text:'```\n\n```',start:4,end:4})
  const slot = wrapCodeBlock('甲乙',1,1,'ts')
  assert.deepEqual(slot,{text:'甲\n```ts\n\n```\n乙',start:8,end:8})
  assert.equal(codeAt(slot.text,slot.start),'block')
  const snippet = '  @Ada\n```\n\treturn 1\n'
  const before = '🧪\n', after = '\n完毕'
  const insert = wrapCodeBlock(before+snippet+after,before.length,before.length+snippet.length,'C#')
  assert.equal(insert.text,before+'````C#\n'+snippet+'\n````'+after)
  assert.equal(insert.text.slice(insert.start,insert.end),snippet)
  assert.equal(codeSpans(insert.text)[0].code,snippet)
  assert.deepEqual(parseMentions(insert.text,people).ids,[])
})

test('file labels and message length limits never turn an insertion into another message', () => {
  for (const lang of ['ts','C++','c#','objective-c','d.ts']) {
    assert.equal(codeSpans(wrapCodeBlock('x',0,1,lang).text)[0].language,lang)
  }
  for (const bad of ['html\n```\n@Ada','style="x"','a'.repeat(21),' x','a_b','%20']) {
    assert.equal(wrapCodeBlock('x',0,1,bad).text,'```\nx\n```')
  }
  const text = 'x'.repeat(3992)
  assert.equal(wrapCodeBlock(text,0,text.length).text.length,4000)
  assert.equal(wrapCodeBlock(text,0,text.length,'go'),undefined)
  assert.equal(wrapCodeBlock(text+'y',0,text.length+1),undefined)
  for (const [start,end] of [[-1,0],[1,0],[0,2],[NaN,1]]) assert.equal(wrapCodeBlock('x',start,end),undefined)
})
