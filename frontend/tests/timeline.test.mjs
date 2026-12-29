import assert from 'node:assert/strict'
import test from 'node:test'
import { timelineRows } from '../src/components/rooms/timelineRows.ts'

const post = (seconds, runId = '') => ({ kind: 'post', at: seconds * 1000, message: { runId } })

test('notes keep independent rows but share an author within two minutes, never across tasks', () => {
  const rows = timelineRows([post(1), post(120), post(240), post(241, 'run'), post(242), post(243)], () => 'day')
  assert.deepEqual(rows.map(row => row.joined), [false, true, false, false, false, true])
  assert.equal(rows.at(-1).item.at, 243000)
})

test('start a date in the selected zone, then mark five-minute pauses without inventing old handoff times', () => {
  const old = { kind: 'dialogue', turn: { atMs: 0 }, at: 1000000 }
  const rows = timelineRows([post(9), post(10), post(309), post(609), old], sec => sec < 10 ? 'yesterday' : 'today')
  assert.deepEqual(rows.map(row => row.day), ['yesterday', 'today', '', '', ''])
  assert.deepEqual(rows.map(row => row.timeBreak), [true, true, false, true, false])
  assert.equal(rows[1].joined, false)
})
