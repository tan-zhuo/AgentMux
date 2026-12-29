import assert from 'node:assert/strict'
import test from 'node:test'
import { matchesLoad, searchWorkboard, workboardRows, workboardItems } from '../src/lib/workboard.ts'

function worker(name, values = {}) {
  return {name, load: 0, blocked: 0, roomOpen: 0, overdue: 0, items: [], ...values}
}

test('load order uses the deduplicated backend count, including other rooms and PM scheduling', () => {
  const rows = [
    worker('PM', {load: 1, forPM: 1, assigned: 1, scheduled: 1, roomOpen: 1}),
    worker('dev', {load: 2, active: 1, waiting: 1}),
    worker('rework', {roomOpen: 1, blocked: 1}),
    worker('cloud', {load: 1, blocked: 1, overdue: 1}),
  ]
  const names = sort => workboardRows(rows,'all',sort).map(row => row.name)
  assert.deepEqual(names('highFirst'), ['dev','PM','cloud','rework'])
  assert.deepEqual(names('lowFirst'), ['rework','PM','cloud','dev'])
  assert.deepEqual(names('attention'), ['cloud','rework','dev','PM'])
  assert.deepEqual(rows.map(row => row.name), ['PM','dev','rework','cloud'])
  assert.deepEqual(workboardRows(rows,'blocked','attention').map(row => row.name), ['cloud','rework'])
  assert.deepEqual(workboardRows(rows,'loaded','highFirst').map(row => row.name), ['dev','PM','cloud'])
  assert.deepEqual(workboardRows(rows,'overdue','attention').map(row => row.name), ['cloud'])
})

test('no-work filter excludes members with outstanding reviews, blocked jobs or PM-only requests', () => {
  assert(matchesLoad(worker('no work'), 'unassigned'))
  assert(!matchesLoad(worker('reviewer', {roomOpen:1,roomReview:1}), 'unassigned'))
  assert(!matchesLoad(worker('blocked', {roomOpen:1,blocked:1}), 'unassigned'))
  assert(!matchesLoad(worker('PM', {items:[{forPM:true}]}), 'unassigned'))
  assert(!matchesLoad(worker('busy in another group', {load:1}), 'unassigned'))
})

test('blockers and late starts are visible ahead of newer routine events', () => {
  const rows = [
    {runId:'later',state:'done',reason:'finished',updatedAt:5},
    {runId:'late',state:'blocked',reason:'overdue',updatedAt:1},
    {runId:'pm',state:'waiting',reason:'scheduling',updatedAt:4},
    {runId:'ci',state:'blocked',reason:'ci_failed',updatedAt:2},
    {runId:'review',state:'review',reason:'acceptance',updatedAt:3},
  ]
  assert.deepEqual(workboardItems(rows,'all').map(item => item.runId),['ci','late','review','pm','later'])
  assert.equal(workboardItems(rows,'overdue')[0].runId, 'late')
  assert.equal(rows[0].runId,'later')
})

test('search matches names and local job titles, bringing a matching older item into view', () => {
  const jobs = [
    {state:'blocked', reason:'failed', goal:'Payment flow', updatedAt:5},
    {state:'waiting', reason:'scheduled', goal:'API 契约', updatedAt:1},
  ]
  const rows = [worker('林舟',{items:jobs}), worker('QA',{items:[]})]
  assert.equal(searchWorkboard(rows,' ＱＡ ')[0].name,'QA')
  assert.equal(searchWorkboard(rows,'api')[0].name,'林舟')
  assert.equal(workboardItems(jobs,'all','API')[0].goal,'API 契约')
  assert.equal(searchWorkboard(rows,'unrelated').length,0)
  assert.equal(searchWorkboard(rows,'').length,2)
})
