import assert from 'node:assert/strict'
import test from 'node:test'
import { allTasks, cliName, collectTasks, filterTasks, taskState } from '../src/lib/overview.ts'

test('live activity takes priority over unread flags and quiet does not imply completion', () => {
  const running = { status: 'running', attention: '' }
  assert.equal(taskState({ ...running, activity: 'input' }), 'waiting')
  assert.equal(taskState({ ...running, activity: 'working', attention: 'done' }), 'working')
  assert.equal(taskState({ ...running, activity: 'quiet' }), 'other')
  assert.equal(taskState({ ...running, activity: 'quiet', attention: 'done' }), 'review')
  assert.equal(taskState({ status: 'detached', activity: 'input', attention: 'input' }), 'other')
})

test('CLI labels recognize quoted paths and never include arguments or environment values', () => {
  assert.equal(cliName('"C:\\Program Files\\Claude.CMD" --resume secret'), 'Claude Code')
  assert.equal(cliName("'/opt/my tools/cursor-agent' --model auto"), 'Cursor CLI')
  assert.equal(cliName('  /bin/custom-cli --token secret'), 'custom-cli')
  assert.equal(cliName('API_TOKEN=secret codex'), '')
  assert.equal(cliName('API_TOKEN=a/private-value codex'), '')
})

function tasks(connections = { local: { connected: true }, remote: { connected: true } }) {
  const running = { status: 'running', activity: 'input', workspaceId: 'a', command: 'codex --token hidden' }
  return collectTasks({
    projects: [{ id: 'p1', name: 'Web' }, { id: 'p2', name: 'Web' }],
    servers: [{ id: 'local', name: 'Desktop' }, { id: 'remote', name: 'Build' }],
    workspaces: [
      { id: 'a', projectId: 'p1', serverId: 'local', remotePath: '/src/web' },
      { id: 'b', projectId: 'p2', serverId: 'remote', remotePath: '/opt/web' },
    ],
    agents: [
      { ...running, id: 'unknown', waitingSince: null },
      { ...running, id: 'newer', waitingSince: 200 },
      { ...running, id: 'active', activity: 'working' },
      { ...running, id: 'review', command: 'gemini', activity: 'quiet', attention: 'done' },
      { ...running, id: 'older', workspaceId: 'b', waitingSince: 100 },
      { ...running, id: 'orphan', workspaceId: 'missing' },
    ],
  }, connections)
}

test('oldest prompts come first across hosts, while same-name projects stay separate', () => {
  const { groups, counts, waiting } = filterTasks(tasks(), allTasks)
  assert.deepEqual(waiting.map(t => t.agent.id), ['older', 'newer', 'unknown'])
  assert.deepEqual(counts, { all: 5, waiting: 3, working: 1, review: 1, other: 0 })
  assert.equal(groups.get('p1').length, 4)
  assert.equal(groups.get('p2')[0].host.id, 'remote')
  assert.equal(filterTasks(tasks(), { ...allTasks, project: 'p2' }).counts.all, 1)
})

test('host and CLI narrow counts, but selecting a status preserves sibling counts', () => {
  const { counts, groups, waiting } = filterTasks(tasks(), {
    ...allTasks, host: 'local', cli: 'Codex', state: 'working',
  })
  assert.deepEqual(counts, { all: 3, waiting: 2, working: 1, review: 0, other: 0 })
  assert.deepEqual(groups.get('p1').map(t => t.agent.id), ['active'])
  assert.deepEqual(waiting, [])
})

test('search matches paths and host names case-insensitively but ignores command arguments', () => {
  const matches = query => filterTasks(tasks(), { ...allTasks, query }).counts.all
  assert.equal(matches(' /OPT/ '), 1)
  assert.equal(matches('desktop'), 4)
  assert.equal(matches('hidden'), 0)
})

test('a disconnected host keeps its tasks without presenting cached prompts as live', () => {
  const offline = tasks({ local: { connected: true }, remote: { connected: false } })
  const { waiting, groups } = filterTasks(offline, allTasks)
  assert.equal(groups.get('p2')[0].disconnected, true)
  assert.equal(groups.get('p2')[0].state, 'other')
  assert.equal(waiting.length, 2)
  assert.deepEqual(filterTasks(tasks({}), allTasks).waiting, [])
})
