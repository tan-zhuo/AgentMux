// Real local core and SQLite for roles, connection metadata, key custody and
// deletion. Only the two RPCs capable of contacting a provider are mocked.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, origin, token, home }) => {
  const server = await rpc('ServerService.AddLocal', '研发机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const workspace = await rpc('TreeService.SaveWorkspace', {
    name: '商城应用', projectId: project.id, serverId: server.id, remotePath: home,
  })
  const staff = [
    ['pm', '小禾', '项目经理'], ['tech', '星野', '技术经理'], ['product', '夏宁', '产品经理'],
    ['frontend', '青柠', '前端工程师'], ['backend', '阿岚', '后端工程师'], ['qa', '知夏', '测试工程师'],
    ['security', '云川', '安全工程师'], ['ops', '子墨', '运维工程师'],
  ]
  const hires = await rpc('OrchService.RoomHireBatch', staff.map(([, nickname, title]) => ({
    nickname, title, command: 'codex', revision: 0, workspaceId: workspace.id, roomId: 'all',
  })))
  const roles = Object.fromEntries(staff.map(([role], i) => [role, [hires[i].id]]))
  const directory = await rpc('OrchService.RoomDirectory')
  const groups = ['星图商城 · 研发群', '星图商城 · 体验优化群'].map(name => ({
    id: randomUUID(), name, projectId: project.id, roles, topic: '订单体验优化 · 缺陷跟进与回归测试',
    leaderId: roles.pm[0], memberIds: hires.map(a => a.id),
  }))
  await rpc('OrchService.SaveRoomDirectory', { ...directory, groups })
  const tools = [
    { name: 'list_issues', description: '按状态查询仓库中的问题。', readOnly: true, schema: {
      type: 'object', required: ['owner', 'repo'], properties: {
        owner: { type: 'string', default: 'untrusted-default' }, repo: { type: 'string' }, state: { type: 'string' },
      },
    } },
    { name: 'create_issue', description: '在仓库中新建问题。', readOnly: false, schema: { type: 'object' } },
  ]
  const args = { owner: 'xingtu-demo', repo: 'mall', state: 'OPEN' }
  const output = '待回归 · 订单体验优化（示例）\n#128 库存不足时保留收货地址和优惠券\n#131 重试下单时避免重复创建订单'
  const note = '请优先核对以下两项，再安排回归。'

  for (const [index, room] of groups.entries()) {
    const phone = index === 1
    await rpc('TreeService.SetSetting', 'theme', phone ? 'macos-dark' : 'macos-light')
    const key = 'fixture-' + randomUUID()
    const page = await browser.newPage({
      viewport: phone ? { width: 402, height: 900 } : { width: 1440, height: 1000 },
      isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1.25, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(15000)
    const errors = [], probes = [], runs = []
    page.on('pageerror', err => errors.push(err.message))
    await page.route('**/api/call*', async route => {
      const { name, args } = route.request().postDataJSON()
      if (name.endsWith('.PluginProbe')) {
        probes.push(args)
        if (args[2].kind === 'v0') {
          return route.fulfill({json:[{name:'generate_prototype',readOnly:false,description:'Private prototype',schema:{}}]})
        }
        if (args[2].kind === 'openai') {
          return route.fulfill({ json: ['summarize', 'translate', 'review'].map(name => ({name, description: name, schema: { type: 'object' }, readOnly: true})) })
        }
        return route.fulfill({ json: tools })
      }
      if (name.endsWith('.PluginGenerate')) {
        runs.push(args)
        return route.fulfill({json:'private prototype queued'})
      }
      if (name.endsWith('.PluginRun')) {
        runs.push(args)
        return route.fulfill({ json: args[4] === 'translate' ? 'Please check the two pending issues before regression testing.' : output })
      }
      return route.continue()
    })
    const $ = selector => page.locator(selector)
    const draft = $('.rw-box textarea')
    const list = (id = room.id) => rpc('OrchService.RoomPlugins', id)
    const connection = $('.pl-connection[data-kind=github]')
    const confirm = $('.am-confirm')
    const buttons = confirm.locator('button')
    async function openRoom() {
      await $('.rw-channel').filter({ hasText: room.name }).click()
      await $('.rw-name h1').filter({ hasText: room.name }).waitFor()
    }
    async function openPlugins() {
      if (phone) await $('.ba-tools').click()
      await $('.rw-project-team').click()
      await $('.pt-plugins-tab').click()
      await $('.pl-preset[data-kind=github]').waitFor()
    }
    async function shot(label) {
      await $('.pl-root[aria-busy=false]').waitFor()
      await page.evaluate(() => document.fonts.ready)
      await wait(320)
      assert(await $('.pl-root').evaluate(el => el.scrollWidth <= el.clientWidth + 2), label + ' overflows')
      if (!process.env.SHOTS) return
      await page.mouse.move(1, 1)
      await page.screenshot({ animations: 'disabled', path: process.env.SHOTS + '/' +
        (phone ? 'phone-' : 'desktop-') + 'plugins-' + label + '.png' })
    }
    async function change(button, method = 'PluginSave') {
      const done = page.waitForResponse(res => res.url().endsWith('/api/call') &&
        res.request().postDataJSON().name.endsWith('.' + method))
      await button.click()
      const response = await done
      const text = await response.text()
      assert(!text.includes(key), 'write-only key was returned by the server')
      assert(response.ok(), text)
      await $('.pl-catalog').waitFor()
      return JSON.parse(text)
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
      await page.goto(origin)
      await openRoom()
      await openPlugins()
      assert.equal(await $('.pl-connection').count(), 0)
      await $('.pl-preset[data-kind=openai]').waitFor()
      const logos = await $('.pl-preset').evaluateAll(async cards => Promise.all(cards.map(async card => {
        const image = card.querySelector('img.am-brand')
        await image.decode()
        const src = new URL(image.src)
        if (src.protocol !== 'data:' && src.origin !== location.origin) throw Error('external brand asset')
        const filter = getComputedStyle(image).filter
        if (image.dataset.mono && (filter !== 'none') !== (document.documentElement.dataset.mode === 'dark')) {
          throw Error('incorrect monochrome contrast')
        }
        return [card.dataset.kind, image.dataset.brand]
      })))
      assert.deepEqual(Object.fromEntries(logos), {
        github:'github', context7:'context7', deepwiki:'devin', learn:'microsoft', mcp:'mcp',
        openai:'openai', anthropic:'anthropic', gemini:'gemini', deepseek:'deepseek',
        figma:'figma', penpot:'penpot', framer:'framer', v0:'v0', huggingface:'huggingface', replicate:'replicate',
      })
      if (phone) assert(await $('.pt-plugins-tab').evaluate(el => el.clientHeight < 50 && el.scrollWidth <= el.clientWidth + 1))
      await shot('brands')
      await $('.pl-preset[data-kind=github]').click()
      assert(await $('.pl-endpoint').evaluate(input => input.readOnly))
      assert.equal(await $('.pl-key').getAttribute('type'), 'password')
      assert(await $('.pl-probe').isDisabled())
      await $('.pl-name').fill('GitHub · 商城缺陷跟进')
      await $('.pl-key').fill(key)
      for (const box of await $('.pl-role').all()) {
        await box.setChecked(['tech', 'qa'].includes(await box.getAttribute('data-role')))
      }
      assert(await $('.pl-save').isDisabled(), 'no tool has been approved')
      await $('.pl-probe').click()
      await $('.pl-tool[data-tool=list_issues]').check()
      assert.equal(probes.length, 1)
      assert.equal(probes[0][0], room.id)
      assert(probes[0][3] === key && !JSON.stringify(probes[0][2]).includes(key))
      assert.deepEqual((await list()).connections, [], 'discovery must not save the connection')
      assert.equal(await $('.pl-tool[data-tool=create_issue]').isChecked(), false)
      await $('.pl-root').evaluate(el => { el.scrollTop = 0 })
      await shot('config')
      const created = await change($('.pl-save'))
      assert.equal(created.connections.length, 1)
      const saved = created.connections[0]
      assert(saved.enabled && saved.hasKey)
      assert.deepEqual(saved.tools, ['list_issues'])
      assert.deepEqual(saved.roles.sort(), ['qa', 'tech'])
      assert.deepEqual((await list(groups[1 - index].id)).connections, [], 'unexpected cross-room connection')
      await page.reload()
      await openRoom()
      await draft.fill(note)
      await openPlugins()
      await connection.waitFor()
      assert(!JSON.stringify(await list()).includes(key))
      await shot('catalog')
      await $('.pl-edit').click()
      assert.equal(await $('.pl-key').inputValue(), '')
      assert(!(await page.content()).includes(key))
      await $('.pl-enabled').uncheck()
      const off = await change($('.pl-save'))
      assert(!off.connections[0].enabled && off.connections[0].hasKey)
      assert(await $('.pl-open').isDisabled())
      await $('.pl-edit').click()
      await $('.pl-enabled').check()
      const enabled = await change($('.pl-save'))
      assert(enabled.connections[0].enabled && enabled.connections[0].hasKey)
      await $('.pl-open').click()
      assert.equal(await $('.pl-agent option').count(), 2)
      assert.deepEqual((await $('.pl-agent option').evaluateAll(items => items.map(el => el.value))).sort(),
        [roles.qa[0], roles.tech[0]].sort())
      assert.equal(await $('.pl-method option').count(), 1)
      assert.equal(await $('.pl-method').inputValue(), 'list_issues')
      await $('.pl-agent').selectOption(roles.qa[0])
      await $('.pl-inspect').click()
      await $('.pl-sample').click()
      assert.equal(probes.length, 2)
      assert.equal(probes[1][3], '', 'rechecking the catalog should use the server-side key')
      assert.deepEqual(JSON.parse(await $('.pl-args').inputValue()), { owner: '', repo: '', state: '' })
      await $('.pl-args').fill('[]')
      assert(await $('.pl-run').isDisabled(), 'only JSON objects are valid MCP arguments')
      await $('.pl-args').fill(JSON.stringify(args, null, 2))
      await $('.pl-run').click()
      await confirm.waitFor()
      for (const part of [room.name, '知夏', saved.endpoint, 'list_issues', args.owner]) {
        assert((await confirm.innerText()).includes(part), 'missing confirmation detail: ' + part)
      }
      await buttons.first().click()
      await confirm.waitFor({ state: 'hidden' })
      assert.equal(runs.length, 0, 'cancel must not call the provider')
      await $('.pl-run').click()
      await buttons.last().click()
      await $('.pl-output').waitFor()
      assert.equal(await $('.pl-output').textContent(), output)
      assert.equal(runs.length, 1)
      assert.deepEqual(runs[0].slice(0, 5), [room.id, enabled.revision, saved.id, roles.qa[0], 'list_issues'])
      assert.deepEqual(JSON.parse(runs[0][5]), args)
      assert.equal(await draft.inputValue(), note, 'preview changed the group draft')
      await $('.pl-insert').scrollIntoViewIfNeeded()
      await shot('preview')
      await $('.pl-insert').click()
      await $('.pl-root').waitFor({ state: 'hidden' })
      assert.equal(await draft.inputValue(), note + '\n' + output)
      assert.deepEqual(await rpc('OrchService.RoomMessages', room.id, 0) ?? [], [])
      assert.deepEqual(await rpc('OrchService.TeamRuns') ?? [], [])
      await openPlugins()
      await $('.pl-edit').click()
      await $('.pl-delete').click()
      const deleted = await change(buttons.last(), 'PluginDelete')
      assert.deepEqual(deleted.connections, [])
      assert.equal(deleted.history[0].action, 'delete')
      assert.deepEqual((await list()).connections, [])
      assert.equal(runs.length, 1)
      await $('.pl-preset[data-kind=openai]').click()
      await $('.pl-key').fill(key)
      await $('.pl-model').fill('demo-model')
      await $('.pl-probe').click()
      await $('.pl-tool[data-tool=translate]').check()
      const ai = await change($('.pl-save'))
      assert.equal(ai.connections[0].model, 'demo-model')
      await $('.pl-open').click()
      await $('.pl-agent').selectOption(roles.pm[0])
      await $('.pl-args').fill('请在回归前核对两项待办。')
      assert(await $('.pl-run').isDisabled())
      await $('.pl-language').fill('English')
      await $('.pl-run').click()
      await confirm.waitFor()
      assert((await confirm.innerText()).includes('demo-model'))
      await buttons.last().click()
      await $('.pl-output').waitFor()
      assert.equal(runs.length, 2)
      assert.deepEqual(runs[1].slice(0, 5), [room.id, ai.revision, ai.connections[0].id, roles.pm[0], 'translate'])
      assert.deepEqual(JSON.parse(runs[1][5]), { text: '请在回归前核对两项待办。', language: 'English' })
      await $('.pl-insert').scrollIntoViewIfNeeded()
      await shot('translate')
      assert.equal(await draft.inputValue(), note + '\n' + output)
      await $('.pl-back').click()
      await $('.pl-edit').click()
      await $('.pl-delete').click()
      await change(buttons.last(), 'PluginDelete')
      await $('.pl-preset[data-kind=v0]').click()
      await $('.pl-key').fill(key)
      await $('.pl-probe').click()
      const paid = $('.pl-tool[data-tool=generate_prototype]')
      await paid.waitFor()
      assert.equal(await paid.isChecked(),false)
      await paid.check()
      await change($('.pl-save'),'PluginSave')
      await $('.pl-open').click()
      assert(await $('.pl-run').isDisabled())
      await $('.pl-fields [data-field=prompt]').fill('本地预览')
      await $('.pl-format').click()
      assert.deepEqual(JSON.parse(await $('.pl-args').inputValue()),{prompt:'本地预览'})
      await $('.pl-args').fill(JSON.stringify({prompt:'本地预览',chatPrivacy:'public'}))
      assert(await $('.pl-run').isDisabled())
      await $('.pl-args').fill(JSON.stringify({prompt:'本地预览'}))
      await $('.pl-format').click()
      assert.equal(await $('.pl-fields [data-field=prompt]').inputValue(),'本地预览')
      await $('.pl-run').click()
      await confirm.waitFor()
      assert.match(await confirm.innerText(), /本次生成及费用/)
      await buttons.first().click()
      await confirm.waitFor({state:'hidden'})
      assert.equal(runs.length,2)
      await $('.pl-run').click()
      await buttons.last().click()
      await $('.pl-output').waitFor()
      assert.equal(runs.length,3)
      assert.equal(runs[2][4],'generate_prototype')
      assert.equal(runs[2][6],runs[2][4])
      await $('.pl-back').click()
      await $('.pl-edit').click()
      await $('.pl-delete').click()
      await change(buttons.last(), 'PluginDelete')
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone' : 'desktop', 'local plugin storage, roles, tool allowlist, masked key, disable, approval, MCP and AI previews, draft and delete')
    } catch (error) {
      console.error(errors, (await $('body').innerText()).replaceAll(key, '[hidden]').slice(-1200))
      throw error
    } finally { await page.close() }
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
