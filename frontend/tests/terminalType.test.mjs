import test from 'node:test'
import assert from 'node:assert/strict'
import {validType, defaultType, terminalOptions} from '../src/lib/terminalType.ts'

test('terminal preferences keep a native-width grid even on invalid settings',()=>{
  for(const v of [null,'invalid',{}, {size:12.5,line:-1,native:'false',fontFamily:'untrusted'}]){
    assert.deepEqual(validType(v),defaultType)
  }
  assert.equal(validType({size:-4}).size,10)
  assert.equal(validType({size:3000}).size,24)
  const normal=terminalOptions(defaultType)
  assert.equal(normal.letterSpacing,0)
  assert.equal(normal.lineHeight,1)
  assert.equal(normal.fontSize,13)
  assert.match(normal.fontFamily,/^'Noto Sans Mono CJK SC'/)
  const changed=terminalOptions(validType({size:15,line:1.1,native:true}))
  assert.match(changed.fontFamily,/^Menlo,/)
  assert.equal(changed.lineHeight,1.1)
  assert.equal(changed.fontSize,15)
})
