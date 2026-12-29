import assert from 'node:assert/strict'
import test from 'node:test'
import { acceptance, orderStage, projectOrders, projectOverview } from '../src/lib/projectOverview.ts'
import { allTasks, cliName, collectTasks, desktopTasks, filterTasks, phoneTasks, taskState, validFilters } from '../src/lib/overview.ts'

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

test('phone inbox shows the three oldest prompts, without duplicates or empty projects', () => {
  const list = tasks()
  list.push({ ...list[0], agent: { ...list[0].agent, id: 'another', waitingSince: 300 } })
  const { waiting, queue, remaining } = phoneTasks(list, allTasks)
  assert.equal(waiting.length, 4)
  assert.deepEqual(queue.map(t => t.agent.id), ['older', 'newer', 'another'])
  assert.deepEqual([...remaining.keys()], ['p1'])
  assert.deepEqual(remaining.get('p1').map(t => t.agent.id), ['unknown', 'active', 'review'])
})

test('filtered phone results keep all the selected prompts in their projects', () => {
  const { counts, queue, remaining } = phoneTasks(tasks(), { ...allTasks, state: 'waiting' })
  assert.equal(counts.working, 1)
  assert.equal(queue.length, 0)
  assert.deepEqual(remaining.get('p1').map(t => t.agent.id), ['unknown', 'newer'])
  assert.equal(remaining.get('p2')[0].agent.id, 'older')
})

test('desktop queue and project rows partition the filtered tasks without duplicates', () => {
  const { counts, waiting, remaining, selectedTask } = desktopTasks(tasks(), allTasks, 'older')
  assert.equal(selectedTask.agent.id, 'older')
  assert.deepEqual(waiting.map(t => t.agent.id), ['older', 'newer', 'unknown'])
  assert.deepEqual([...remaining.keys()], ['p1'])
  const ids = [...waiting, ...[...remaining.values()].flat()].map(t => t.agent.id)
  assert.equal(ids.length, counts.all)
  assert.equal(new Set(ids).size, counts.all)
})

test('desktop details cannot select a filtered-out task or show an offline prompt as live', () => {
  const live = desktopTasks(tasks(), { ...allTasks, project: 'p1' }, 'older')
  assert.equal(live.selectedTask, undefined)
  assert.equal(live.waiting[0].agent.id, 'newer')
  const offline = desktopTasks(tasks({}), allTasks, 'older')
  assert.equal(offline.waiting.length, 0)
  assert.equal(offline.selectedTask.disconnected, true)
  assert.equal(offline.selectedTask.state, 'other')
})

test('removing resources clears stale filters while keeping the visible search and status', () => {
  const filters = { ...allTasks, project: 'p2', host: 'remote', cli: 'Codex', query: 'Web', state: 'waiting' }
  const snapshot = { projects: [{ id: 'p2' }], servers: [{ id: 'remote' }] }
  assert.equal(validFilters(filters, snapshot, tasks({})), filters)
  const local = tasks().filter(t => t.host.id === 'local')
  const next = validFilters(filters, { projects: [{ id: 'p1' }], servers: [{ id: 'local' }] }, local)
  assert.deepEqual(next, { ...filters, project: '', host: '' })
  assert.equal(desktopTasks(local, next).waiting.length, 2)
  assert.deepEqual(validFilters(filters, snapshot, []), { ...filters, cli: '' })
})

test('project cards separate same names, empty projects and offline agents', () => {
  const projects = [{id:'p1',name:'Web'}, {id:'p2',name:'Web'}, {id:'empty',name:'Empty'}]
  const workspaces = [{projectId:'p1',name:'left'},{projectId:'p2',name:'right'},{projectId:'p2',name:'spare'}]
  const groups = [{id:'room',projectId:'p2',name:'Ops'}, {id:'orphan',projectId:'deleted'}]
  const data = projectOverview({projects,workspaces}, tasks({local:{connected:true}}), groups)
  assert.deepEqual(data.totals,{all:5,waiting:2,working:1,review:1,offline:1,other:0})
  assert.deepEqual(data.rows.map(r=>[r.workspaces,r.counts.all,r.groups.length]), [[1,4,0],[2,1,1],[0,0,0]])
  assert.equal(data.rows[1].counts.offline,1)
  assert.equal(data.rows[1].counts.waiting,0)
  assert(!data.rows[0].terms.includes('Ops'))
  assert(data.rows[1].terms.includes('Ops'))
  assert(!JSON.stringify(data.rows).includes('hidden'))
})

test('group task totals use counts independently of the 100-entry history and ignore outdated room links',()=>{
  const projects = [{id:'a'}, {id:'b'}]
  const groups = [{id:'x', projectId:'a'}, {id:'y',projectId:'b'}, {id:'z',projectId:'deleted'}]
  const statuses = ['draft','todo','queued','scheduling','scheduled','running','review','accepted','cancelled','failed']
  const counts = statuses.map(status=>({status, roomId:'x',projectId:'a',count:status==='accepted'?325:1}))
  counts.push({status:'review',roomId:'y',projectId:'b',count:4}, {status:'failed',roomId:'y',projectId:'a',count:9},
    {status:'failed',roomId:'z',projectId:'deleted',count:20})
  const data = projectOrders(counts,groups,projects)
  assert.deepEqual(data.totals,{all:338,pending:5,running:1,review:5,accepted:325,failed:1,cancelled:1})
  assert.equal(data.byProject.get('a').all,334)
  assert.equal(data.byProject.get('b').all,4)
})

test('dashboard and kanban share stages and exclude cancellations from the acceptance rate', () => {
  for (const status of ['draft','todo','queued','scheduling','scheduled']) assert.equal(orderStage(status), 'pending')
  for (const status of ['running','review','accepted','failed','cancelled']) assert.equal(orderStage(status), status)
  assert.equal(acceptance(), '–')
  assert.equal(acceptance({ all:0, cancelled:0, accepted:0 }), '–')
  assert.equal(acceptance({ all:4, cancelled:4, accepted:0 }), '–')
  assert.equal(acceptance({ all:5, cancelled:2, accepted:0 }), '0%')
  assert.equal(acceptance({ all:5, cancelled:2, accepted:2 }), '67%')
  assert.equal(acceptance({ all:5, cancelled:2, accepted:3 }), '100%')
})
