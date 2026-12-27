import assert from 'node:assert/strict'
import test from 'node:test'
import { assignment, assignmentsFor, canPlan, eligible, initialTeam, reuseTeam, sharedWorkspace, retryNumbers, hasReview } from '../src/lib/team.ts'

const task = (id, command, kind = 'ssh') => ({ agent: { id, command }, host: { kind }, workspace: { remotePath: '/repo' } })
const choices = [task('a', 'codex'), task('b', 'claude', 'local'), task('c', 'gemini')]

test('team selection only shows plain CLI commands and POSIX workspaces', () => {
  assert.equal(choices.filter(eligible).length, 3)
  for (const item of [task('d', 'codex --resume'), task('e', 'gemini', 'sshwin'), task('f', 'my-custom-cli')]) {
    assert.equal(eligible(item), false)
  }
})

test('reusing a team carries roles and workflow but no previous result or assignment', () => {
  const req = reuseTeam({
    goal: 'Ship', mode: 'review', planner: 'b', git: true,
    tasks: choices.map((a) => ({ agentId: a.agent.id, role: 'dev', result: 'old', instruction: 'old' })),
  })
  assert.deepEqual(req.members[0], { agentId: 'a', role: 'dev' })
  assert.equal(canPlan(req, choices), true)
  assert.equal(canPlan(req, choices.slice(0, 2)), false)
  assert.equal(canPlan({ ...req, planner: 'missing' }, choices), false)
  assert.equal(canPlan({ ...req, members: [...req.members, req.members[0]] }, choices), false)
  assert.equal(canPlan({ ...req, goal: ' ' }, choices), false)
  assert.equal(canPlan({ ...req, planner: 'manual' }, choices), true)
  assert.equal(canPlan({ ...req, planner: 'ollama' }, choices), true)
})

test('approval sends only editable assignment fields', () => {
  const expected = { instruction: 'check code', dependsOn: [1, 2], readOnly: true }
  assert.deepEqual(assignment({ ...expected, path: '/repo', cli: 'codex', status: 'done', agentId: 'c' }), expected)
})

test('switching records restores only edits for the same draft revision', () => {
  const first = { instruction: 'inspect', readOnly: true, dependsOn: [] }
  const original = [first, { ...first, instruction: 'review', dependsOn: [1] }]
  const run = { id: 'a', status: 'draft', revision: 1, tasks: original }
  const edits = [first, { instruction: 'implement', readOnly: false, dependsOn: [] }]
  const other = [first, { instruction: 'test', readOnly: true, dependsOn: [1] }]
  const drafts = new Map([
    ['a', { revision: 1, assignments: edits }],
    ['b', { revision: 1, assignments: other }],
  ])
  assert.deepEqual(assignmentsFor({ ...run, id: 'b' }, drafts), other)
  assert.deepEqual(assignmentsFor(run, drafts), edits)
  assert.deepEqual(assignmentsFor({ ...run, revision: 2 }, drafts), original)
  assert.deepEqual(assignmentsFor({ ...run, status: 'running' }, drafts), original)
})

test('initial planner and members respect project selection even with duplicate project names', () => {
  const roster = choices.map((c, i) => ({ ...c, project: { id: i ? 'api' : 'web', name: 'Repo' } }))
  const team = initialTeam(roster, 'api')
  assert.deepEqual(team.members.map(m => m.agentId), ['b', 'c'])
  assert.equal(team.planner, 'b')
  assert.equal(initialTeam(roster, 'web').members[1].agentId, '')
  assert.equal(initialTeam(roster.slice(1)).planner, 'b')
  for (const empty of [initialTeam(roster), initialTeam(roster, 'missing'), initialTeam([])]) {
    assert.equal(empty.planner, 'manual')
    assert.deepEqual(empty.members.map(m => m.agentId), ['', ''])
  }
})

test('context entry keeps the selected member first and never substitutes a different target', () => {
  const roster = Array.from({length: 5}, (_, i) => ({
    ...task(String(i), 'codex'), project: { id: i > 0 ? 'app' : 'base' },
  }))
  assert.deepEqual(initialTeam(roster, 'app', '3').members.map(m => m.agentId), ['3', ''])
  assert.deepEqual(initialTeam(roster.slice(0, 4), undefined, '3').members.map(m => m.agentId), ['3', '1', '2'])
  for (const id of ['0', 'unsupported']) {
    assert.deepEqual(initialTeam(roster.slice(0, 3), 'app', id).members.map(m => m.agentId), ['', ''])
  }
})

test('team paths match the absolute clean POSIX path requirement', () => {
  const sample = path => ({ ...choices[0], workspace: { remotePath: path } })
  for (const path of ['/', 'repo', '/a/../b', '/a/./b', '/a//b', '/a\n', '/a\x00b']) {
    assert.equal(eligible(sample(path)), false)
  }
  assert.equal(eligible(sample('/repo root/')), true)
})

test('same host and workspace serialize even with trailing slashes', () => {
  const sample = (id, path) => ({ host: { id }, workspace: { remotePath: path } })
  const roster = [sample('a', '/src'), undefined, sample('b', '/src/')]
  assert.equal(sharedWorkspace(roster), false)
  assert.equal(sharedWorkspace([...roster, sample('a', '/src/')]), true)
})

test('retry follows dependency edges and custom links do not claim a joint review', () => {
  const graph = [[], [], [1], [1], [3, 4]].map(dependsOn => ({ dependsOn }))
  assert.deepEqual(retryNumbers(graph, 1), [1, 3, 4, 5])
  assert.deepEqual(retryNumbers(graph, 2), [2])
  assert.equal(hasReview('review', graph), false)
  assert.equal(hasReview('review', [...graph.slice(0, 4), { dependsOn: [1, 2, 3, 4] }]), true)
  assert.equal(hasReview('pipeline', graph), false)
})
