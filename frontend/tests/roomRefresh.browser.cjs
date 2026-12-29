// Linux headless core. No vendor, external host or agent process. The browser
// actually loses the event stream and the core restarts between two pages.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, origin, token, home, restart }) => {
  const server = await rpc('ServerService.AddLocal', '本机')
  const project = await rpc('TreeService.SaveProject', {name:'商城'})
  const space = await rpc('TreeService.SaveWorkspace', {
    name:'联调', projectId:project.id, serverId:server.id, remotePath:home,
  })
  const member = await rpc('AgentService.Save', {workspaceId:space.id, name:'青柠', command:'codex'})
  const directory = await rpc('OrchService.RoomDirectory')
  const group = { id:randomUUID(), name:'联调群', memberIds:[member.id] }
  await rpc('OrchService.SaveRoomDirectory', {...directory, groups:[group]})
  await rpc('OrchService.RoomPost', group.id, '仅联调群可见')
  const post = text => rpc('OrchService.RoomPost', 'all', text)
  const first = await post('最早一条')
  for (let i=1; i<65; i++) await post('历史消息 ' + i)
  const page = await browser.newPage({viewport:{width:1360,height:900}, serviceWorkers:'block'})
  page.setDefaultTimeout(18000)
  const $ = s => page.locator(s)
  const rows = $('.rw-log .rw-own')
  const errors = [], reads = []
  page.on('pageerror', err => errors.push(err.message))
  await page.addInitScript(v => {
    localStorage.setItem('agentmux.token', v)
    window.restored = 0
    window.addEventListener('agentmux:stream-resumed', () => window.restored++)
  }, token)
  page.on('request', r => {
    if (!r.url().endsWith('/api/call')) return
    const {name,args} = r.postDataJSON()
    if (name.endsWith('.RoomMessage')) reads.push(args)
  })
  await page.goto(origin)
  await rows.nth(49).waitFor()
  await $('.rw-older').click()
  await rows.filter({hasText:first.text}).waitFor()
  assert.equal(await rows.count(), 65)
  const reaction = (emoji, selected) => rpc('OrchService.RoomReact','all',first.id,'',0,emoji,selected)
  for (let i=0; i<25; i++) await reaction('👍', i%2===0)
  await rows.first().locator('.rw-reaction-chip').waitFor()
  assert(reads.length && reads.length < 25, 'reaction burst should coalesce')
  const reactionCalls = reads.length
  await page.context().setOffline(true)
  await restart()
  await reaction('👍', false)
  await reaction('🚀', true)
  for (let i=1; i<=110; i++) await post('断线补发 ' + i)
  await page.context().setOffline(false)
  await page.waitForFunction(() => window.restored>0)
  await rows.filter({hasText:'断线补发 110'}).waitFor()
  await rows.first().locator('.rw-reaction-chip').filter({hasText:'🚀'}).waitFor()
  assert.equal(await rows.first().locator('.rw-reaction-chip').count(), 1)
  assert.equal(await rows.count(), 175)
  assert.equal(new Set(await rows.evaluateAll(nodes => nodes.map(n => n.id))).size,175)

  // Delay a real response from the old room past a switch, then release it.
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/api/call', async route => {
    const {name,args} = route.request().postDataJSON()
    if (!name.endsWith('.RoomMessages') || args[0]!=='all') return route.continue()
    const response = await route.fetch()
    held.resolve()
    await release.promise
    await route.fulfill({response}).catch(() => {}) // The old read is now cancelled.
  })
  await post('切换时到达')
  await Promise.race([held.promise, wait(6000,undefined,{ref:false}).then(() => assert.fail('no old room request'))])
  await $('.rw-channel').filter({hasText:group.name}).click()
  await rows.filter({hasText:'仅联调群可见'}).waitFor()
  release.resolve()
  await wait(300)
  assert.equal(await rows.count(),1)
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS 25 reactions in',reactionCalls,'reads, core restart and 110 missed messages, old reaction restored, channel switch isolated')
})
