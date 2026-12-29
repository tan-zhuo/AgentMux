import test from 'node:test'
import assert from 'node:assert/strict'
import { fleetMonitor, fleetReading, fleetRows } from '../src/lib/fleet.ts'

const hosts = ['idle','remote','full','partial','failed','stale','offline'].map(id=>({id}))
const at=500000
const sample = {cpu:0, memory:1, disk:10, load:0}
const readings = new Map([
  ['idle',fleetReading(at,at,sample)],
  ['remote',fleetReading(at,at,{...sample,cpu:85,memory:55,load:1})],
  ['full',fleetReading(at,at,{...sample,cpu:1,memory:90,disk:99,load:4})],
  ['partial',fleetReading(at,at,{cpu:null,memory:15,disk:null,load:null})],
  ['failed',fleetReading(at,at,{cpu:null,memory:null,disk:null,load:null})],
  ['stale',fleetReading(at,at-60_000,{...sample,cpu:100})],
])

test('fleet readings distinguish missing, partial, idle and expired counters',()=>{
  assert.equal(fleetReading(at).state,'pending')
  assert.equal(fleetReading(at,at).state,'failed')
  assert.equal(readings.get('failed').state,'failed')
  assert.equal(readings.get('partial').state,'ready')
  assert.equal(readings.get('idle').sample.cpu,0)
  assert.equal(readings.get('stale').sample,undefined)
})

test('fleet high and unavailable filters never treat disconnected hosts as zero load',()=>{
  const ids=(filter,sort)=>fleetRows(hosts,readings,filter,sort).map(h=>h.id)
  assert.deepEqual(ids('high','cpu'),['remote','full'])
  assert.deepEqual(ids('high','memory'),['full','remote'])
  assert.deepEqual(ids('high','disk'),['full','remote'])
  assert.deepEqual(ids('unread','cpu'),['failed','stale'])
  assert.deepEqual(ids('all','load'),['full','remote','idle','partial','failed','stale','offline'])
  assert.deepEqual(ids('all','default'),hosts.map(h=>h.id))
  assert.equal(hosts[0].id,'idle')
})

test('invalid counters are absent instead of breaking metric labels or creating false alarms', () => {
  assert.equal(fleetReading(at, at, { cpu: 999, memory: -1, disk: Infinity, load: '3' }).state, 'failed')
  const partial = fleetReading(at, at, { cpu: 0, memory: 20, disk: NaN, load: '3' })
  assert.equal(partial.state, 'ready')
  assert.equal(partial.sample.load, null)
  assert.equal(partial.sample.disk, null)
})

function simulation(t) {
  // The scheduler computes deadlines with Date.now(). Advance both clocks
  // together so a busy test runner cannot consume a simulated millisecond.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: at })
  const calls = []
  const readings = new Map()
  const events = []
  const poller = fleetMonitor((ids, signal) => new Promise((resolve, reject) => {
    calls.push({ ids, signal, reply: () => resolve(ids.map(serverId => ({ ...sample, serverId }))) })
    signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
  }), (rows, busy) => {
    for (const [id, row] of rows) readings.set(id, row)
    events.push(busy)
  })
  t.after(() => poller.stop())
  return { poller, calls, readings, events }
}

test('connection churn during a scan cannot starve a large fleet or publish a replaced host', async t => {
  const { poller, calls, readings, events } = simulation(t)
  const hosts = new Map(Array.from({ length: 300 }, (_, i) => [String(i), 'a']))
  poller.update(hosts)
  for (let i=0; i<50; i++) {
    assert.deepEqual(calls[i].ids, Array.from({length: 6}, (_, j) => String(i*6+j)))
    hosts.set('0', String(i))
    poller.update(hosts)
    poller.refresh()
    assert.equal(calls.length, i+1)
    calls[i].reply()
    await Promise.resolve()
  }
  assert(!readings.has('0'))
  assert.equal(readings.size, 299)
  assert.deepEqual(calls[50].ids, ['0'])
  calls[50].reply()
  await Promise.resolve()
  assert.equal(readings.get('0').fingerprint, '49')
  assert.equal(events.at(-1), false)
  poller.update(new Map(hosts))
  t.mock.timers.tick(19_999)
  assert.equal(calls.length, 51)
  t.mock.timers.tick(1)
  assert.equal(calls.length, 52)
})

test('a hung batch times out, subsequent hosts continue, visibility cleanup aborts without publishing', async t => {
  const { poller, calls, readings, events } = simulation(t)
  const online = new Map(hosts.map(host => [host.id, 'v1']))
  poller.update(online)
  t.mock.timers.tick(12_000)
  await Promise.resolve()
  assert(calls[0].signal.aborted)
  assert.equal(calls.length, 2)
  assert.equal(readings.get('idle').sample, undefined)
  calls[1].reply()
  await Promise.resolve()
  assert.equal(readings.get('offline').sample.cpu, 0)
  assert.equal(events.at(-1), false)
  poller.refresh()
  const count = events.length
  poller.stop()
  assert(calls[2].signal.aborted)
  await Promise.resolve()
  t.mock.timers.tick(90_000)
  assert.equal(calls.length, 3)
  assert.equal(events.length, count)
})

test('new connections do not postpone an existing refresh or duplicate a live probe', async t => {
  const { poller, calls } = simulation(t)
  const online = new Map([['healthy', 'v1']])
  poller.update(online)
  calls[0].reply()
  await Promise.resolve()
  t.mock.timers.tick(19_000)
  online.set('new', 'v1')
  poller.update(online)
  assert.deepEqual(calls[1].ids, ['new'])
  t.mock.timers.tick(1000)
  calls[1].reply()
  await Promise.resolve()
  assert.deepEqual(calls[2].ids, ['healthy'])
  poller.update(new Map())
  assert(calls[2].signal.aborted)
  await Promise.resolve()
  t.mock.timers.tick(50_000)
  assert.equal(calls.length, 3)
})

test('a permanently flapping connection cannot postpone stable machines indefinitely', async t => {
  const { poller, calls } = simulation(t)
  const online = new Map([['steady', 'a'], ['flapping', '0']])
  poller.update(online)
  for (let i=0; i<6; i++) {
    online.set('flapping', String(i+1))
    poller.update(online)
    t.mock.timers.tick(4000)
    calls[i].reply()
    await Promise.resolve()
  }
  assert(calls[6].ids.includes('steady'))
})

test('1200 hosts: detail first, visible and FIFO lanes advance without waiting for a slow peer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: at })
  const hosts = new Map(Array.from({length: 1200}, (_, i) => [String(i), 'first']))
  const active = new Set()
  const seen = new Map()
  const calls = []
  let peak = 0
  const poller = fleetMonitor((ids, signal) => new Promise(resolve => {
    calls.push({ ids, signal })
    for (const id of ids) {
      assert(!active.has(id), 'duplicate probe ' + id)
      active.add(id)
    }
    peak = Math.max(peak, active.size)
    const release = () => ids.forEach(id => active.delete(id))
    signal.addEventListener('abort', release, {once:true})
    // The bridge ignores cancellation and never resolves the first call.
    if (calls.length === 1) return
    setTimeout(() => {
      release()
      resolve(ids.map(serverId => ({ ...sample, serverId })))
    }, 500)
  }), updates => {
    for (const [id, value] of updates) {
      const history = seen.get(id) || []
      history.push(value)
      seen.set(id, history)
    }
  })
  t.after(() => poller.stop())
  poller.prioritize(['1198', '1197', '1196'], '1199')
  poller.update(hosts)
  assert.deepEqual(calls[0].ids, ['1199', '1198'])
  assert.deepEqual(calls[1].ids, ['0', '1'])
  assert.deepEqual(calls[2].ids, ['1197', '1196'])
  for (let i=1; i<=430; i++) {
    poller.prioritize([String(1100 - (i % 32)), '1198'], '1199')
    t.mock.timers.tick(500)
    await Promise.resolve()
    if (i===10) {
      assert(!seen.has('1199'))
      assert(seen.has('0'))
      assert(seen.has('1099'))
    }
    if (i===24) {
      assert(calls[0].signal.aborted)
      assert.equal(seen.get('1199')[0].sample, undefined)
    }
  }
  assert.equal(peak, 6)
  assert.equal(seen.size, hosts.size)
  assert(seen.get('1199').length > 5)
  assert(seen.get('1199').at(-1).sample)
  assert.equal(fleetReading(Date.now(), seen.get('1199').at(-1).at, sample).state, 'ready')
  poller.stop()
  assert.equal(active.size, 0)
  const count = calls.length
  t.mock.timers.tick(120_000)
  await Promise.resolve()
  assert.equal(calls.length, count)
})

test('resume prioritizes the unseen tail and aborts only batches with no connected peers', async t => {
  const {poller, calls, readings} = simulation(t)
  const hosts = new Map(Array.from({length:1000}, (_, i) => [String(i), 'a']))
  const prior = new Map([...hosts.keys()].slice(0, 990).map(id => [id, {fingerprint:'a', at}]))
  poller.prioritize([], '4')
  poller.update(hosts, prior)
  assert.deepEqual(calls[0].ids, ['4','990'])
  assert.deepEqual(calls[1].ids, ['991','992'])
  hosts.delete('4')
  hosts.delete('991')
  hosts.delete('992')
  poller.update(hosts)
  assert(!calls[0].signal.aborted)
  assert(calls[1].signal.aborted)
  calls[0].reply()
  calls[1].reply()
  await Promise.resolve()
  assert(!readings.has('4'))
  assert(!readings.has('991'))
  assert.equal(readings.get('990').sample.serverId, '990')
})

test('a delayed success cannot overwrite a newer result even if the bridge ignores abort', async t => {
  t.mock.timers.enable({apis:['setTimeout','Date'], now:at})
  const calls = []
  const samples = []
  const poller = fleetMonitor((_ids, signal) => new Promise(resolve => calls.push({signal, resolve})), updates => {
    if (updates.has('a')) samples.push(updates.get('a'))
  })
  t.after(() => poller.stop())
  poller.update(new Map([['a','old']]))
  t.mock.timers.tick(12_000)
  assert(calls[0].signal.aborted)
  poller.update(new Map([['a','new']]))
  calls[1].resolve([{ ...sample, serverId:'a' }])
  await Promise.resolve()
  calls[0].resolve([{ ...sample, serverId:'a', cpu: 99 }])
  await Promise.resolve()
  assert.deepEqual(samples.map(v => v.sample?.cpu), [undefined, 0])
  assert.equal(samples.at(-1).fingerprint, 'new')
})

test('invalid or missing hardware totals cannot turn into available employee capacity', () => {
  const hit = fleetReading(at, at, {...sample, total:Infinity, cores:0.5, mount:{}})
  assert.equal(hit.sample.total, 0)
  assert.equal(hit.sample.cores, 0)
  assert.equal(hit.sample.mount, '')
})
