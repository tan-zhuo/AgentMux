import assert from 'node:assert/strict'
import test from 'node:test'
import { conversationItems, handoffInbox, replyState } from '../src/lib/conversation.ts'
import { intakeMessageText } from '../src/components/rooms/intakeMessageText.ts'

const order = { roomId: 'shop', id: 1, runId: 'job', createdAt: 1100 }
const note = { roomId: 'shop', id: 2, runId: '', createdAt: 1700 }
const worker = { agentId: '林', status: 'pending', attempt: 0 }
const intake = { route: 'pm', pmId: 'pm', pmName: '小禾', atMs: 1200 }
const run = { id: 'job', roomId: 'shop', status: 'scheduling', intake, tasks: [worker] }
const log = r => conversationItems([order, note], new Map([['job', r]]))
const receipts = r => log(r).filter(row => row.kind === 'intake')
const text = (item, lang = 'zh') => intakeMessageText(item, lang, { dateTime: seconds => 'local-' + seconds })

test('one receipt per saved order, including workflows that revisit one employee', () => {
  const graph = { ...run, tasks: [worker, { ...worker }, { ...worker, agentId: '谢' }] }
  assert.deepEqual(log(graph).map(i => i.event || i.kind), ['post', 'received', 'post'])
  assert.deepEqual(receipts(graph), receipts(structuredClone(graph)))
  for (const change of [
    { id: 'another-job' }, { roomId: 'different' }, { chat: true }, { status: 'draft' },
    { intake: null }, { intake: { ...intake, atMs: 0 } }, { tasks: [] },
  ]) assert.equal(receipts({ ...graph, ...change }).length, 0)
  const solo = { ...run, intake: { route: 'todo', atMs: 1200 }, tasks: [worker, worker] }
  assert.match(text(receipts(solo)[0]).body, /我的待办/)
  assert.match(text(receipts({ ...graph, intake: solo.intake })[0]).body, /各自的待办/)
  assert.match(text(receipts({ ...solo, intake: { route: 'queue', atMs: 1200 } })[0]).body, /按顺序/)
  assert.match(text(receipts({ ...solo, intake: { route: 'queue', atMs: 1200, waited: true } })[0]).body, /排进待办/)
})

test('only a timestamped PM reply appears as advice, never an answer or worker approval', () => {
  const saved = { ...intake, advice: '先联调，回归后再发版。', adviceAtMs: 1900 }
  const job = { ...run, intake: saved }
  const [received, advice] = receipts(job)
  assert.deepEqual(log(job).map(i => i.event || i.kind), ['post', 'received', 'post', 'advice'])
  assert.equal(received.key, receipts(run)[0].key)
  assert.equal(receipts(job).filter(row => row.openAgenda).length, 1)
  assert.equal(advice.openAgenda, true)
  for (const lang of ['en', 'ja', 'zh', 'zh-Hant']) {
    assert.ok(text(received, lang).body.includes('@小禾'))
    assert.equal(text(advice, lang).body, saved.advice)
    assert.notEqual(text(received, lang).title, text(advice, lang).title)
  }
  assert.equal(replyState({ runId: job.id, agentId: 'pm', attempt: 1 }, job).state, 'missing')
  for (const change of [{ pmId: '' }, { route: 'todo' }, { advice: ' ' }, { adviceAtMs: 0 }]) {
    assert.deepEqual(receipts({ ...run, intake: { ...saved, ...change } }).map(i => i.event), ['received'])
  }
})

test('schedule appears at approval time, not the future due time, before any typing indicator', () => {
  const approved = { ...intake, scheduledAtMs: 2100, dueAtMs: 60000 }
  const queued = { ...run, status: 'scheduled', intake: approved }
  const planned = receipts(queued).at(-1)
  assert.equal(planned.at, 2100)
  assert.match(text(planned).body, /local-60/)
  const immediate = { ...run, status: 'queued', intake: { ...approved, dueAtMs: 0 } }
  assert.match(text(receipts(immediate).at(-1)).body, /确认执行/)
  const active = { ...immediate, status: 'running', tasks: [{ ...worker, attempt: 1, status: 'running', startedAt: 2 }] }
  assert.equal(log(active).at(-1).kind, 'answer')
})

test('a hold or withdrawal is a single status update without synthetic employee answers', () => {
  const stopped = { ...run, status: 'cancelled', intake: { ...intake, cancelledAtMs: 2600 },
    tasks: [{ ...worker, status: 'cancelled' }, { ...worker, agentId: '谢', status: 'cancelled' }] }
  assert.deepEqual(log(stopped).map(i => i.event || i.kind), ['post', 'received', 'post', 'cancelled'])
  assert.equal(receipts(stopped).some(row => row.openAgenda), false)
  for (const problem of ['changed', 'disabled', 'restart', 'untrusted-raw-error']) {
    const held = { ...run, status: 'todo', intake: { ...intake, problem, problemAtMs: 2350 } }
    const row = log(held).at(-1)
    assert.equal(row.event, 'problem')
    assert.equal(row.at, 2350)
    assert.doesNotMatch(text(row).body, /untrusted-raw-error/)
  }
})

test('automatic intake cannot create a pending or failed handoff before work begins', () => {
  const workflow = { steps: [{}, {}] }
  const tasks = [{ ...worker, stage: 1 }, { ...worker, agentId: '谢', stage: 2, dependsOn: [1] }]
  const inbox = job => handoffInbox([order], new Map([['job', { ...run, workflow, tasks, ...job }]]))
  assert.equal(inbox({ status: 'queued' }).length, 0)
  assert.equal(inbox({ status: 'cancelled', intake: { ...intake, cancelledAtMs: 3000 },
    tasks: tasks.map(t => ({ ...t, status: 'cancelled' })) }).length, 0)
  assert.equal(inbox({ status: 'running', tasks: [{ ...tasks[0], attempt: 1, status: 'running' }, tasks[1]] }).length, 1)
})
