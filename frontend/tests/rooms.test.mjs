import test from 'node:test'
import assert from 'node:assert/strict'
import { assignments, combineMessages, matchesMention, parseMentions, participants } from '../src/lib/rooms.ts'

const tasks = ['Leader', '同名', '同名', '外部'].map((name, i) => ({
  agent: { id: String(i), name }, host: { name: 'host-' + i }, project: { name: 'Commerce' },
}))
const dir = {
  groups: [{ id: 'shop', name: 'Shop', leaderId: '1', memberIds: ['0', '1', '2'] }],
  departments: [{ id: 'qa', name: 'QA' }],
  profiles: [{ agentId: '0', departmentId: 'qa', managerId: '1' }, { agentId: '3', title: 'VP' }],
}
const people = participants(tasks, dir, 'shop')
test('scope roster and leader resolution to current room, distinguish collisions by stable IDs', () => {
  assert.equal(people.length, 3)
  assert.equal(people[0].department, 'QA')
  assert.deepEqual(participants(tasks, dir, 'deleted'), [])
  assert.deepEqual(participants(tasks, dir, 'all').filter(p => p.leads).map(p => p.id), ['1','3'])
  assert.deepEqual(matchesMention(people, 'host-2').map(p => p.id), ['2'])
  assert.deepEqual(matchesMention(people, 'Leader').map(p => p.id), ['0', '1'])
  assert.deepEqual(parseMentions('@Leader @同名 @外部 提交', people),
    { body: '提交', ids: [], unresolved: ['Leader', '同名', '外部'] })
})
test('pasted and inline mentions deduplicate, leave email addresses intact, reject dangling @', () => {
  assert.deepEqual(parseMentions('＠组长 @组长 进度如何？', people),
    { body: '进度如何？', ids: ['1'], unresolved: [] })
  assert.equal(parseMentions('联系 qa@example.org', people).body, '联系 qa@example.org')
  assert.deepEqual(parseMentions('请回复 @', people).unresolved, [''])
})
test('custom fan-in after reorder uses the intended members and rejects invalid edges', () => {
  const step = (id, ...needs) => ({ id, needs, readOnly: true, instruction: '' })
  const [a,b,c] = [step('a'),step('b'), step('c', 'b', 'a')]
  assert.deepEqual(assignments([b,a,c], ' check ')[2], { dependsOn: [1,2], instruction: 'check', readOnly: true })
  assert.deepEqual(assignments([b,a,step('d','a')], 'go')[2].dependsOn, [2])
  assert.equal(assignments([a], 'go').length, 1)
  for (const steps of [[],[a,c,b],[a,c],[a,a],[a,step('b','a','a')],[step('a','a')],[step('a','b'),step('b','a')]]) {
    assert.equal(assignments(steps, 'go'), null)
  }
})
test('delayed replies, paging and repeated notifications never mix rooms or duplicate rows', () => {
  const msg = (id, roomId = 'shop') => ({ id, roomId })
  assert.deepEqual(combineMessages([msg(3), msg(2)], [msg(1), msg(2), msg(4, 'all')], 'shop'), [msg(1), msg(2), msg(3)])
})

test('employee IDs resolve only to an exact room member and never to a numeric display name', () => {
  const roster = people.map((p, i) => ({ ...p, agent: { ...p.agent, employeeNo: i + 5 } }))
  assert.deepEqual(matchesMention(roster, '#0007').map(p => p.id), ['2'])
  assert.deepEqual(parseMentions('@#0006 @#6 @#99 hello', roster), { body: 'hello', ids: ['1'], unresolved: ['#99'] })
  assert.deepEqual(parseMentions('@#0006 help', [roster[0]]).ids, [])
})
