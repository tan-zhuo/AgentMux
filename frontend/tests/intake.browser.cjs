// One employee in two rooms. The private CLI records calls so a receipt,
// a page reload or a PM's suggestion cannot pass as execution.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { setTimeout: wait } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, origin, token, home }) => {
  const server = await rpc('ServerService.AddLocal', '研发机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const bin = home + '/.local/bin'
  const workspace = await rpc('TreeService.SaveWorkspace', {
    name: '商城应用', projectId: project.id, serverId: server.id, remotePath: home, env: { PATH: bin },
  })
  const advice = '建议先留一小时核对接口，再和前端联调。测试环境现在可用吗？'
  fs.writeFileSync(bin + '/codex', `#!/usr/bin/python3
import json, sys
assert sys.argv[1:] == ['exec', '-s', 'read-only', '-']
assert sys.stdin.readline().strip() == 'ROOM_PM_ADVICE'
request = json.loads(sys.stdin.read().splitlines()[-1])
with open('pm.calls', 'a') as log:
    print(json.dumps(request), file=log)
print("${advice}")
`, { mode: 0o700 })
  fs.writeFileSync(bin + '/claude', '#!/bin/sh\necho started >> worker.calls\nexit 8\n', { mode: 0o700 })
  const pmCalls = () => fs.existsSync(home + '/pm.calls')
    ? fs.readFileSync(home + '/pm.calls', 'utf8').trim().split('\n').map(s => JSON.parse(s)) : []
  const team = [
    ['阿岚', '后端工程师', 'claude'], ['小禾', '项目经理', 'codex'], ['青柠', '前端工程师', 'claude'],
  ]
  const members = await rpc('OrchService.RoomHireBatch', team.map(([nickname, title, command]) => ({
    nickname, title, command, revision: 0, workspaceId: workspace.id, roomId: 'all',
  })))
  const directory = await rpc('OrchService.RoomDirectory')
  const groups = ['星图商城 · 研发群', '移动端 · 体验优化群'].map(name => ({
    id: randomUUID(), name, topic: '接口联调与发布排期', memberIds: members.map(m => m.id), leaderId: members[2].id,
  }))
  await rpc('OrchService.SaveRoomDirectory', { ...directory, groups })
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  for (const [index, room] of groups.entries()) {
    const phone = index === 1
    const todo = phone ? '整理地址校验的边界用例。' : '整理下单接口的异常用例。'
    const goal = phone ? '和前端核对地址校验接口，安排一次联调。' : '核对库存不足时的返回值，和前端约一下联调。'
    const page = await browser.newPage({
      viewport: phone ? { width: 402, height: 874 } : { width: 1440, height: 950 },
      isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1.25, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const $ = s => page.locator(s)
    const shot = async label => {
      if (!process.env.SHOTS) return
      await page.mouse.move(1, 1)
      await page.evaluate(() => document.fonts.ready)
      await wait(420)
      await page.screenshot({ animations: 'disabled', path: process.env.SHOTS + '/' +
        (phone ? 'phone-' : 'desktop-') + 'intake-' + label + '.png' })
    }
    const receipts = $('.rw-intake-message[data-event=received]')
    const pmReceipt = receipts.filter({ hasText: '@小禾' })
    const task = $('.rw-agenda-list .rw-agenda-item').filter({ hasText: goal })
    const inbox = () => rpc('OrchService.TeamInbox', room.id)
    const messages = () => $('.rw-tabs button').first().click()
    async function openRoom() {
      if (phone) await $('.mx-back').click()
      await $('.rw-channel').filter({ hasText: room.name }).click()
      await $('.rw-name h1').filter({ hasText: room.name }).waitFor()
    }
    async function submit(route, text) {
      await $('.rw-box textarea').fill('@阿岚 ' + text)
      await $('.rw-as-task').click()
      await $('.rw-intake [data-route=' + route + ']').click()
      if (route === 'pm') {
        const select = $('.rw-intake select')
        assert.equal(await select.inputValue(), members[1].id, 'PM should precede the group leader')
        assert.equal(await select.locator('option').count(), 2, 'exclude assignees from PM list')
        await shot('choice')
      }
      await $('.rw-actions .rw-primary').click()
      await receipts.filter({ hasText: route === 'pm' ? '@小禾' : '待办' }).waitFor()
    }
    async function approve(method) {
      const done = page.waitForResponse(res => res.url().endsWith('/api/call') &&
        res.request().postDataJSON().name.endsWith('.' + method))
      await $('.am-confirm button').last().click()
      const response = await done
      assert(response.ok(), await response.text())
      await $('.am-confirm').waitFor({ state: 'hidden' })
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
      await page.goto(origin)
      await openRoom()
      await submit('todo', todo)
      await submit('pm', goal)
      assert.equal(await receipts.count(), 2)
      assert.equal(await receipts.locator('.rw-agent-mark').count(), 0)
      assert.equal(await receipts.filter({ hasText: '自动回执' }).count(), 2)
      assert.equal(pmCalls().length, index)
      assert(!fs.existsSync(home + '/worker.calls'))
      const pending = await inbox()
      assert.equal(pending.length, 2)
      assert.equal(pending.find(r => r.goal === todo).status, 'todo')
      const request = pending.find(r => r.goal === goal)
      assert.equal(request.status, 'scheduling')
      assert.equal(request.intake.pmId, members[1].id)
      await page.reload()
      await openRoom()
      await pmReceipt.waitFor()
      assert.equal(await pmReceipt.getAttribute('data-run-id'), request.id)
      await pmReceipt.locator('.rw-intake-open').click()
      await task.waitFor()
      await shot('agenda')
      await task.locator('.rw-agenda-advice').click()
      await $('.am-confirm button').first().click()
      await $('.am-confirm').waitFor({ state: 'hidden' })
      assert.equal(pmCalls().length, index, 'dismissing the confirmation must not call the PM')
      await task.locator('.rw-agenda-advice').click()
      await approve('TeamPMAdvice')
      assert.equal(pmCalls().length, index + 1)
      assert.equal(pmCalls()[index].goal, goal)
      assert.equal(pmCalls()[index].otherRequestsForYouInThisRoom, 0)
      const work = pmCalls()[index].workerLoadCounts['1']
      assert.equal(work.load, index+1, 'all other orders across both groups')
      assert.equal(work.stepsTotalHere, 1, 'only the local todo contributes to progress')
      assert(!JSON.stringify(pmCalls()[index]).includes(todo))
      assert.equal((await rpc('OrchService.TeamGet', request.id)).status, 'scheduling')
      await messages()
      const suggestion = $('.rw-intake-message[data-event=advice]').filter({ hasText: advice })
      await suggestion.waitFor()
      assert.equal(await suggestion.getAttribute('data-run-id'), request.id)
      await shot('advice')
      await suggestion.locator('.rw-intake-open').click()
      await task.locator('.rw-agenda-time').click()
      await task.locator('input[type=datetime-local]').waitFor()
      await task.locator('.rw-agenda-edit .rw-primary').click()
      await approve('TeamSchedule')
      await task.locator('[data-status=scheduled]').waitFor()
      const arranged = (await inbox()).find(r => r.id === request.id)
      assert(arranged.intake.dueAtMs > Date.now())
      await messages()
      const schedule = $('.rw-intake-message[data-event=scheduled]')
      await schedule.waitFor()
      assert(!(await receipts.filter({ hasText: '@小禾' }).locator('.rw-intake-open').count()))
      await shot('scheduled')
      await schedule.locator('.rw-intake-open').click()
      await task.locator('.rw-agenda-cancel').click()
      await approve('TeamSchedule')
      assert.deepEqual((await inbox()).map(r => r.goal), [todo])
      await messages()
      await $('.rw-intake-message[data-event=cancelled]').filter({ hasText: goal }).waitFor()
      assert(!fs.existsSync(home + '/worker.calls'))
      await receipts.filter({ hasText: '待办' }).locator('.rw-headshot').click()
      const summary = $('.emp-agenda .emp-row')
      await summary.nth(index).waitFor()
      assert.equal(await summary.count(), index + 1)
      assert(!(await $('.emp-agenda').innerText()).includes(todo))
      if (phone) await shot('workload')
      await summary.filter({ hasText: groups[0].name }).click()
      await $('.rw-name h1').filter({ hasText: groups[0].name }).waitFor()
      await $('.rw-agenda-item').filter({ hasText: '整理下单接口' }).waitFor()
      await page.setViewportSize({ width: 320, height: 650 })
      assert(await $('.rw-main').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone' : 'desktop', 'todo, PM receipt, reload, consent, suggestion, schedule, withdrawal and workload navigation')
    } finally { await page.close() }
  }
}).catch(e => { console.error(e); process.exitCode = 1 })
