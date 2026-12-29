import test from 'node:test'
import assert from 'node:assert/strict'
import { combineMessages } from '../src/lib/rooms.ts'
import { readChanges, readRoomPages, roomRefresh, roomRead } from '../src/lib/roomRefresh.ts'

const tick = () => new Promise(resolve => setImmediate(resolve))
const row = (id, roomId = 'alpha') => ({ id, roomId, runRevision: 1, text: String(id) })
const live = () => true

test('a continuous event stream cannot starve updates or start overlapping reads', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = []
  const reads = roomRefresh(() => new Promise(resolve => pending.push(resolve)), 80)
  for (let i = 0; i < 80; i++) {
    reads.request()
    t.mock.timers.tick(1)
  }
  assert.equal(pending.length, 1)
  for (let i = 0; i < 1000; i++) reads.request()
  t.mock.timers.tick(500)
  assert.equal(pending.length, 1)
  pending[0]()
  await tick()
  t.mock.timers.tick(80)
  assert.equal(pending.length, 2)
  reads.request()
  reads.stop()
  pending[1]()
  await tick()
  t.mock.timers.tick(500)
  assert.equal(pending.length, 2)
})

test('reconnect fills missed pages with sparse IDs, rejects wrong rooms and non-progressing cursors', async () => {
  const history = Array.from({length: 170}, (_, i) => row(i * 2 + 1))
  const cursors = []
  const read = async (room, before) => {
    assert.equal(room, 'alpha')
    cursors.push(before)
    return history.filter(m => !before || m.id < before).slice(-50)
  }
  assert.deepEqual(await readRoomPages('alpha', 60, read, live), history.slice(-150))
  assert.deepEqual(cursors, [0, 241, 141])
  assert.deepEqual(await readRoomPages('alpha', 0, read, live, 41), history.slice(0, 20))
  await assert.rejects(readRoomPages('alpha', 60, async () => history.slice(-50), live), /history/)
  await assert.rejects(readRoomPages('alpha', 0, async () => [row(1, 'other')], live), /history/)
  await assert.rejects(readRoomPages('alpha', 0, async () => [row(3), row(2)], live), /history/)
  let open = true
  assert.deepEqual(await readRoomPages('alpha', 10, async () => {
    open = false
    return history.slice(-50)
  }, () => open), [])
})

test('a failed report is isolated and mid-read changes to the same run survive the batch', async () => {
  const pending = new Set(Array.from({length: 12}, (_, i) => i))
  const seen = [], published = []
  let running = 0, peak = 0
  const missed = await readChanges(pending, async id => {
    seen.push(id)
    peak = Math.max(peak, ++running)
    await tick()
    running--
    if (id === 0) {
      pending.add(0)
      pending.add(3)
      pending.add(12)
    }
    if (id === 1) throw new Error('offline')
    return id
  }, batch => published.push(...batch), live)
  assert.equal(peak, 4)
  assert.equal(seen.length, 12)
  assert.deepEqual(published, seen.filter(id => id !== 1))
  assert.deepEqual([...missed.keys()], [1])
  assert.deepEqual([...pending], [0, 3, 12])
})

test('switching away while reading does not publish stale responses or request further batches', async () => {
  const pending = new Set([1, 2, 3, 4, 5, 6])
  let open = true
  await readChanges(pending, async id => {
    open = false
    return id
  }, () => assert.fail('published after close'), () => open)
  assert.deepEqual([...pending], [5, 6])
})

test('unchanged polls reuse the timeline, updates retain all unaffected rows and independent revisions', () => {
  const history = Array.from({length: 10000}, (_, i) => row(i + 1))
  const poll = history.slice(-50).map(item => ({ ...item }))
  assert.equal(combineMessages(history, poll, 'alpha'), history)
  assert.equal(combineMessages(history, [row(1, 'beta')], 'alpha'), history)
  const changed = combineMessages(history, [
    { ...row(3), runRevision: 5 },
    { ...row(3), reactionRevision: 2, reactions: [{emoji:'👏'}] },
    row(10001),
  ], 'alpha')
  assert.equal(changed.length, 10001)
  assert.equal(changed[0], history[0])
  assert.equal(changed[9999], history[9999])
  assert.equal(changed[2].runRevision, 5)
  assert.equal(changed[2].reactionRevision, 2)
  assert.equal(changed[2].reactions[0].emoji, '👏')
  assert.equal(combineMessages(changed, history.slice(0, 10), 'alpha'), changed)
})

test('stalled requests release the queue and a complete timeout leaves later batches for reconnect', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = new Set([1, 2, 3, 4, 5])
  const signalOnly = signal => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true})
  })
  const pass = readChanges(pending, () => roomRead(signalOnly), () => assert.fail(), live)
  t.mock.timers.tick(15000)
  const missed = await pass
  assert.equal(missed.size, 4)
  assert.match(missed.get(1).message, /timed out/)
  assert.deepEqual([...pending], [5])
  const owner = new AbortController()
  const operation = roomRead(signalOnly, owner.signal)
  owner.abort()
  await assert.rejects(operation, {name:'AbortError'})
  await assert.rejects(roomRead(() => assert.fail('cancelled read was issued'), owner.signal), {name:'AbortError'})
  assert.equal(await roomRead(async () => 'connected'), 'connected')
})
