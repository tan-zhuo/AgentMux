import assert from 'node:assert/strict'
import test from 'node:test'
import { syntaxRanges } from '../src/lib/chatSyntax.ts'

const palette = new Set(['keyword','function','type','property','string','literal','comment','added','removed'])
function tokens(source, language) {
  const highlighted = []
  let rebuilt = '', index = 0
  for (const [start,end,role] of syntaxRanges(source,language)) {
    assert.ok(start >= index && end > start && end <= source.length)
    assert.ok(palette.has(role))
    const value = source.slice(start,end)
    rebuilt += source.slice(index,start) + value
    highlighted.push([role,value])
    index = end
  }
  assert.equal(rebuilt + source.slice(index),source)
  return highlighted
}

test('TypeScript colors are offset ranges into the literal UTF-16 code, including CRLF and emoji', () => {
  const source = '// 🧪 @小禾  \r\nfunction fee(n: number) {\r\n\treturn n < 99 ? "运费" : "免邮"\r\n}'
  const colored = tokens(source,'Ts')
  for (const [role,match] of [['comment','// 🧪 @小禾'],['keyword','return'],['function','fee'],['type','number'],
    ['literal','99'],['string','"运费"']]) {
    assert.ok(colored.some(([key,value])=>key===role && value.trim()===match),role)
  }
  assert.deepEqual(tokens(source,'typescript'),colored)
})

test('common explicit labels, aliases, and unlabelled code have meaningful token colors', () => {
  for (const [language,source] of [
    ['py','def total(n):\n  return n + 8  # 运费'],['tsX','const title = "AgentMux"'],
    ['shell','echo "hello" # a comment'],['sql',"SELECT * FROM rooms WHERE name = 'chat' AND id = 2"],
    ['json','{"theme": true, "limit": 100}'],['go','func add(a int) int { return a + 1 }'],
    ['diff','+hello\n-world'],['','const total = 125'],['','def ok():\n  return True'],
  ]) {
    assert.ok(new Set(tokens(source, language).map(([role])=>role)).size >= 2, language+' '+source)
  }
})

test('unknown fences and markup cannot control span attributes and plaintext opts out', () => {
  const source = '<img onerror="alert(1)" src="/demo">\n<script>const raw = "@user"</script>'
  assert.ok(tokens(source,'html').length)
  assert.deepEqual(tokens(source,'text'),[])
  for (const name of ['constructor','__proto__','missing-grammar','js" onclick=','../file']) {
    assert.deepEqual(tokens(source,name),tokens(source,''))
  }
})

test('oversized and token-dense code retains plain text without a large DOM', () => {
  assert.deepEqual(syntaxRanges('const a = 1;'.repeat(3000),'javascript'),[])
  assert.deepEqual(syntaxRanges('let a = 1;\n'.repeat(1500),'js'),[])
  assert.deepEqual(syntaxRanges('','ts'),[])
})
