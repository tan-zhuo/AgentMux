// Optional Linux smoke test against a headless build. Only a private, read-only CLI double runs.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token }) => {
  const bin = home + '/.local/bin'
  const log = home + '/turns.jsonl'
  fs.writeFileSync(log, '')
  fs.writeFileSync(bin + '/codex', `#!/usr/bin/python3
import json, os, sys, time
assert sys.argv[1:] == ["exec", "-s", "read-only", "-"]
prompt = sys.stdin.read().splitlines()
assert prompt[0] == "ROOM_CHAT"
turn = json.loads(next(line for line in prompt if line.startswith("{")))
assert turn["readOnly"]
with open("turns.jsonl", "a") as log:
    print(json.dumps(turn), file=log)
answers = {"先验收什么？": "先验收库存不足。", "然后呢？": "再检查重复提交。", "第一项谁负责？": "第一项交给测试组。"}
if turn["question"].startswith("模拟离线"):
    if os.path.isfile("back-online"):
        print("服务已恢复 " + turn["question"])
        sys.exit(0)
    print("service offline", file=sys.stderr)
    sys.exit(1)
label, question = turn["question"].split(" · ")
if question == "先验收什么？":
    # Hold this reply until the UI has seen the running event.
    for _ in range(200):
        if os.path.exists(label + "-reply"):
            break
        time.sleep(0.05)
print(label + " · " + answers[question])
`, { mode: 0o700 })

  const host = await rpc('ServerService.AddLocal', '测试机')
  const project = await rpc('TreeService.SaveProject', { name: '商城' })
  const ws = await rpc('TreeService.SaveWorkspace', {
    name: '验收', projectId: project.id, serverId: host.id, remotePath: home, env: { PATH: bin },
  })
  const agent = await rpc('AgentService.Save', { workspaceId: ws.id, name: '质检', command: 'codex' })
  const other = await rpc('AgentService.Save', { workspaceId: ws.id, name: '接口', command: 'codex' })
  await rpc('OrchService.SaveRoomDirectory', {
    revision: 0, groups: [], departments: [], profiles: [{ agentId: agent.id, nickname: '小禾', avatar: '🦊' },
      { agentId: other.id, nickname: '阿岚' }],
  })
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })

  for (const phone of [false, true]) {
    // Separate clients on the same core also exercise independent first turns with existing history.
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(12000)
    const errors = [], calls = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => {
      if (r.url() === origin + '/api/call') calls.push(r.postDataJSON().name)
    })
    const count = method => calls.filter(name => name.endsWith('OrchService.' + method)).length
    const label = phone ? '手机端 · ' : '桌面端 · '
    const questions = ['先验收什么？', '然后呢？', '第一项谁负责？'].map(text => label + text)
    const answers = ['先验收库存不足。', '再检查重复提交。', '第一项交给测试组。'].map(text => label + text)
    const note = label + '本地备忘，明天同步。'
    const input = page.locator('.rw-box textarea')
    const enter = async () => {
      if (phone) await page.locator('.rw-channel').filter({ hasText: '全员工作群' }).click()
    }
    const send = page.locator('.rw-compose-bar .rw-primary')
    const modal = page.locator('.am-confirm')
    const bar = page.locator('.rw-continuation')
    const reply = i => page.locator('.rw-reply-message[data-status="done"]').filter({
      has: page.locator('.rw-result p').filter({ hasText: answers[i] }),
    })
    try {
      await page.addInitScript(value => localStorage.setItem('agentmux.token', value), token)
      await page.goto(origin)
      await enter()
      await input.fill('@小禾 ' + questions[0])
      await send.click()
      await modal.locator('button').first().click()
      await modal.waitFor({ state: 'hidden' })
      assert.equal(count('RoomChat'), 0)
      assert.ok((await input.inputValue()).includes(questions[0]))
      await send.click()
      await modal.locator('button').last().click()
      await page.locator('.rw-typing').waitFor()
      await page.locator('.rw-top .rw-expand').click()
      const roster = page.locator('.mx-room-details .rw-roster')
      const active = roster.locator('.rw-person-name').filter({ hasText: '小禾' }).locator('[data-live=true]')
      await active.waitFor()
      assert.match(await active.innerText(), /正在回复/)
      assert.equal(await roster.locator('.rw-person-name [data-live=true]').count(), 1)
      fs.writeFileSync(home + '/' + label.split(' · ')[0] + '-reply', '')
      await active.waitFor({ state: 'hidden' })
      await page.locator('.mx-detail-close').click()
      await reply(0).waitFor()
      await bar.waitFor()

      // A follow-up can omit the @. Clearing the pin must restore local-only posts.
      await input.fill(questions[1])
      await send.click()
      await reply(1).waitFor()
      await page.locator('.rw-post').filter({ hasText: questions[1] }).locator('.rw-chat-quote').click()
      assert(await reply(0).evaluate(el => document.activeElement === el))
      await page.locator('.rw-clear-reply').click()
      await bar.waitFor({ state: 'hidden' })
      await input.fill(note)
      await send.click()
      await page.locator('.rw-thread').getByText(note, { exact: true }).waitFor()
      assert.equal(count('RoomChat'), 2)
      assert.equal(count('RoomPost'), 1)

      // Branch from the first answer, bypassing both the newer answer and the group note.
      await page.reload()
      await enter()
      await reply(1).waitFor()
      if (!phone) await reply(0).hover()
      if (phone) await reply(0).locator('.rw-react-toggle').tap()
      await (phone ? page.locator('.rw-touch-commands') : reply(0)).locator('.rw-reply-action').click()
      await bar.waitFor()
      await input.fill(questions[2])
      await send.click()
      await modal.locator('button').last().click()
      await reply(2).waitFor()
      await input.fill('/status')
      await send.click()
      await page.locator('.rw-summary-head').waitFor()
      await page.locator('.rw-tabs button').first().click()
      await bar.waitFor()
      assert.equal(count('RoomChat'), 3)

      // A leading @ switches recipients and requires separate approval.
      const offline = '模拟离线 ' + label
      await input.fill('@阿岚 ' + offline)
      await bar.waitFor({ state: 'hidden' })
      await page.locator('.rw-as-task').click()
      await page.locator('.rw-step').waitFor()
      await page.locator('.rw-sheet-title button').click()
      await send.click()
      await modal.getByText(/阿岚/).first().waitFor()
      assert.equal(count('RoomChat'), 3)
      await modal.locator('button').last().click()
      await page.locator('.rw-reply-message[data-status="failed"]').last().waitFor()
      await page.locator('.rw-post').filter({ hasText: offline.trim() }).locator('.rw-receipt .rw-link').waitFor()
      assert.equal(await page.locator('.rw-typing').count(), 0)
      await page.reload()
      await enter()
      for (const i of [0, 1, 2]) await reply(i).waitFor()
      assert.equal(count('RoomChat'), 4)
      assert.equal(count('TeamStart') + count('TeamSubmit'), 0)
      assert.deepEqual(errors, [])

      const prompts = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line))
      const switched = prompts.find(t => t.question === offline.trim())
      assert(switched && !switched.thread)
      const turns = prompts.filter(t => t.question.startsWith(label))
      assert.deepEqual(turns.map(t => t.question), questions)
      assert.deepEqual(turns[0].thread ?? [], [])
      const firstTurn = [{ question: questions[0], answer: answers[0] }]
      assert.deepEqual(turns[1].thread, firstTurn)
      assert.deepEqual(turns[2].thread, firstTurn)
      assert(!JSON.stringify(prompts).includes(note))
      const messages = await rpc('OrchService.RoomMessages', 'all', 0)
      const runs = await Promise.all(questions.map(question =>
        rpc('OrchService.TeamGet', messages.find(m => m.text === question).runId)))
      assert(runs.every(r => r.chat && r.status === 'accepted' && r.tasks[0].readOnly))
      assert(!runs[0].replyTo)
      for (const run of runs.slice(1)) {
        assert.equal(run.replyTo.runId, runs[0].id)
        assert.equal(run.replyTo.agentId, agent.id)
        assert.equal(run.replyTo.attempt, runs[0].tasks[0].attempt)
      }
      const last = await rpc('OrchService.TeamGet', messages.find(m => m.text === offline.trim()).runId)
      assert.equal(last.status, 'failed')
      assert.equal(last.tasks[0].agentId, other.id)
      assert(!last.replyTo)
      const retry = page.locator('.rw-post').filter({ hasText: offline.trim() }).locator('.rw-retry')
      await retry.click()
      await modal.locator('button').first().click()
      assert.equal(count('TeamRetry'), 0)
      fs.writeFileSync(home + '/back-online', 'ok')
      await retry.click()
      await modal.locator('button').last().click()
      const recovered = page.locator('.rw-reply-message[data-status="done"]').filter({ hasText: '服务已恢复 ' + offline.trim() })
      await recovered.waitFor()
      await retry.waitFor({ state: 'hidden' })
      assert.equal(count('TeamRetry'), 1)
      assert.equal((await rpc('OrchService.TeamRuns')).length, 0)
      if (phone) await recovered.locator('.rw-react-toggle').tap()
      await (phone ? page.locator('.rw-touch-commands') : recovered).locator('.rw-reply-action').click()
      await bar.getByText(/服务已恢复/).waitFor()
      await input.press('Escape')
      await bar.waitFor({ state: 'hidden' })
      fs.unlinkSync(home + '/back-online')
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone' : 'desktop', 'chat, continuation, local note, branch, status, switch, failure, reload and retry')
    } catch (e) {
      console.error(errors, calls.slice(-10), (await page.locator('body').innerText()).slice(-650))
      throw e
    } finally { await page.close() }
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
