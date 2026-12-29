// An isolated core supplies the empty inventory and group routing. The only
// simulated RPC replaces saved environment summaries, never provider calls.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, home, origin, token }) => {
  const empty = await rpc('CloudService.HostCloud')
  assert.deepEqual(empty.environments, [])
  assert.equal(empty.count, 0)
  assert.equal(empty.desktop, false)
  const host = await rpc('ServerService.AddLocal', '开发主机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const ws = await rpc('TreeService.SaveWorkspace', { projectId: project.id, serverId: host.id, remotePath: home, name: '服务端' })
  const agent = await rpc('AgentService.Save', { name: '阿岚', workspaceId: ws.id, command: 'codex' })
  const group = { id: randomUUID(), name: '结算组', projectId: project.id, memberIds: [agent.id] }
  const dir = await rpc('OrchService.RoomDirectory')
  await rpc('OrchService.SaveRoomDirectory', { ...dir, groups: [group] })
  const view = await rpc('CloudService.HostCloud')
  const checkedAt = Math.floor(Date.now() / 1000)
  const repo = { provider: 'github', repository: 'xingtu/checkout', base: 'main' }
  view.environments = [
    { id: randomUUID(), roomId: group.id, provider: 'codex', environmentId: 'env_41', checkedAt,
      name: '接口联调', member: agent.name, repositoryNote: repo.repository, status: 'linked', setupStatus: 'task-ready', repo },
    { id: randomUUID(), roomId: group.id, provider: 'anthropic', environmentId: 'env_123', checkedAt,
      name: '设计走查', status: 'configured', repo },
    { id: randomUUID(), roomId: 'all', provider: 'openai', environmentId: 'env_' + 'A'.repeat(140),
      name: '基础测试', status: 'expired', checkedAt },
  ]
  view.count = view.environments.length
  for (const phone of [false, true]) {
    const page = await browser.newPage({ viewport: phone ? { width: 320, height: 790 } : { width: 1280, height: 820 },
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(10000)
    let mode = 'empty'
    await page.route('**/*', async route => {
      const req = route.request()
      if (new URL(req.url()).origin !== origin) return route.abort()
      if (!req.url().endsWith('/api/call')) return route.continue()
      const { name } = req.postDataJSON()
      if (name.endsWith('CloudService.HostCloud')) {
        if (mode === 'error') return route.fulfill({ status: 503, json: {error:'private-error'} })
        if (mode === 'filled') return route.fulfill({json:view})
      } else if (/CloudService\.(Inspect|Login|Refresh|Connect|Boot|Discover|Provision|DeliveryStart|DeliveryAction)$/.test(name)) {
        errors.push(name)
        return route.abort()
      }
      return route.continue()
    })
    const $ = s => page.locator(s)
    const open = async () => {
      await $(phone ? '.ph-nav button' : '.mx-strip nav button').filter({hasText:phone ? '资源' : '主机'}).first().click()
      await $('.fi-cloud:visible').click()
    }
    const shot = async label => {
      assert.deepEqual(await $('.hc-inventory,.hc-filters,.hc-link,.hc-guide,.hc-grid').evaluateAll(els =>
        els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)), [])
      if (process.env.SHOTS) await page.screenshot({animations:'disabled',
        path:process.env.SHOTS + '/' + (phone ? 'phone-' : 'desktop-') + 'hosting-' + label + '.png'})
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      await open()
      await $('.hc-empty').waitFor()
      await shot('empty')
      mode = 'filled'
      await $('.hc-refresh').click()
      await $('.hc-link').nth(2).waitFor()
      await shot('links')
      assert.match(await $('.hc-link[data-provider=codex]').innerText(), /任务已就绪/)
      assert.match(await $('.hc-grid').innerText(), /已过期/)
      assert.equal(await $('.hc-inventory .fleet-meters').count(), 0)
      await $('.hc-search input').fill('checkout')
      assert.equal(await $('.hc-link').count(), 2)
      await $('.hc-provider').selectOption('codex')
      assert.equal(await $('.hc-link').count(), 1)
      await $('.hc-group').selectOption('all')
      await $('.hc-empty button').click()
      await $('.hc-link').nth(2).waitFor()
      mode = 'error'
      await $('.hc-refresh').click()
      await $('.hc-inventory [role=alert]').waitFor()
      assert.equal(await $('.hc-link').count(),0)
      assert.doesNotMatch(await $('.hc-inventory').innerText(), /private-error/)
      mode = 'filled'
      await $('.hc-inventory [role=alert] button').click()
      await $('.hc-link[data-provider=codex] .hc-room').click()
      await $('.rw-name h1:visible').filter({hasText:group.name}).waitFor()
      if (phone) {
        await $('.mx-back').click()
        await $('.hc-inventory:visible').waitFor()
        await $('.ph-nav button').first().click()
      }
      await $('[data-global-search]:visible').first().click()
      await $('.gs-search input').fill('env_123')
      await $('.gs-result[data-kind=cloud]').filter({hasText:'设计走查'}).click()
      await $('.hc-link[data-provider=anthropic]').waitFor()
      await page.waitForFunction(()=>document.querySelector('.hc-search input')?.value==='env_123')
      assert.equal(await $('.hc-link').count(),1)
      assert.equal(await $('.hc-group').inputValue(),group.id)
      await $('.hc-accounts').click()
      await $('.aa-access:visible').waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
  console.log('Host cloud environment browser checks passed')
})
