import assert from 'node:assert/strict'
import test from 'node:test'
import { allTasks, collectTasks, desktopTasks, phoneTasks, validFilters } from '../src/lib/overview.ts'
import { probeSummary, runtimeLabel } from '../src/lib/tmuxHealth.ts'
import { startMessage, statusLabel } from '../src/lib/agentStatus.ts'

const t = (key, data) => data ? [key, data.host] : key
const snapshot = {
  projects: ['p','q'].map(id => ({ id, name: 'Service' })),
  servers: ['local', 'build'].map(id => ({ id, name: 'dev' })),
  workspaces: [
    { id: 'a', serverId: 'local', projectId: 'p' },
    { id: 'b', serverId: 'build', projectId: 'p' },
    { id: 'c', serverId: 'build', projectId: 'q' },
    { id: 'd', serverId: 'build', projectId: 'p' },
  ].map(ws => ({ ...ws, remotePath: '/src', name: 'main' })),
  agents: ['a', 'b', 'c', 'd'].map(workspaceId => ({
    id: workspaceId, name: 'CLI', command: 'codex', status: 'running', activity: 'input', workspaceId,
  })),
}
const scope = { ...allTasks, project: 'p', host: 'build', workspace: 'b' }
const tasks = collectTasks(snapshot, { local: { connected: true } })

test('agent selection and queue use stable host, project and workspace IDs even with identical labels', () => {
  const desktop = desktopTasks(tasks, scope, 'b')
  assert.equal(desktop.counts.all, 1)
  assert.equal(desktop.selectedTask.workspace.id, 'b')
  assert.equal(statusLabel(desktop.selectedTask, t), 'serverDetail.disconnected')
  assert.equal(desktopTasks(tasks, scope, 'a').selectedTask, undefined)
  const phone = phoneTasks(tasks, scope)
  assert.deepEqual(phone.queue, [])
  assert.deepEqual(phone.remaining.get('p').map(task => task.agent.id), ['b'])
})

test('changing the parent or deleting a workspace releases only the outdated filter', () => {
  assert.equal(validFilters(scope, snapshot, tasks), scope)
  for (const [filters, next] of [
    [{ ...scope, host: 'local' }, snapshot],
    [{ ...scope, project: 'q' }, snapshot],
    [scope, { ...snapshot, workspaces: [] }],
  ]) {
    const expected = { ...filters }
    delete expected.workspace
    assert.deepEqual(validFilters(filters, next, tasks), expected)
  }
})

test('probe failures cannot be described as an absent or working executable', () => {
  assert.equal(runtimeLabel({ available: false, reason: 'missing' }), 'control.runtimeMissing')
  assert.equal(runtimeLabel({ available: false, reason: 'not_executable' }), 'control.runtimeDenied')
  assert.equal(runtimeLabel({ available: false, reason: 'probe_failed' }), 'control.runtimeFailed')
  assert.equal(probeSummary({ hasTmux: false }, t), 'control.runtimeFailed')
  assert.equal(probeSummary({ hasTmux: true, tmuxVersion: 'tmux 3.3' }, t), 'tmux 3.3')
  const tmux = { available: true, version: 'tmux 3.8a', path: '/opt/homebrew/bin/tmux' }
  assert.equal(probeSummary({ tmux }, t), 'control.runtimeReady · tmux 3.8a · /opt/homebrew/bin/tmux')
})

test('starting a process, an occupied pane, and an explicit launch error have different outcomes', () => {
  assert.deepEqual(startMessage(t, {}, 'dev'), ['control.startSent', 'dev'])
  assert.equal(startMessage(t, { alreadyRunning: true }, 'dev'), 'control.occupied')
  assert.throws(() => startMessage(t, { error: 'tmux unavailable' }, 'dev'), /tmux unavailable/)
})
