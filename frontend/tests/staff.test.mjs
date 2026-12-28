import { test } from 'node:test'
import assert from 'node:assert/strict'
import { batchHires, capacity, defaultBudget, employeeCode, gib, maxBatch, nameIssues, resizeBatch, suggestName } from '../src/lib/staff.ts'

const host = { ok: true, cores: 8, cpuPercent: 25, memTotalBytes: 16 * gib, memUsedBytes: 4 * gib }

test('capacity keeps 20% in reserve, limits by the scarcer resource and never double charges', () => {
  assert.deepEqual(capacity(host, defaultBudget, 2), { full: 6, more: 4 })
  assert.deepEqual(capacity(host, { cpu: 1, ram: 4 }, 0), { full: 3, more: 2 })
  assert.deepEqual(capacity(host, { cpu: 2, ram: 1 }, 0), { full: 3, more: 2 })
  assert.equal(capacity(host, defaultBudget, 5).more, 1)
  assert.equal(capacity(host, defaultBudget, 9).more, 0)
  assert.equal(capacity({ ...host, cpuPercent: 86 }, defaultBudget, 0).more, 0)
  assert.equal(capacity({ ...host, memUsedBytes: 13 * gib }, defaultBudget, 0).more, 0)
})

test('missing readings and invalid budgets do not masquerade as spare capacity', () => {
  for (const missing of [undefined, { ...host, ok: false }, { ...host, cpuPercent: NaN },
    { ...host, memUsedBytes: -1 }, { ...host, cores: 0 }, { ...host, memTotalBytes: 0 }]) {
    assert.equal(capacity(missing, defaultBudget, 0), undefined)
  }
  assert.equal(capacity(host, { cpu: 0, ram: 2 }, 0), undefined)
  assert.equal(capacity(host, { cpu: 1, ram: Infinity }, 0), undefined)
  assert.equal(capacity(host, defaultBudget, -1), undefined)
})

test('staff display numbers are stable beyond 9999 and fallback names skip taken values', () => {
  assert.equal(employeeCode(5), '#0005')
  assert.equal(employeeCode(12345), '#12345')
  assert.equal(employeeCode(0), '')
  assert.equal(suggestName(['Ｎｏｖａ', 'Lea\u200b'], ['Nova', 'Lea', 'Kai']), 'Kai')
  assert.equal(suggestName([' lea ', 'Tom', 'Lea-3'], ['Lea', 'Tom']), 'Tom-4')
})

test('batch nickname suggestions and conflicts include archived employees and earlier rows', () => {
  const batch = resizeBatch(undefined, maxBatch, ['ＮＯＶＡ', 'Ben'], ['Nova', 'Ben', 'Luca'])
  assert.equal(batch.rows[0].nickname, 'Luca')
  assert.equal(new Set(batch.rows.map(row => row.nickname)).size, maxBatch)
  assert.deepEqual(nameIssues([' A  B '], ['a b', 'Alice', 'ＡＬＩＣＥ', '＃ ０１', '#\u200b0\ufe0f01', '＠boss', ' ']),
    ['taken', '', 'taken', 'code', 'code', 'reserved', 'empty'])
  assert.throws(() => resizeBatch(batch, maxBatch + 1, [], []), RangeError)
  assert.throws(() => resizeBatch(batch, 0, [], []), RangeError)
})

test('batch only submits visible rows and preserves custom roles, CLI and explicit unassignment after resizing', () => {
  const batch = resizeBatch(undefined, 2, [], ['Nova', 'Ben'])
  const input = { command: 'codex', workspaceId: 'w', departmentId: 'eng', roomId: 'chat', revision: 7, avatar: '', nickname: '', title: '', duty: '' }
  batch.rows[1] = { nickname: 'Test', title: 'QA', command: 'claude', duty: 'review', departmentId: '' }
  const smaller = resizeBatch(batch, 1, [], [])
  assert.deepEqual(batchHires(smaller, input), [{ ...input, nickname: 'Nova' }])
  const restored = resizeBatch(smaller, 3, [], ['Nova', 'Ben'])
  assert.deepEqual(batchHires(restored, input), [
    { ...input, nickname: 'Nova' }, { ...input, ...batch.rows[1] }, { ...input, nickname: 'Ben' },
  ])
})
