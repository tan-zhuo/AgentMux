// Isolated encrypted catalog and real canvas. No orchestration, agent, or vendor calls.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, home, origin, token }) => {
  const host = await rpc('ServerService.AddLocal', '本机研发环境')
  const directory = await rpc('OrchService.RoomDirectory')
  const groups = []
  for (const [name, staff] of [['订单平台', ['小满', '明澈']], ['数据中心', ['青柠', '星野']]]) {
    const project = await rpc('TreeService.SaveProject', { name })
    const ws = await rpc('TreeService.SaveWorkspace', { name, projectId:project.id, serverId:host.id, remotePath:home })
    const memberIds = []
    for (const nickname of staff) {
      const agent = await rpc('AgentService.Save', { name:nickname, workspaceId:ws.id, command:'codex' })
      memberIds.push(agent.id)
    }
    groups.push({ id:randomUUID(), name:name+'研发群', projectId:project.id, memberIds, leaderId:memberIds[0] })
  }
  await rpc('OrchService.SaveRoomDirectory', { ...directory, groups })
  const [orders, data] = groups
  const template = (group, name, stage) => ({
    id:randomUUID(), roomId:group?.id || '', name, rules:'交接时写清证据和待验证项。', clarify:true, maxQuestions:2,
    steps:[
      { name:stage, role:'开发', agentId:group?.memberIds[0] || '', readOnly:true, dependsOn:[], instruction:'核对需求，列出风险和验收标准。' },
      { name:'评审验收', role:'测试', agentId:group?.memberIds[1] || '', readOnly:true, gate:true, dependsOn:[1], instruction:'核对交付证据，汇总验收结论。' },
    ],
  })
  const orderFlow = template(orders, '下单链路联调', '核对订单接口')
  const dataFlow = template(data, '报表上线检查', '核对指标口径')
  const shared = template(null, '通用需求评审', '梳理需求')
  const catalog = () => rpc('OrchService.WorkflowCatalog')
  let state = await catalog()
  for (const flow of [orderFlow, dataFlow]) {
    state = await rpc('OrchService.SaveWorkflowCatalog', state.revision, state.directoryRevision,
      flow.roomId, [shared, flow], flow.id)
  }
  const defaults = { [orders.id]:orderFlow.id, [data.id]:dataFlow.id }
  assert.deepEqual(state.defaults, defaults)
  for (const phone of [false,true]) {
    const page = await browser.newPage({ viewport:phone ? { width:390, height:844 } : { width:1280, height:860 },
      isMobile:phone, hasTouch:phone, serviceWorkers:'block' })
    const errors = []
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    const method = req => req.url() === origin+'/api/call' && req.method() === 'POST'
      ? req.postDataJSON().name.split('.').at(-1) : ''
    await page.route('**/*', route => {
      const req = route.request()
      if (new URL(req.url()).origin !== origin) return route.abort()
      if (['TeamStart','TeamPlan','TeamRetry','RoomPost','BossSpeak','BossStartProject','Login','Connect','Provision','SaveConfig'].includes(method(req))) {
        errors.push('Unexpected operation '+method(req))
        return route.abort()
      }
      return route.continue()
    })
    const $ = selector => page.locator(selector)
    const item = flow => '.wl-item[data-template="'+flow.id+'"]'
    const tab = view => '.wl-tab[data-view="'+view+'"]'
    const shot = async label => {
      if (!process.env.SHOTS) return
      await page.mouse.move(1,1)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ animations:'disabled', path:process.env.SHOTS+'/'+(phone?'phone-':'desktop-')+label+'.png' })
    }
    async function library() {
      await $(phone ? '.ph-nav button' : '.mx-strip nav button').filter({hasText:'协作'}).click()
      await $(tab('library')+'[aria-pressed=true]:visible').waitFor()
    }
    async function select(group, local, absent) {
      if (phone) await $('select.wl-group-select:visible').selectOption(group.id)
      else await $('.wl-group[data-room="'+group.id+'"]:visible').click()
      await $(item(local)+' .wl-default[aria-pressed=true]:visible').waitFor()
      await $(item(shared)+':visible').waitFor()
      assert.equal(await $(item(absent)+':visible').count(), 0, 'private template leaked to another group')
      assert.equal(await $('.wl-item:visible .wl-default[aria-pressed=true]').count(), 1)
      assert.deepEqual(await $('.wl-item:visible').evaluateAll(items =>
        items.filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.dataset.template)), [])
    }
    async function canvas(group, selected, local, absent) {
      const pick = $('.wc-top .wf-template select:visible')
      await pick.waitFor()
      assert.equal(await pick.inputValue(), selected.id)
      assert.equal(await $('.wc-context span').textContent(), group.name)
      const ids = await pick.locator('option').evaluateAll(options => options.map(o => o.value))
      assert(ids.includes(local.id) && ids.includes(shared.id) && !ids.includes(absent.id), 'canvas scope mismatch')
      await $('.wc-node[data-number="1"] .wc-node-head').filter({hasText:selected.steps[0].name}).waitFor()
      if (selected.roomId) {
        assert.equal(await $('.wc-node[data-number="1"] .wc-node-who').getAttribute('data-invalid'), 'false')
      }
      await $('.wc-exit:visible').click()
      await pick.waitFor({state:'hidden'})
    }
    async function chat(group, selected, local, absent) {
      await $('.wl-chat:visible').click()
      await $('.rw-name h1:visible').filter({hasText:group.name}).waitFor()
      await $('.rw-workflow:visible').click()
      await canvas(group, selected, local, absent)
      if (phone) await $('.mx-back').click()
      await library()
    }
    async function toggle(flow, enabled) {
      const button = item(flow)+' .wl-default'
      const saved = page.waitForResponse(r => method(r.request()) === 'SaveWorkflowCatalog')
      await $(button+':visible').click()
      const response = await saved
      assert(response.ok(), 'default workflow write failed')
      await $(button+'[aria-pressed='+enabled+']:visible').waitFor()
      const actual = await catalog()
      const expected = { ...defaults }
      if (enabled) expected[data.id] = flow.id
      else delete expected[data.id]
      assert.deepEqual(actual.defaults, expected, 'a default change affected another group')
      assert.deepEqual(actual.templates.map(t => t.id).sort(), [shared.id, orderFlow.id, dataFlow.id].sort())
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      await $(phone ? '.rw-links:visible' : '.rw-name:visible').waitFor()
      await library()
      await select(orders, orderFlow, dataFlow)
      await shot('library')
      await chat(orders, orderFlow, orderFlow, dataFlow)
      await select(data, dataFlow, orderFlow)
      await chat(data, dataFlow, dataFlow, orderFlow)
      // An explicit library selection must override the group's default for
      // this edit only, without replacing the default or jumping to chat.
      await $(item(shared)+' .wl-open:visible').click()
      await canvas(data, shared, dataFlow, orderFlow)
      await $(item(dataFlow)+' .wl-default[aria-pressed=true]:visible').waitFor()
      await toggle(shared, true)
      await chat(data, shared, dataFlow, orderFlow)
      await toggle(shared, false)
      await toggle(dataFlow, true)
      await select(orders, orderFlow, dataFlow)
      await $(tab('history')).click()
      await $(tab('history')+'[aria-pressed=true]').waitFor()
      await $('.wl-history:visible').waitFor()
      await shot('library-history')
      await $(tab('advanced')).click()
      await $(tab('advanced')+'[aria-pressed=true]').waitFor()
      await $('.wl-execution:visible').waitFor()
      await $('.wl-history:visible').waitFor({state:'hidden'})
      await $(tab('library')).click()
      await $(item(orderFlow)+' .wl-default[aria-pressed=true]:visible').waitFor()
      assert.deepEqual(errors, [])
      console.log('PASS',phone?'phone':'desktop','workflow library, group isolation, explicit canvas, per-room defaults, history and advanced access')
    } catch (e) {
      console.error(errors,(await $('body').innerText()).slice(-800))
      await shot('library-failure')
      throw e
    } finally { await page.close() }
  }
}).catch(e => { console.error(e); process.exitCode=1 })
