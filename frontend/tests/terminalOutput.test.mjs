import assert from 'node:assert/strict'
import test from 'node:test'
import { createTerminalOutput } from '../src/lib/terminalOutput.ts'
import { bufferText } from '../src/lib/termText.ts'

function outputFixture(visible = false) {
  const writes = []
  const timers = new Map()
  let next = 0
  const batch = createTerminalOutput(
    data => writes.push(data), () => visible,
    (fn, ms) => { const id = ++next; timers.set(id, { fn, ms }); return id },
    id => timers.delete(id),
  )
  return { batch, writes, timers, show() { visible = true; batch.flush() } }
}

test('background bursts retain UTF-8 and escape bytes in order and batch writes', () => {
  const f = outputFixture()
  const original = new TextEncoder().encode('你好\x1b[31mworld\x1b[0m\r\n'.repeat(1000))
  // Fragment within UTF-8 and escape sequences, as real PTY chunks can do.
  for (let at = 0; at < original.length; at += 7) f.batch.push(original.subarray(at, at + 7))
  assert.equal(f.writes.length, 0)
  assert.equal(f.timers.size, 1)
  assert.equal([...f.timers.values()][0].ms, 250)
  f.show()
  assert.equal(f.writes.length, 1)
  assert.deepEqual(f.writes[0], original)
  assert.equal(f.timers.size, 0)
})

test('a large background burst flushes bounded batches without truncation', () => {
  const f = outputFixture()
  const original = Uint8Array.from({ length: 1024 * 1024 + 91 }, (_, i) => i % 251)
  f.batch.push(original)
  f.batch.flush()
  assert.ok(f.writes.every(data => data.length <= 256 * 1024))
  assert.equal(f.writes.length, 5)
  assert.deepEqual(Buffer.concat(f.writes), Buffer.from(original))
})

test('visible output uses a short delay; discarding before resync cancels stale bytes', () => {
  const f = outputFixture(true)
  f.batch.push(new Uint8Array([1, 2, 3]))
  assert.equal([...f.timers.values()][0].ms, 16)
  f.batch.discard()
  assert.equal(f.timers.size, 0)
  f.batch.flush()
  assert.equal(f.writes.length, 0)
  f.batch.push(new Uint8Array([4, 5]))
  f.batch.flush()
  assert.deepEqual(f.writes[0], new Uint8Array([4, 5]))
})

test('fifty hidden terminal streams preserve all output with one write per pane', () => {
  const panes = Array.from({ length: 50 }, () => outputFixture())
  for (let i = 0; i < 100; i++) {
    for (const pane of panes) pane.batch.push(new Uint8Array([i]))
  }
  for (const pane of panes) {
    pane.batch.flush()
    assert.equal(pane.writes.length, 1)
    assert.deepEqual(pane.writes[0], Uint8Array.from({ length: 100 }, (_, i) => i))
  }
})

test('local history honors the requested retained-line limit and screen scope', () => {
  const rows = ['older', 'middle', 'recent', 'latest']
  const term = { rows: 2, buffer: { active: {
    viewportY: 1, length: rows.length,
    getLine: i => ({ isWrapped: false, translateToString: () => rows[i] }),
  } } }
  assert.equal(bufferText(term, 'history', 2), 'recent\nlatest')
  assert.equal(bufferText(term, 'history', 10), rows.join('\n'))
  assert.equal(bufferText(term, 'screen', 2), 'middle\nrecent')
})
