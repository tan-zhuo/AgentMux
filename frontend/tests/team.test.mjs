import assert from 'node:assert/strict'
import test from 'node:test'
import { assignment, canPlan, eligible, reuseTeam } from '../src/lib/team.ts'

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
