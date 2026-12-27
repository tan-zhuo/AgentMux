import assert from 'node:assert/strict'
import test from 'node:test'
import { STREAM_RESUMED, reconnectStream, sseOn, verifyToken } from '../src/lib/webTransport.ts'

test('token rejection is distinct from an offline server', async t => {
  let status = 401
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }))
  assert.equal(await verifyToken('test'), false)
  status = 502
  await assert.rejects(verifyToken('test'))
  status = 204
  assert.equal(await verifyToken('test'), true)
})

test('a browser-managed stream reconnect signals one refresh, stale streams signal none', async t => {
  const sources = []
  class FakeStream {
    static CLOSED = 2
    readyState = 0
    constructor() { sources.push(this) }
    close() { this.readyState = FakeStream.CLOSED }
  }
  const win = Object.assign(new EventTarget(), { clearTimeout, setTimeout })
  let count = 0
  win.addEventListener(STREAM_RESUMED, () => count++)
  const globals = { window: win, EventSource: FakeStream, localStorage: { getItem: () => 'test' } }
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key])
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ticket: 'one' }))
  const unsubscribe = sseOn('test', () => {})
  await new Promise(resolve => setImmediate(resolve))
  const stream = sources[0]
  stream.onopen()
  assert.equal(count, 0)
  stream.onerror()
  stream.onerror()
  stream.onopen()
  stream.onopen()
  assert.equal(count, 1)
  stream.onerror()
  reconnectStream()
  await new Promise(resolve => setImmediate(resolve))
  stream.onopen()
  sources[1].onopen()
  assert.equal(count, 1)
  unsubscribe()
})
