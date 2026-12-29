import assert from 'node:assert/strict'
import test from 'node:test'
import { readArchive, recoveryCommands, validArchive, validPlan } from '../src/lib/backup.ts'

const name = 'amx-' + 'a'.repeat(32) + '-1740000000000-' + 'b'.repeat(16) + '.age'

test('backup schedules accept bounded intervals and whole copy counts', () => {
  for (const text of ['-1', '1e1', '0', '101', '0.2', 'one', ' 1']) assert.ok(!validPlan(24, text))
  for (const value of [1, 6, 12, 24, 168]) {
    assert.ok(validPlan(value, '1'))
    assert.ok(validPlan(value, '100'))
  }
  assert.ok(!validPlan(23, '17'))
})

test('recovery instructions only include managed archive names', () => {
  assert.ok(validArchive(name))
  const commands = recoveryCommands(name)
  assert.ok(commands[0].includes('verify --file ' + name))
  assert.ok(commands[1].endsWith('--key-file KEY --dest NEW_DIR'))
  for (const bad of ['../' + name, name + '/abc', name + ';echo bad', 'password.txt']) {
    assert.ok(!validArchive(bad))
    assert.deepEqual(recoveryCommands(bad), recoveryCommands())
  }
})

test('archive reader advances by decoded length and fails on missing or excess data', async () => {
  const controller = new AbortController()
  const file = { name, bytes: 5 }
  const calls = [], percentages = [], data = []
  const read = async (id, offset) => {
    assert.equal(id, name)
    calls.push(offset)
    return btoa(offset === 0 ? 'abc' : 'de')
  }
  const write = async b => data.push(...b)
  await readArchive(file, read, write, v => percentages.push(v), controller.signal)
  assert.deepEqual(calls, [0, 3])
  assert.deepEqual(percentages, [60, 100])
  assert.equal(Buffer.from(data).toString(), 'abcde')
  for (const bad of ['', btoa('abcdef')]) {
    await assert.rejects(readArchive(file, async () => bad, write, () => {}, controller.signal), /missing/)
  }
  controller.abort()
  await assert.rejects(readArchive(file, read, write, () => {}, controller.signal), { name: 'AbortError' })
  assert.deepEqual(calls, [0, 3])
})
