// Real headless core and isolated storage. The private CLI only records
// inputs and returns scripted evidence. No vendor, network or deployment.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token }) => {
  const bin = home + '/.local/bin'
  const host = await rpc('ServerService.AddLocal', '研发机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const profiles = []
  for (const [nickname, title] of [
    ['小满', '产品经理'], ['小禾', '项目经理'], ['林川', '技术经理'], ['阿岚', '后端工程师'],
    ['青柠', '前端工程师'], ['星野', '测试工程师'], ['墨竹', '安全工程师'], ['南风', '运维工程师'],
  ]) {
    const path = home + '/work-' + profiles.length
    fs.mkdirSync(path)
    const ws = await rpc('TreeService.SaveWorkspace', { name: title, projectId: project.id,
      serverId: host.id, remotePath: path, env: { PATH: bin } })
    const member = await rpc('AgentService.Save', { name: nickname, command: 'codex', workspaceId: ws.id })
    profiles.push({ agentId: member.id, nickname, title })
  }
  const groups = ['星图商城 · 订单研发组', '星图商城 · 移动端项目组'].map(name => ({
    id: randomUUID(), name, topic: '体验优化与交付验收', leaderId: profiles[1].agentId, memberIds: profiles.map(p => p.agentId),
  }))
  await rpc('OrchService.SaveRoomDirectory', { revision: 0, profiles, departments: [], groups })
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  const owners = [0, 1, 2, 3, 4, 5, 2, 5, 6, 7, 0, 1]
  const dependencies = [[], [1], [1, 2], [3], [3], [1, 3], [3, 4, 5, 6], [4, 5, 6, 7],
    [3, 4, 5, 7], [3, 4, 5, 7], [1, 8, 9, 10], [2, 7, 8, 9, 10, 11]]
  const reports = [
    'AC-1 库存不足时必须保留收货地址，并显示可购买数量。',
    '前后端按契约分工，测试同步设计用例，接口评审后再联调。具体工期待确认。',
    '下单接口 v2 返回 409 和可购买数量，客户端保留已填写的地址。',
    '订单服务的响应样例已交付，单测覆盖库存不足和重复提交。',
    '前端只更新数量，收货地址保留。请测试从确认页提交订单。',
    'TC-01 对应 AC-1，购买量大于库存时检查地址和数量提示。',
    '已对照接口 v2 核查两端字段和 TC-01，允许进入联调。',
    'TC-01 回归通过，接口返回 409，地址与提交前一致。',
    '权限边界与日志脱敏清单已复核，未见阻断项。',
    '已核对监控告警、回滚条件和负责人，仅完成上线准备，未部署。',
    '已核对 AC-1 对应的测试及检查记录，满足业务验收标准。',
    '验收证据齐全，已汇总交付清单。上线仍需人工审批。',
  ]
  fs.writeFileSync(bin + '/codex', `#!/usr/bin/python3
import json, os, sys
assert sys.argv[1:] == ['exec', '-s', 'read-only', '-']
lines = sys.stdin.read().splitlines()
assert lines[0] == 'TEAM_TASK'
d = json.loads(next(line for line in lines if line.startswith('{')))
step = d['task']
assert d['readOnly'] and d['workflow']['review'] == (step >= 7)
assert '禁止部署' in d['workflow']['standards']
assert os.path.basename(os.getcwd()) == 'work-' + str(${JSON.stringify(owners)}[step - 1])
reports = ${JSON.stringify(reports)}
inputs = d['dependencyReports'] or []
assert [r['Number'] for r in inputs] == ${JSON.stringify(dependencies)}[step - 1]
for r in inputs:
    assert reports[r['Number'] - 1] in r['Report']
if step == 10:
    assert '不得部署' in d['assignment']
with open('../work.log', 'a') as log:
    print(json.dumps([d['goal'], step]), file=log)
print(reports[step - 1])
if step >= 7:
    print('[PASS]')
`, { mode: 0o700 })
  const log = home + '/work.log'
  const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(s => JSON.parse(s)) : []
  for (const [index, group] of groups.entries()) {
    const phone = !!index
    const goal = (phone ? '移动端' : '订单页') + '库存不足时保留收货地址，请核对研发交付和验收证据，暂不发布。'
    const page = await browser.newPage({ viewport: phone ? { width: 402, height: 874 } : { width: 1440, height: 950 },
      deviceScaleFactor: phone ? 2 : 1.25, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' })
    const $ = selector => page.locator(selector)
    const errors = []
    page.setDefaultTimeout(18000)
    page.on('pageerror', error => errors.push(error.message))
    async function shot(label) {
      if (!process.env.SHOTS) return
      await page.mouse.move(1, 1)
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(400)
      await page.screenshot({ animations: 'disabled', path: process.env.SHOTS + '/' +
        (phone ? 'phone-' : 'desktop-') + 'enterprise-' + label + '.png' })
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
      await page.goto(origin)
      if (phone) await $('.mx-back').click()
      await $('.rw-channel').filter({ hasText: group.name }).click()
      await $('.rw-name h1').filter({ hasText: group.name }).waitFor()
      await $('.rw-workflow').click()
      await $('.wc-node[data-number="6"]').waitFor()
      const select = $('.wf-template select')
      assert.equal(await select.inputValue(), 'delivery')
      await select.selectOption('enterprise')
      await $('.wc-node[data-number="12"]').waitFor()
      assert.equal(await $('.wc-node').count(), 12)
      assert.equal(await $('.wc-node-who[data-invalid=true]').count(), 0)
      await $('.wf-goal').fill(goal)
      await shot('workflow')
      await $('.wf-next').click()
      await $('.wf-start').waitFor()
      assert.equal(await $('.wf-preview .wf-item').count(), 12)
      assert.equal(await $('.wf-preview .wf-badge').count(), 6)
      assert.equal(await $('.wf-write').count(), 0)
      assert.equal(await $('.rw-intake [data-route=queue]').getAttribute('aria-pressed'), 'true')
      assert.equal(calls().length, 12 * index)
      await shot('approval')
      await $('.wf-start').click()
      await $('.wc-workspace').waitFor({ state: 'hidden' })
      await $('.rw-run-top [data-status=review]').waitFor({ timeout: 30000 })
      const receipt = $('.rw-intake-message[data-event=received]')
      assert.equal(await receipt.count(), 1)
      const run = await rpc('OrchService.TeamGet', await receipt.getAttribute('data-run-id'))
      assert.equal(run.roomId, group.id)
      assert.equal(run.status, 'review')
      assert.equal(run.workflow.maxRepairs, 3)
      assert.deepEqual(run.tasks.map(t => t.agentId), owners.map(i => profiles[i].agentId))
      assert.deepEqual(run.tasks.map(t => t.dependsOn || []), dependencies)
      assert.deepEqual(run.workflow.steps.slice(6, 9).map(s => s.repairTo), [[4, 5, 6], [4, 5], [4, 5]])
      assert.ok(run.tasks.every(t => t.readOnly && t.status === 'done' && t.attempt === 1))
      assert.ok(run.tasks.slice(6).every((t, i) => t.result.includes(reports[i + 6]) && t.result.endsWith('[PASS]')))
      assert.equal(await $('.rw-stage [data-passed=true]').count(), 6)
      assert.match(await $('.rw-reply-message').filter({ has: $('.rw-stage[data-stage="12"]') }).innerText(), /上线仍需人工审批/)
      const order = calls().filter(([g]) => g === goal).map(([, step]) => step)
      assert.deepEqual([...order].sort((a, b) => a - b), owners.map((_, i) => i + 1))
      for (const [i, refs] of dependencies.entries()) {
        for (const ref of refs) assert(order.indexOf(ref) < order.indexOf(i + 1))
      }
      for (const i of profiles.keys()) assert.deepEqual(fs.readdirSync(home + '/work-' + i), [])
      assert.deepEqual(errors, [])
      await shot('handover')
      console.log('PASS', phone ? 'phone' : 'desktop', '8 owners, 12 read-only steps, 6 gates, PM handover, no deployment')
    } catch (error) {
      console.error(errors, calls(), (await $('body').innerText()).slice(-1024))
      await shot('failure')
      throw error
    } finally { await page.close() }
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
