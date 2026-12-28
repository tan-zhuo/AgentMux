import test from 'node:test'
import assert from 'node:assert/strict'
import { participants, knowledgeLabel, projectDocumentVersions } from '../src/lib/rooms.ts'

test('only active documents for the exact project are shown and approved across hosts', () => {
  const tasks = ['a', 'a', 'b'].map((id, n) => ({
    agent: { id: String(n), name: 'Member' }, host: { name: 'Host' + n }, project: { id, name: 'Shop' },
  }))
  const directory = {
    groups: [], departments: [], profiles: [],
    knowledge: [{ id: 'policy', enabled: true, title: 'Policy' }],
    projectKnowledge: [
      { id: 'a1', projectId: 'a', title: 'API', enabled: true, version: 2 },
      { id: 'draft', projectId: 'a', title: 'Draft', enabled: false, version: 3 },
      { id: 'b1', projectId: 'b', title: 'API', enabled: true, version: 1 },
      { id: 'bad', projectId: '', title: 'Missing', enabled: true, version: 1 },
    ],
  }
  const [one, two, three] = participants(tasks, directory, 'all')
  assert.deepEqual(one.knowledge.map(knowledgeLabel), ['Policy', 'API · v2'])
  assert.deepEqual(projectDocumentVersions(one), { a1: 2 })
  assert.deepEqual(projectDocumentVersions(two), { a1: 2 })
  assert.deepEqual(projectDocumentVersions(three), { b1: 1 })
})
