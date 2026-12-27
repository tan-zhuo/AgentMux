import assert from 'node:assert/strict'
import test from 'node:test'
import { matchesTab } from '../src/lib/tabRouting.ts'

const base = { serverId: 'one', workspaceId: '', agentId: '', tmuxSession: '', status: 'open' }
for (const [kind, first, second] of [
  ['desktop', 'vnc:5900', 'rdp:3389'],
  ['command', 'cd /one', 'cd /two'],
  ['editor', '/one/a.txt', '/two/a.txt'],
]) {
  test('distinguishes ' + kind + ' destinations on the same host', () => {
    const tab = { ...base, kind, command: first }
    assert.equal(matchesTab(tab, tab), true)
    assert.equal(matchesTab(tab, { ...tab, command: second }), false)
    assert.equal(matchesTab(tab, { ...tab, serverId: 'two' }), false)
    assert.equal(matchesTab({ ...tab, status: 'closed' }, tab), false)
  })
}
test('shells are independent and existing agent sessions are reused', () => {
  const shell = { ...base, kind: 'shell' }
  const agent = { ...base, kind: 'agent', agentId: 'dev' }
  assert.equal(matchesTab(shell, shell), false)
  assert.equal(matchesTab(agent, agent), true)
  assert.equal(matchesTab(agent, { ...agent, agentId: 'other' }), false)
})
