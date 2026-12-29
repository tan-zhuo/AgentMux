// SHOTS=/tmp/phone node frontend/tests/phoneLayout.browser.cjs /path/to/headless-agentmux
// A private core and synthetic records only. No SSH session, AI request or account linking.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { join } = require('node:path')
const withCore = require('./core-fixture.cjs')

async function seed(rpc) {
  const groups = [], notes = []
  for (const [key, name, team, host, members, note] of [
    ['shop', '星图商城', '商城研发群', '商城开发机', ['小禾', '青柠', '阿岚'], '库存接口已更新，下午一起联调。'],
    ['store', '门店助手', '门店助手 · 设计', '设计工作站', ['夏宁', '安然'], '请核对自提流程和缺货提示。'],
    ['data', '经营看板', '数据分析组', '数据服务', ['星野', '方圆'], '周报增加了门店维度，可以预览了。'],
  ]) {
    const server = await rpc('ServerService.Save', { name:host, host:key+'.invalid', username:'dev' })
    const project = await rpc('TreeService.SaveProject', { name })
    const ws = await rpc('TreeService.SaveWorkspace', {
      name, projectId:project.id, serverId:server.id, remotePath:'/srv/'+key,
    })
    const memberIds = []
    for (const [i,person] of members.entries()) {
      const agent = await rpc('AgentService.Save', {
        workspaceId:ws.id, name:person, command:['codex','claude','gemini'][i],
      })
      memberIds.push(agent.id)
    }
    groups.push({ id:randomUUID(), projectId:project.id, name:team, memberIds, leaderId:memberIds[0] })
    notes.push(note)
  }
  const members = groups.flatMap(g => g.memberIds)
  for (const [name,note] of [
    ['用户体验', '本周重点看新用户第一次下单。'],
    ['版本发布', '周四上午核对发布清单和回滚方案。'],
    ['质量保障', '今天补一组并发下单的回归用例。'],
  ]) {
    groups.push({ id:randomUUID(), name, memberIds:members, leaderId:members[0] })
    notes.push(note)
  }
  const directory = await rpc('OrchService.RoomDirectory')
  await rpc('OrchService.SaveRoomDirectory', { ...directory, groups })
  for (const [i,g] of groups.entries()) await rpc('OrchService.RoomPost', g.id, notes[i])
  await rpc('OrchService.RoomPost', 'all', '下午三点同步进度，会议材料已更新。')
  return groups[0]
}

// Nested tab strips may scroll independently. Check the actual page, panels,
// primary controls and scroll containers so overflow:hidden cannot mask clipping.
const frames = [
  'html','body','.phone-app','.ph-pages','.ph-page','.ph-scroll','.ph-nav','.ph-nav button',
  '.ph-header','.ph-row','.ph-bar','.rw-links','.mx-mobile-heading','.mx-search-row','.mx-channels',
  '.rw-channel','.rw-main','.rw-top','.rw-tabs','.rw-box','.mx-room-details','.rw-roster','.rd-panel','.rd-body','.rd-footer','.ph-profile',
  '.pj-dashboard','.pj-header','.pj-scroll','.pj-card','.wl-hub','.wl-tools','.wl-scroll','.wl-item',
  '.fi-area','.fi-scroll','.fi-results','.ph-host-shortcuts','.aa-access','.aa-scroll','.aa-row',
  '.aa-form','.am-settings','.am-themes','.bk-panel',
].join(',')

withCore(async ({ browser, token, origin, rpc }) => {
  const group = await seed(rpc)
  for (const [width,height,mode,suffix] of [
    [390,844,'light',''], [320,700,'light','-narrow'], [844,390,'light','-landscape'], [390,844,'dark','-dark'],
  ]) {
    await rpc('TreeService.SetSetting','theme','macos-'+mode)
    const page = await browser.newPage({ viewport:{width,height}, isMobile:true, hasTouch:true,
      deviceScaleFactor:2, serviceWorkers:'block' })
    const errors = []
    page.setDefaultTimeout(12000)
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/api/call*', route => {
      const { name } = route.request().postDataJSON()
      if (/\.(Connect|Test|Launch|RoomPost|RoomChat|TeamStart|TeamSubmit|BossSpeak|AutoAuthorize)$/.test(name)) {
        errors.push(name)
        return route.abort()
      }
      return route.continue()
    })
    const $ = s => page.locator(s)
    const nav = $('.ph-nav')
    const tabs = nav.locator('button')
    const back = async () => assert(await page.evaluate(() =>
      !window.dispatchEvent(new Event('agentmux:back',{cancelable:true}))), 'Android Back was not consumed')
    async function root(index) {
      await nav.waitFor()
      assert.equal(await tabs.count(),5)
      assert.equal(await tabs.nth(index).getAttribute('aria-current'),'page')
      assert.equal(await nav.locator('[aria-current=page]').count(),1)
    }
    async function check(label,ready,index) {
      await $(ready).first().waitFor()
      if (index == null) await nav.waitFor({state:'hidden'})
      else await root(index)
      await page.evaluate(async () => {
        await document.fonts.ready
        const running = document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1 && a.playState==='running')
        await Promise.allSettled(running.map(a => a.finished))
      })
      const overflow = await $(frames).evaluateAll(nodes => nodes.flatMap(el => {
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height) return []
        if (r.left >= -1 && r.right <= innerWidth+1 && el.scrollWidth <= el.clientWidth+1) return []
        return [[el.className || el.tagName, Math.round(r.x), el.clientWidth, el.scrollWidth]]
      }))
      if (process.env.SHOTS) await page.screenshot({ animations:'disabled',
        path:join(process.env.SHOTS,'phone-'+label+suffix+'.png') })
      assert.deepEqual(overflow,[],label+suffix+' horizontal overflow: '+JSON.stringify(overflow))
    }
    const row = $('.rw-channel').filter({hasText:group.name})
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      await page.waitForFunction(m => document.documentElement.dataset.mode===m,mode)
      await row.locator('.rw-channel-summary').filter({hasText:'库存接口'}).waitFor()
      await check('inbox','.rw-links',0)
      await row.tap()
      await check('conversation','.rw-main .rw-post')
      await $('.rw-top .rw-name').tap()
      await check('group-settings','.mx-room-details .rw-person-name')
      await back()
      await $('.mx-room-details').waitFor({state:'hidden'})
      await $('.rw-main .rw-post').waitFor()
      await back()
      await row.waitFor()
      await root(0)
      if (suffix === '') {
        await $('.mx-mobile-heading .mx-add').tap()
        const name = $('.rd-fields input')
        await name.fill('迭代复盘群')
        await $('.rd-error').waitFor()
        await $('.rd-choice input[type=checkbox]').first().check()
        await $('.rd-error').waitFor({state:'detached'})
        await check('create-group','.rd-panel')
        await $('.rd-footer button').last().tap()
        await $('.rw-name h1').filter({hasText:'迭代复盘群'}).waitFor()
        await $('.rw-top .mx-more').tap()
        await $('.mx-detail-edit').tap()
        assert.equal(await name.inputValue(),'迭代复盘群')
        await name.fill('每周复盘群')
        await $('.rd-footer button').last().tap()
        await $('.rw-name h1').filter({hasText:'每周复盘群'}).waitFor()
        await back()
        await $('.rw-channel').filter({hasText:'每周复盘群'}).waitFor()
        await root(0)
      }

      await tabs.nth(1).tap()
      await check('projects','.pj-card',1)
      await tabs.nth(2).tap()
      await check('collaboration','.wl-item',2)
      await tabs.nth(3).tap()
      await check('hosts','.fi-results .ph-row',3)
      await $('.ph-host-shortcuts button').last().tap()
      await check('tools','.ph-tools .ph-pick')
      await $('.ph-tools .ph-header button').tap()
      await root(3)

      await tabs.nth(4).tap()
      const access = $('.ph-more [data-tool=access]')
      const settings = $('.ph-more [data-tool=settings]')
      await check('more','.ph-more',4)
      for (const id of ['skills','memory']) {
        const shortcut = $('.ph-more [data-shortcut='+id+']')
        const title = await shortcut.innerText()
        await shortcut.tap()
        await $('.ph-bar strong').filter({hasText:title.trim()}).waitFor()
        await nav.waitFor({state:'hidden'})
        await back()
        await root(4)
      }
      await access.tap()
      await check('accounts','.aa-row[data-access=github]:enabled')
      await $('.aa-back').tap()
      await root(4)
      await access.tap()
      await $('.aa-row[data-access=github]:enabled').tap()
      await check('account-form','.aa-form')
      await back()
      await root(4)
      await settings.tap()
      await check('settings','.am-themes')
      await $('.am-category').selectOption('data')
      await check('settings-backup','.bk-panel .bk-policy')
      await back()
      await root(4)
      await settings.tap()
      await $('.am-themes').waitFor()
      await $('.ph-bar:visible .ph-icon').first().tap()
      await root(4)
      await tabs.first().tap()
      await row.waitFor()
      await root(0)
      assert.deepEqual(errors,[])
      console.log('PASS',width+'x'+height,mode,'mobile navigation, details, settings, accounts, Android Back and sizing')
    } finally { await page.close() }
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
