// Linux: node frontend/tests/continuity.browser.cjs /path/to/headless-agentmux
// All clients use a temporary --serve profile. Neither CLI double can touch a real project.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token, restart }) => {
  const bin = home + '/.local/bin'
  const events = () => fs.existsSync(home + '/events') ? fs.readFileSync(home + '/events', 'utf8').trim().split('\n') : []
  const allow = name => fs.writeFileSync(home + '/' + name, '')
  async function waitFor(label, check) {
    for (let i = 0; i < 240; i++) {
      if (await check()) return
      await delay(50)
    }
    assert.fail(label + ' timed out after ' + events().join(', '))
  }
  const errors = []
  async function login(phone = false) {
    // A new context per login. No inherited token, browser storage or service worker.
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(15000)
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(origin)
    await page.locator('.ph-lock input[type=password]').fill(token)
    await page.locator('.ph-lock .ph-primary').click()
    if (phone) await page.locator('.rw-channel').filter({ hasText: '全员工作群' }).click()
    await page.locator('.rw-box textarea').waitFor()
    return page
  }

  const denied = await fetch(origin + '/api/call', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'OrchService.RoomMessages', args: ['all', 0] }),
  })
  assert.equal(denied.status, 401)
  const serverId = (await rpc('ServerService.AddLocal', '研发机')).id
  const projectId = (await rpc('TreeService.SaveProject', { name: '星图商城' })).id
  const workspaceId = (await rpc('TreeService.SaveWorkspace', {
    name: '订单服务', projectId, serverId, remotePath: home, env: { PATH: bin },
  })).id
  const profiles = []
  for (const [command, nickname] of [['codex', '小禾'], ['claude', '阿岚']]) {
    const agent = await rpc('AgentService.Save', { workspaceId, name: nickname, command })
    profiles.push({ agentId: agent.id, nickname })
    fs.writeFileSync(bin + '/' + command, `#!/usr/bin/python3
import json, os, sys, time
phase = sys.stdin.readline().strip()
msg = next(json.loads(s) for s in sys.stdin if s.startswith('{'))
cli = os.path.basename(sys.argv[0])
assert msg['readOnly'] and ('read-only' in sys.argv or 'plan' in sys.argv)
with open('events','a') as f: print(phase,cli,file=f)
def pause(name):
    for _ in range(400):
        if os.path.isfile('stop-' + name): sys.exit(0)
        if os.path.isfile(name): return
        time.sleep(.05)
    sys.exit(1)
if phase == 'ROOM_CHAT':
    pause('reply')
    print('库存服务正常。')
elif phase == 'TEAM_TASK':
    if cli == 'codex': print('库存不足时返回 409。')
    else:
        assert '409' in msg['dependencyReports'][0]['Report']
        print('已复核缺货提示。')
elif phase == 'HANDOFF_RESTATE':
    assert '409' in msg['report']
    print(json.dumps(dict(ref=msg['ref'], kind='restate', text='收到 409 时提示库存不足。')))
elif phase == 'HANDOFF_CHECK':
    assert msg['history'][-1]['kind'] == 'restate'
    if not os.path.isfile('retry'): pause(msg['goal'])
    print(json.dumps(dict(ref=msg['ref'], kind='confirm', text='确认，缺货时停止提交。')))
else: raise Exception(phase)
`, { mode: 0o700 })
  }
  const dir = await rpc('OrchService.SaveRoomDirectory', { revision: 0, groups: [], departments: [], profiles })
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  const messages = () => rpc('OrchService.RoomMessages', 'all', 0)
  const get = id => rpc('OrchService.TeamGet', id)

  // Leave while a reply is in flight. The coordinator completes it without any tab open.
  const desktop = await login()
  await desktop.locator('.rw-box textarea').fill('@小禾 库存服务状态如何？')
  await desktop.locator('.rw-compose-bar .rw-primary').click()
  await desktop.locator('.am-confirm button').last().click()
  await desktop.locator('.rw-typing').waitFor()
  await waitFor('chat started', () => events().includes('ROOM_CHAT codex'))
  await desktop.close()
  assert.equal(browser.contexts().length, 0)
  allow('reply')
  const chat = (await messages())[0].runId
  await waitFor('chat complete', async () => (await get(chat)).status === 'accepted')
  const phone = await login(true)
  await phone.locator('.rw-reply-message[data-status=done] .rw-result p').filter({ hasText: '库存服务正常。' }).waitFor()

  // Wait until a public handoff is on disk and the upstream CLI is waiting to confirm.
  async function start(goal) {
    const assignments = [
      { instruction: '核对缺货响应', readOnly: true, dependsOn: [] },
      { instruction: '检查提示文案', readOnly: true, dependsOn: [1] },
    ]
    const draft = await rpc('OrchService.TeamPlan', {
      roomId: 'all', directoryRevision: dir.revision, mode: 'parallel', planner: 'manual', goal, assignments,
      members: profiles.map(({ agentId }, i) => ({ agentId, role: i ? '前端' : '后端', workspaceId, projectId, serverId })),
      workflow: { name: '订单接口联调', rules: '核对缺货错误码', steps: [
        { name: '后端' }, { name: '前端', handoffs: [{ from: 1, mode: 'confirm', rounds: 2 }] },
      ] },
    })
    const previous = events().length
    await rpc('OrchService.TeamStart', draft.id, draft.revision, assignments)
    await waitFor('confirmation', () => events().slice(previous).includes('HANDOFF_CHECK codex'))
    const live = await get(draft.id)
    assert.equal(live.tasks[1].activeStep, 1)
    assert.equal(live.tasks[1].dialogue[0].kind, 'restate')
    return live
  }
  const flow = await start('联调库存')
  await phone.locator('.rw-dialogue[data-kind=restate]').waitFor()
  await phone.close()
  assert.equal(browser.contexts().length, 0)
  allow(flow.goal)
  await waitFor('workflow complete', async () => (await get(flow.id)).status === 'review')
  const finished = await get(flow.id)
  assert.deepEqual(finished.tasks[1].dialogue.map(d => d.kind), ['restate', 'confirm'])
  assert.equal(finished.tasks[1].result, '已复核缺货提示。')

  // Kill only the private server. An in-flight CLI may still exist on another machine.
  const active = await start('复查库存')
  const calls = events()
  await restart('SIGKILL')
  allow('stop-' + active.goal)
  const cancelled = await get(active.id)
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.tasks[0].status, 'done')
  assert.equal(cancelled.tasks[1].error, 'team: interrupted')
  assert.deepEqual(cancelled.tasks[1].dialogue, active.tasks[1].dialogue)
  assert(!cancelled.tasks[1].activeStep)
  await restart()
  assert.deepEqual(await get(active.id), cancelled)
  assert.deepEqual(await get(flow.id), finished)
  const fresh = await login()
  await fresh.getByText('库存服务正常。', { exact: true }).waitFor()
  await fresh.getByText('已复核缺货提示。', { exact: true }).waitFor()
  await fresh.locator('.rw-dialogue[data-kind=confirm]').waitFor()
  await fresh.locator('.rw-outcome[data-status=cancelled]').filter({ hasText: '请先检查工作区和远端进程' }).waitFor()
  if (process.env.SHOTS) {
    await fresh.screenshot({ animations: 'disabled', path: process.env.SHOTS + '/continuity-interrupted.png' })
  }
  await assert.rejects(rpc('OrchService.TeamRetry', active.id, active.revision, 2, ''), /team changed/)
  assert.deepEqual(events(), calls)
  allow('retry')
  await rpc('OrchService.TeamRetry', active.id, cancelled.revision, 2, '确认上次执行已停止')
  await waitFor('manual retry', async () => (await get(active.id)).status === 'review')
  const resumed = await get(active.id)
  assert.deepEqual(resumed.tasks[0], cancelled.tasks[0])
  assert.equal(resumed.tasks[1].attempt, 2)
  assert.deepEqual(resumed.tasks[1].previous[0].dialogue, active.tasks[1].dialogue)
  assert.deepEqual(events().slice(calls.length), ['HANDOFF_RESTATE claude', 'HANDOFF_CHECK codex', 'TEAM_TASK claude'])
  assert.deepEqual((await messages()).map(m => m.runId), [chat, flow.id, active.id])
  assert.deepEqual(errors, [])
  await fresh.close()
  console.log('PASS: fresh logins, offline chat and workflow, restart checkpoints, explicit retry only')
}).catch(err => { console.error(err); process.exitCode = 1 })
