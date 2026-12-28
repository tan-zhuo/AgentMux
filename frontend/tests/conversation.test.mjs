import test from 'node:test'
import assert from 'node:assert/strict'
import { conversationItems, handoffInbox, replyKey, replyState } from '../src/lib/conversation.ts'

const post = { id: 1, createdAt: 1100, roomId: 'shop', runId: 'r' }
const note = { id: 2, createdAt: 2600, roomId: 'shop', runId: '' }
const a = { agentId: 'a', status: 'done', attempt: 1, endedAtMs: 3000, result: 'One' }
const b = { ...a, agentId: 'b', endedAtMs: 2000, result: 'Two' }
const run = { id: 'r', status: 'review', roomId: 'shop', updatedAt: 4000, tasks: [a, b] }
const ref = { runId: 'r', agentId: 'a', attempt: 1 }
const rows = r => conversationItems([post, note], new Map([['r', r]]))

test('group replies interleave with notes in actual arrival order and never cross rooms', () => {
  assert.deepEqual(rows(run).map(i => i.key), ['post/1', 'r/b/1', 'post/2', 'r/a/1'])
  assert.deepEqual(rows({ ...run, roomId: 'elsewhere' }).map(i => i.key), ['post/1', 'post/2'])
  assert.equal(rows({ ...run, status: 'draft' }).length, 2)
  const legacy = rows({ ...run, tasks: [{ ...a, endedAtMs: 0, endedAt: 1 }] })
  assert.equal(legacy[1].at, post.createdAt)
  assert.equal(legacy[1].key, replyKey(ref))
})

test('only running workers show a pending reply and it is replaced in place', () => {
  const waiting = { ...run, status: 'running', tasks: [
    { agentId: 'a', attempt: 1, status: 'running', startedAt: 2 },
    { agentId: 'b', attempt: 0, status: 'pending' },
  ] }
  assert.deepEqual(rows(waiting).map(i => i.key), ['post/1', 'r/a/1', 'post/2'])
  assert.equal(rows(waiting)[1].key, rows(run)[3].key)
  assert.equal(rows(waiting)[1].isAttempt, true)
  assert.equal(replyState(ref, waiting).state, 'waiting')
  assert.equal(replyState({ ...ref, agentId: 'b' }, waiting).state, 'waiting')
})

test('a skipped downstream retry cannot reuse an earlier reply or its reactions', () => {
  for (const status of ['blocked', 'cancelled']) {
    const retry = { ...run, status: status === 'blocked' ? 'failed' : 'cancelled', tasks: [
      { ...a, status: 'failed', attempt: 2, endedAtMs: 3700, result: '', error: 'failed' },
      { ...b, status, dependsOn: [1], endedAt: 0, endedAtMs: 0, result: '', previous: [b] },
    ] }
    const downstream = rows(retry).filter(item => item.kind === 'answer' && item.task.agentId === 'b')
    assert.deepEqual(downstream.map(item => [item.task.status, item.earlier, item.isAttempt]),
      [['done', true, true], [status, false, false]])
    assert.equal(downstream[0].key, 'r/b/1')
    assert.notEqual(downstream[1].key, downstream[0].key)
  }
  const cancelled = { ...b, status: 'cancelled', result: '', error: 'stopped' }
  const answer = rows({ ...run, status: 'cancelled', tasks: [cancelled] })[1]
  assert.equal(answer.isAttempt, true)
  assert.equal(answer.key, 'r/b/1')
})

test('a retry preserves its previous answer but a stale reference cannot silently change meaning', () => {
  const retry = { ...run, tasks: [{ ...a, attempt: 2, result: 'New', previous: [
    { result: 'Old', endedAtMs: 1700, attempt: 1 }, { result: 'Legacy without timestamp' },
  ] }] }
  const answers = rows(retry).filter(i => i.kind === 'answer')
  assert.deepEqual(answers.map(i => [i.key, i.task.result, i.earlier]),
    [['r/a/1', 'Old', true], ['r/a/2', 'New', false]])
  assert.equal(replyState(ref, retry).state, 'missing')
  assert.deepEqual(replyState({ ...ref, attempt: 2 }, retry), { state: 'ready', text: 'New' })
  for (const other of [undefined, { ...run, id: 'other' }, { ...run, tasks: [b] },
    { ...run, tasks: [{ ...a, status: 'failed' }] }, { ...run, tasks: [{ ...a, result: '  ' }] }]) {
    assert.equal(replyState(ref, other).state, 'missing')
  }
})

test('retry keeps cancelled replies addressable even when the CLI produced no output', () => {
  for (const details of [{}, { status: 'cancelled', error: 'stopped' }]) {
    const previous = [{ attempt: 1, endedAtMs: 1450, result: '', error: '', ...details }]
    const retry = { ...run, tasks: [{ ...a, attempt: 2, previous }] }
    const answers = rows(retry).filter(item => item.kind === 'answer')
    assert.deepEqual(answers.map(item => [item.key, item.task.status, item.isAttempt]),
      [['r/a/1', 'cancelled', true], ['r/a/2', 'done', true]])
  }
})

test('a repeat owner has distinct reactions and quote targets for every stage', () => {
  const workflow = { ...run, tasks: [{ ...a, stage: 1 }, { ...a, stage: 2, result: 'Verified' }] }
  const answers = rows(workflow).filter(x => x.kind === 'answer')
  assert.equal(new Set(answers.map(x => x.key)).size, 2)
  assert.equal(answers[1].key, replyKey({ ...ref, stage: 2 }))
  assert.equal(replyState({ ...ref, stage: 2 }, workflow).text, 'Verified')
  assert.equal(replyState(ref, workflow).state, 'missing')
})

test('a regression keeps only its own questions and starts after the rejection that triggered it', () => {
  const task = { ...a, stage: 1, attempt: 2, startedAt: 2, status: 'running', endedAtMs: 0,
    exchanges: [{ step: 1, question: 'Current?' }], previous: [{ ...a, endedAtMs: 1600 }] }
  const qa = { ...b, stage: 2, status: 'pending', endedAtMs: 0, previous: [
    { ...b, endedAtMs: 2300, repair: { step: 1, attempt: 2, round: 1 }, status: 'failed' },
  ] }
  const answers = rows({ ...run, status: 'running', tasks: [task, qa] }).filter(i => i.kind === 'answer')
  assert.deepEqual(answers.map(i => i.task.agentId), ['a', 'b', 'a'])
  assert.equal(answers[0].task.exchanges, undefined)
  assert.equal(answers[1].task.repair.round, 1)
  assert.equal(answers[2].task.exchanges.length, 1)
})

const sender = { ...a, stage: 1, dependsOn: [], endedAtMs: 1400 }
const client = { ...b, stage: 2, dependsOn: [1], endedAtMs: 4200 }
const checker = { ...a, agentId: 'reviewer', stage: 3, dependsOn: [], endedAtMs: 4700 }
const handoff = (receiver, mode = 'confirm', source = sender) => ({
  ...run, tasks: [source, { ...client, ...receiver }, checker], workflow: {
    steps: [{}, { handoffs: [{ mode, from: 1, reviewerId: mode === 'review' ? checker.agentId : undefined }] }, {}],
  },
})
const inbox = (r, ids) => handoffInbox([post, note], new Map([['r', r]]), ids)
const first = { kind: 'restate', source: 1, sourceAttempt: 1, round: 1, from: 2, to: 1, text: '19.90?', atMs: 1800 }
const correction = { ...first, kind: 'correct', from: 1, to: 2, text: 'Use cents', atMs: 2200 }
const restated = { ...first, text: '1990 cents', round: 2, atMs: 2700 }
const confirmation = { ...correction, kind: 'confirm', text: 'Correct', round: 2, atMs: 3300 }
const approval = { ...confirmation, kind: 'approve', text: 'Verified units', from: 3, atMs: 3400 }
const dialogue = [first, correction, restated, confirmation]

test('public turns interleave with notes and stay stable while speakers change, finish or reconnect', () => {
  const partial = rows(handoff({ status: 'running', activeStep: 1, dialogue: [first], startedAt: 1, endedAtMs: 0 }))
  const complete = rows(handoff({ dialogue }))
  assert.equal(partial.filter(i => i.kind === 'dialogue').length, 1)
  assert.equal(partial.find(i => i.kind === 'dialogue').key, complete.find(i => i.kind === 'dialogue').key)
  assert.deepEqual(complete.map(i => i.kind === 'dialogue' ? i.turn.kind : i.key),
    ['post/1', 'r/a/1/step/1', 'restate', 'correct', 'post/2', 'restate', 'confirm', 'r/b/1/step/2', 'r/reviewer/1/step/3'])
  assert.deepEqual(rows(handoff({ dialogue })), complete)
  const other = { ...handoff({ dialogue }), roomId: 'other' }
  assert.deepEqual(rows(other).map(i => i.kind), ['post', 'post'])
  assert.equal(inbox(other).length, 0)
})

test('only recorded and matching acknowledgements satisfy the current edge', () => {
  assert.equal(inbox(handoff({ result: 'I understand' }))[0].state, 'attention')
  assert.equal(inbox(handoff({ dialogue }))[0].state, 'confirmed')
  assert.equal(inbox(handoff({ dialogue: [confirmation] }))[0].state, 'attention')
  assert.equal(inbox(handoff({ dialogue: [first, confirmation] }))[0].state, 'attention')
  assert.equal(inbox(handoff({ dialogue: [...dialogue, { ...approval, from: 1 }] }, 'review'))[0].state, 'attention')
  assert.equal(inbox(handoff({ dialogue }, 'review'))[0].state, 'attention')
  assert.equal(inbox(handoff({ dialogue, status: 'running' }, 'review'))[0].detail, 'reviewing')
  assert.equal(inbox(handoff({ dialogue }, 'confirm', { ...sender, attempt: 2 }))[0].state, 'attention')
  const approvedRun = handoff({ dialogue: [...dialogue, approval] }, 'review')
  const row = inbox(approvedRun, ['reviewer'])[0]
  assert.equal(row.detail, 'approved')
  assert.equal(row.target, 'rw-' + rows(approvedRun).find(i => i.turn?.kind === 'approve').key)
  for (const kind of ['dispute', 'blocked']) {
    const problem = handoff({ status: 'failed', dialogue: [...dialogue, { ...approval, kind }] }, 'review')
    assert.deepEqual(inbox(problem).map(i => [i.detail, i.state]), [[kind, 'attention']])
  }
  assert.equal(inbox(handoff({}, 'direct'))[0].state, 'other')
  assert.equal(inbox(approvedRun, ['outsider']).length, 0)
})

test('retry history keeps the original speaker and report, with no receipt reused on new attempts', () => {
  const previous = [{ ...client, attempt: 1 }, { ...client, attempt: 2, dialogue }]
  const retry = handoff({ previous, attempt: 3, status: 'running', startedAt: 5, endedAtMs: 0,
    dialogue: [{ ...first, atMs: 5200, sourceAttempt: 2 }] }, 'confirm', { ...sender, attempt: 2 })
  const turns = rows(retry).filter(i => i.kind === 'dialogue')
  assert.equal(turns.length, 5)
  assert.equal(new Set(turns.map(i => i.key)).size, 5)
  assert.ok(turns.slice(0, 4).every(i => i.earlier && i.task.attempt === 2 && i.turn.sourceAttempt === 1))
  assert.equal(turns.at(-1).earlier, false)
  assert.equal(inbox(retry)[0].target, 'rw-' + turns.at(-1).key)
  assert.equal(inbox(retry)[0].state, 'pending')
})

test('new and legacy questions display each utterance once without synthetic answers', () => {
  const question = { step: 1, question: 'Which code?', answer: '409', questionAtMs: 1800, answerAtMs: 2800 }
  const open = { step: 1, question: 'How many?', answer: '', questionAtMs: 3300 }
  const asking = handoff({ status: 'running', exchange: open, exchanges: [question, open], endedAtMs: 0, startedAt: 2 }, 'clarify')
  assert.deepEqual(rows(asking).filter(i => i.turn).map(i => [i.turn.kind, i.turn.from, i.at]),
    [['question', 2, 1800], ['answer', 1, 2800], ['question', 2, 3300]])
  assert.equal(inbox(asking)[0].detail, 'clarifying')
  const legacy = handoff({ exchange: { step: 1, question: 'Which code?', answer: '409' } }, 'clarify')
  assert.deepEqual(rows(legacy).filter(i => i.turn).map(i => i.turn.text), ['Which code?', '409'])
  assert.equal(inbox(legacy)[0].detail, 'answered')
})
