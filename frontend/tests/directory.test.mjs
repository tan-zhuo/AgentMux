import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canUseMemory, canUseSkill, descendants, emptyProfile, hierarchy, removeDepartment, roster, saveDepartment,
} from '../src/components/rooms/directoryData.ts'

const engineering = { id: 'eng', name: 'Engineering', parentId: '' }
const design = { id: 'ux', name: 'Design', parentId: 'eng' }
const designOps = { id: 'ops', name: 'Operations', parentId: 'ux' }
const profile = {
  ...emptyProfile('a'), departmentId: 'eng', managerId: 'b', duty: 'Build',
  skillIds: ['review'], memoryIds: ['project-notes'],
}
const directory = {
  revision: 3, groups: [{ id: 'design', leaderId: 'a', memberIds: ['a', 'b'] }],
  departments: [designOps, engineering, design], profiles: [profile],
}

test('department and manager menus exclude the current entry and every descendant', () => {
  assert.deepEqual(hierarchy(directory.departments).map(({ item, depth }) => [item.id, depth]), [['eng', 0], ['ux', 1], ['ops', 2]])
  assert.deepEqual([...descendants(directory.departments, design.id)], ['ux', 'ops'])
  const tasks = ['a', 'b'].map(id => ({ agent: { id, name: 'same-name' } }))
  const people = roster(tasks, directory)
  assert.deepEqual(hierarchy(people).map(({ item }) => item.id), ['b', 'a'])
  assert.deepEqual([...descendants(people, 'b')], ['b', 'a'])
  assert.deepEqual(hierarchy([{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }]).map(({ item }) => item.id), ['a', 'b'])
})

test('moving members and deleting a department preserve reporting lines, group identity and selected knowledge', () => {
  const old = structuredClone(directory)
  const moved = saveDepartment(directory, design, ['a', 'b'])
  assert.deepEqual(moved.profiles[0], { ...profile, departmentId: 'ux' })
  assert.deepEqual(moved.profiles[1], { ...emptyProfile('b'), departmentId: 'ux' })
  const removed = removeDepartment(moved, design)
  assert.deepEqual(removed.departments, [{ ...designOps, parentId: 'eng' }, engineering])
  assert.deepEqual(removed.profiles[0], { ...profile, departmentId: '' })
  assert.deepEqual(removed.groups, directory.groups)
  assert.deepEqual(directory, old)
})

test('deep or partially deleted reporting trees keep all members visible', () => {
  const nodes = Array.from({ length: 12000 }, (_, i) => ({ id: String(i), parentId: i ? String(i - 1) : '' }))
  const rows = hierarchy(nodes)
  assert.equal(rows.length, nodes.length)
  assert.equal(rows.at(-1).depth, nodes.length - 1)
  assert.equal(descendants(nodes, '0').size, nodes.length)
  assert.deepEqual(hierarchy([{ id: 'a', parentId: 'deleted' }]).map(({ item }) => item.id), ['a'])
})

test('only matching active skills and scoped memories appear for the selected agent', () => {
  const s = { status: 'active', scope: 'agent_type', agentTypes: ['claude'] }
  assert(canUseSkill(s, 'p', '"C:\\Program Files\\CLAUDE.cmd" --resume'))
  assert(canUseSkill(s, 'p', "'/opt/my tools/claude' --resume"))
  assert(!canUseSkill(s, 'p', '"/bad/claude'))
  assert(!canUseSkill(s, 'p', 'other --cli claude'))
  assert(!canUseSkill({ ...s, status: 'draft' }, 'p', 'claude'))
  assert(!canUseSkill({ ...s, scope: 'project', projectIds: ['other'] }, 'p', 'claude'))
  assert(canUseMemory({ scope: 'agent', agentId: 'a' }, 'p', 'a'))
  assert(!canUseMemory({ scope: 'agent', agentId: 'b' }, 'p', 'a'))
  assert(!canUseMemory({ scope: 'project', projectId: 'q' }, 'p', 'a'))
  assert(canUseMemory({ scope: 'global' }, 'p', 'a'))
})
