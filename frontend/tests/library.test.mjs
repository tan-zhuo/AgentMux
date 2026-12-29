import test from 'node:test'
import assert from 'node:assert/strict'
import { participants, fileApproval, approvedFiles } from '../src/lib/rooms.ts'
import { conversationItems } from '../src/lib/conversation.ts'

const tasks = ['a', 'b', 'c'].map((id, i) => ({
  agent: { id, name: id }, host: { name: 'host-' + i }, project: { id: i === 1 ? 'other' : 'shop', name: 'Commerce' },
}))
const file = (id, scope, scopeId) => ({ id, scope, scopeId, version: 2, enabled: true })
const dir = {
  groups: [], departments: [{ id: 'qa', name: 'QA' }, { id: 'auto', name: 'Auto', parentId: 'qa' }],
  profiles: [{ agentId: 'a', departmentId: 'qa' }, { agentId: 'b', departmentId: 'auto' }],
  files: [
    file('guide', 'company', ''), file('case', 'department', 'qa'), file('design', 'project', 'shop'),
    file('unknown', 'department', ''), file('orphan', 'project', ''), file('wrong', 'company', 'qa'),
    { ...file('stopped', 'company', ''), enabled: false },
  ],
}
test('the file list respects direct departments, project ID across hosts, and disabled files', () => {
  const people = participants(tasks, dir, 'all')
  assert.deepEqual(people.map(p => p.files.map(f => f.id)), [
    ['guide', 'case', 'design'], ['guide'], ['guide', 'design'],
  ])
})
test('approval pins the exact file set, versions and lookup cost for each member', () => {
  const [a, b] = participants(tasks, dir, 'all')
  const m = fileApproval(a, true)
  assert.deepEqual(m, { files: { guide: 2, case: 2, design: 2 }, lookup: true })
  assert.ok(approvedFiles(a, m, true))
  assert.ok(!approvedFiles(a, m, false))
  assert.ok(!approvedFiles(b, m, true))
  assert.ok(!approvedFiles(a, { ...m, files: { ...m.files, case: 3 } }, true))
  const [none] = participants(tasks, { ...dir, files: undefined }, 'all')
  assert.deepEqual(fileApproval(none, true), { files: {}, lookup: false })
  assert.ok(approvedFiles(none, {}, true))
})
test('an earlier attempt never inherits a newer reply’s file references', () => {
  const message = { id: 1, roomId: 'all', runId: 'r', createdAt: 100 }
  const sources = [{ id: 'guide', version: 2, number: 1 }]
  const task = { agentId: 'a', status: 'done', attempt: 2, endedAtMs: 300, sources,
    previous: [{ result: 'Old', attempt: 1, endedAtMs: 200 }] }
  const run = { id: 'r', status: 'done', roomId: 'all', tasks: [task] }
  const items = conversationItems([message], new Map([['r', run]]))
  assert.deepEqual(items.filter(i => i.kind === 'answer').map(i => i.task.sources), [undefined, sources])
})
