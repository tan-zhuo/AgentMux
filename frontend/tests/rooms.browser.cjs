// Linux integration test with real storage and disposable CLI doubles. No vendor credentials.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token }) => {
  const host = await rpc('ServerService.AddLocal', '研发机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const departments = ['项目管理', '产品研发'].map(name => ({ name, id: randomUUID() }))
  const profiles = []
  const bin = home + '/.local/bin'
  for (const [cli, nickname, title, duty, name, report] of [
    ['codex', '小禾', 'Leader', '核对范围，汇总进度和风险', '项目规划', '已核对两份报告。建议先联调库存不足的场景，再验收提交订单。'],
    ['claude', '阿岚', '后端工程师', '设计接口与数据模型', '订单服务', '订单接口已梳理，库存不足时返回可购买数量。重复提交沿用同一订单号。'],
    ['gemini', '青柠', '产品设计师', '梳理界面流程和异常交互', '移动端', '确认页保留地址、商品与金额。库存不足时给出可选数量，保留已填写的地址。'],
  ]) {
    const path = home + '/' + cli
    fs.mkdirSync(path)
    fs.writeFileSync(bin + '/' + cli, '#!/usr/bin/python3\nimport sys\nopen("prompt", "w").write(sys.stdin.read())\nprint("' + report + '")\n', { mode: 0o700 })
    const ws = await rpc('TreeService.SaveWorkspace', { name, serverId: host.id, projectId: project.id, remotePath: path, env: { PATH: bin } })
    const agent = await rpc('AgentService.Save', { name, workspaceId: ws.id, command: cli })
    profiles.push({ agentId: agent.id, nickname, title, duty, managerId: profiles[0]?.agentId || '',
      departmentId: departments[profiles.length ? 1 : 0].id, skillIds: [], memoryIds: [] })
  }
  // Explicitly offline embeddings. Chosen text must still reach only its owner.
  await rpc('LLMService.SaveConfig', { baseUrl: origin, embedModel: 'offline' })
  const skill = await rpc('SkillService.Create', {
    name: '风险复核', trigger: '梳理购物流程的改动和上线风险，准备项目验收时使用。', scope: 'project', projectIds: [project.id], steps: [{ description: '区分上线阻塞项和一般建议' }],
  })
  const saved = await rpc('MemoryService.Add', { scope: 'agent', kind: 'agent_event', agentId: profiles[1].agentId,
    title: '联调约定', body: '预发布环境按订单编号查日志' })
  assert(saved.embedError)
  profiles[0].skillIds.push(skill.id)
  profiles[1].memoryIds.push(saved.memory.id)
  await rpc('OrchService.SaveRoomDirectory', { revision: 0, groups: [], departments, profiles })
  const name = '下单体验优化'
  const goal = '梳理移动端下单流程，两位同事分别看接口和交互，最后请小禾汇总风险。'
  for (const phone of [false, true]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(7000)
    const errors = [], calls = []
    page.on('pageerror', err => errors.push(err.message))
    page.on('request', req => { if (req.url().endsWith('/api/call')) calls.push(req.postDataJSON()) })
    const launches = () => calls.filter(c => /\.(TeamStart|TeamSubmit)$/.test(c.name))
    const $ = s => page.locator(s)
    const note = $('.rw-box textarea')
    const send = $('.rw-compose-bar .rw-primary')
    const shot = async label => {
      if (!process.env.SHOTS) return
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: process.env.SHOTS + '/' + (phone ? 'phone-' : 'desktop-') + label + '.png' })
    }
    async function group() {
      if (!phone) await $('.rw-name').click()
      await $(phone ? '.rw-links .rw-channel' : '.rw-dialog .rw-channel').filter({ hasText: name }).click()
      await $('.rw-name h1').filter({ hasText: name }).waitFor()
    }
    try {
      await page.addInitScript(value => localStorage.setItem('agentmux.token', value), token)
      await page.goto(origin)
      if (phone) {
        await $('.rw-channel').filter({ hasText: '全员工作群' }).click()
        await $('.rw-post').waitFor()
      } else await $('.rw-activity-row').nth(2).waitFor()
      if (!phone) {
        await note.fill('本周先看下单体验，把产品、接口和风险放在同一个群里跟进。')
        await send.click()
        await $('.rw-post').waitFor()
        assert.equal((await rpc('OrchService.TeamRuns') || []).length, 0)
      }
      // The explicit @ picker filters independently of the message draft.
      // Selecting a member must not send or dispatch anything.
      const draft = '明天联调前先核对库存'
      const sends = () => calls.filter(c => /\.(RoomChat|RoomPost|TeamStart|TeamSubmit)$/.test(c.name))
      const before = sends().length
      await note.fill(draft)
      await $('.rw-compose-bar .rw-mention-toggle').click()
      const search = $('.rw-picker [role=combobox]')
      await search.fill('产品研发')
      const options = $('.rw-picker [role=option]')
      assert.equal(await options.count(), 2)
      const second = await options.nth(1).locator('strong').innerText()
      await search.press('ArrowDown')
      await search.press('Enter')
      const picked = $('.rw-picks button').first()
      await picked.waitFor()
      assert.ok((await picked.innerText()).includes('@' + second))
      assert.equal(await note.inputValue(), draft)
      assert.equal(sends().length, before)
      await picked.click()
      await note.fill('@')
      await $('.rw-option').nth(2).waitFor()
      await shot('all')
      await $('.rw-option').filter({ hasText: '小禾' }).click()
      await $('.rw-picks button').first().click()
      if (phone) {
        await $('.mx-back').click()
        await group()
      } else {
        await $('.rw-top .mx-create').click()
        await $('.rd-fields input').fill(name)
        await $('.rd-fields textarea').fill('星图商城 · 接口、交互与上线风险')
        for (const box of await $('.rd-choice input[type=checkbox]').all()) await box.check()
        await $('.rd-choice').filter({ hasText: '小禾' }).locator('.rd-star').click()
        await shot('group')
        await $('.rd-footer button').last().click()
        await $('.rw-name h1').filter({ hasText: name }).waitFor()
      }
      await $('.rw-compose-bar .rw-lead').first().click()
      await $('.rw-picks button').filter({ hasText: '小禾' }).waitFor()
      await $('.rw-picks button').last().click()
      assert.equal(await $('.rw-picks button').count(), 3)
      await note.fill(goal)
      await send.click()
      const steps = $('.rw-step')
      for (let i = 0; i < 2; i++) await $('.rw-step-top button[aria-label="下移 小禾"]').click()
      for (const [who, instruction] of [['青柠', '梳理确认页和异常提示'], ['阿岚', '核对订单接口与重复提交'], ['小禾', '读两份报告后给出验收顺序']]) {
        await steps.filter({ has: $('.rw-step-top').filter({ hasText: who }) }).locator('textarea').fill(instruction)
      }
      for (const input of await steps.last().locator('.rw-depends input').all()) await input.check()
      assert.deepEqual(await $('.rw-step select').evaluateAll(list => list.map(e => e.value)), ['read','read','read'])
      const submit = $('.rw-actions .rw-primary')
      if (!phone) {
        await submit.click()
        await $('.am-confirm button').last().click()
        await submit.filter({ hasText: '确认分工并执行' }).waitFor()
      }
      assert.equal(launches().length, 0)
      await shot('arrange')
      if (phone) await $('.rw-sheet-title button').click()
      else await submit.click()
      await $('.rw-run-top [data-status=review]').waitFor({ timeout: 15000 })
      assert.equal(await $('.rw-result p').count(), 3)
      if (!phone) {
        assert.deepEqual(launches()[0].args[2].map(a => a.dependsOn || []), [[], [], [1,2]])
        const prompt = fs.readFileSync(home + '/codex/prompt', 'utf8')
        assert.match(prompt, /可购买数量/)
        assert.match(prompt, /保留已填写的地址/)
        assert.match(prompt, /区分上线阻塞项/)
        assert.doesNotMatch(prompt, /预发布环境/)
        const writer = fs.readFileSync(home + '/claude/prompt', 'utf8')
        assert.match(writer, /预发布环境/)
        assert.doesNotMatch(writer, /区分上线阻塞项/)
        assert.doesNotMatch(fs.readFileSync(home + '/gemini/prompt', 'utf8'), /预发布环境|区分上线阻塞项/)
      }
      await page.reload()
      await group()
      await $('.rw-run-top [data-status=review]').waitFor()
      if (!phone) await $('.rw-links small[data-status=review]').waitFor()
      await shot('chat')
      if (phone) {
        for (const size of [{ width: 320, height: 620 }, { width: 720, height: 350 }]) {
          await page.setViewportSize(size)
          assert(await $('.rw-main').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
          await $('.rw-expand').click()
          await $('.mx-room-details .rw-roster .rw-person').nth(2).waitFor()
          await page.keyboard.press('Escape')
          await $('.mx-room-details').waitFor({ state: 'hidden' })
        }
        await page.setViewportSize({ width: 390, height: 844 })
      }
      await note.fill('@组长 进度如何？')
      await send.click()
      await $('.rw-summary-head').waitFor()
      await shot('progress')
      await $('.rw-tabs button').nth(2).click()
      await shot('library')
      await $('.rw-expand').click()
      await $('.mx-room-details .rw-roster .rw-link').click()
      await $('.rd-body').waitFor()
      await $('.rd-tabs button').nth(1).click()
      await shot('team')
      await $('.rd-row').filter({ hasText: '小禾' }).first().click()
      await $('.rd-footer').waitFor()
      await shot('profile')
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await $('.rw-tabs button').first().click()
      await $('.rw-run-top .rw-link').click()
      await $('.rw-main').waitFor({ state: 'hidden' })
      assert.equal(launches().length, phone ? 0 : 1)
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone' : 'desktop', 'rooms, leader, dependencies, reports, progress and reload')
    } catch (e) {
      await shot('failure')
      console.error(errors, (await $('body').innerText()).slice(-1150))
      throw e
    } finally { await page.close() }
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
