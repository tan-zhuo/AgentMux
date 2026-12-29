// Exercise the shared inbox against a real, isolated core and scripted read-only CLI replies.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { setTimeout: wait } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, origin, token, home }) => {
  const server = await rpc('ServerService.AddLocal', '研发机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const bin = home + '/.local/bin'
  const workspace = await rpc('TreeService.SaveWorkspace', { name: '商城应用', projectId: project.id,
    serverId: server.id, remotePath: home, env: { PATH: bin } })
  const staff = [
    ['小禾', '项目负责人', 'codex', '新版本已经进入联调。还剩一个库存边界问题，我会跟进到回归通过。'],
    ['阿岚', '后端工程师', 'claude', '接口已更新。库存不足时返回 409，并附带当前可购买数量。'],
    ['青柠', '前端工程师', 'gemini', '收到了。我会保留收货地址和优惠券，只更新商品数量，用户不用重新填写。'],
    ['星野', '测试工程师', 'codex'], ['夏宁', '产品设计师', 'claude'],
  ]
  for (const [, , command, answer] of staff.slice(0, 3)) {
    fs.writeFileSync(bin + '/' + command, `#!/usr/bin/python3
import json, sys
message = next(json.loads(s) for s in sys.stdin if s.startswith('{'))
assert message['readOnly']
print("${answer}")
`, {mode:0o700})
  }
  const employees = await rpc('OrchService.RoomHireBatch', staff.map(([nickname, title, command]) => ({
    nickname, title, command, revision: 0, workspaceId: workspace.id, roomId: 'all',
  })))
  const directory = await rpc('OrchService.RoomDirectory')
  const groups = [
    ['星图商城 · 研发群', '订单体验优化 · 接口联调与回归测试'],
    ['产品设计讨论', '交互稿与视觉走查'], ['质量保障组', '测试计划与回归验证'], ['版本发布', '上线计划与风险'],
  ].map(([name, topic]) => ({ id: randomUUID(), name, topic, memberIds: employees.map(e => e.id), leaderId: employees[0].id }))
  // A smaller roster makes stale members after switching groups observable.
  groups[1].memberIds = [employees[0].id, employees[4].id]
  const saved = await rpc('OrchService.SaveRoomDirectory', { ...directory, groups })
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  const [current, design, qa, release] = groups
  for (const [id, note] of [[release.id,'周五下午确认发布清单'],[qa.id,'请补一组并发下单用例'],[design.id,'结算页设计稿已更新'],['all','下午三点同步项目进度']]) {
    await rpc('OrchService.RoomPost', id, note)
  }
  for (const [index, goal] of ['今天联调进展怎么样？', '库存不足时，接口怎么返回？', '前端收到 409 之后怎么处理？'].entries()) {
    const run = await rpc('OrchService.RoomChat', { roomId:current.id, directoryRevision:saved.revision,
      hostName:server.name, path:home, cli:staff[index][2], goal,
      member:{ agentId:employees[index].id, serverId:server.id, workspaceId:workspace.id, projectId:project.id } })
    let result
    for (let i = 0; i < 160; i++) {
      result = await rpc('OrchService.TeamGet', run.id)
      if (result.status !== 'running') break
      await wait(100)
    }
    assert.equal(result.status, 'accepted')
  }
  for (const phone of [false, true]) {
    await rpc('TreeService.SetSetting','theme','macos-light')
    const page = await browser.newPage({ viewport:phone ? { width:402, height:874 } : { width:1440, height:950 },
      isMobile:phone, hasTouch:phone, deviceScaleFactor:phone ? 2 : 1.25, serviceWorkers:'block' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(15000)
    const $ = s => page.locator(s)
    const shot = async label => {
      if (!process.env.SHOTS) return
      await page.mouse.move(1, 1)
      await page.evaluate(() => document.fonts.ready)
      await wait(420)
      await page.screenshot({ animations:'disabled', path:process.env.SHOTS + '/' + (phone ? 'phone-' : 'desktop-') + 'messenger-' + label + '.png' })
    }
    const row = group => $('.rw-links .rw-channel').filter({hasText:group.name})
    const search = $('.rw-links .mx-search-row input')
    const details = $('.mx-room-details')
    const roster = details.locator('.rw-roster')
    const people = roster.locator('.rw-person-name')
    const memberSearch = roster.locator('.rw-filter input')
    const editor = $('.rw-box textarea')
    const checkList = async () => {
      await row(current).waitFor()
      if (phone) {
        await $('.ph-nav').waitFor()
        await $('[data-global-search]').waitFor()
        assert.equal(await $('.mx-back').isVisible(),false)
      }
      assert.equal(await $('.rw-links .mx-filters button').count(),2)
      assert.equal(await $('.rw-links .rw-roster, .rw-links .rw-person-name').count(),0)
    }
    const openList = async () => {
      if (phone) await $('.mx-back').tap()
      await checkList()
    }
    const enter = async group => {
      await row(group).click()
      await $('.rw-name h1').filter({hasText:group.name}).waitFor()
      if (phone) {
        await $('.mx-back').waitFor()
        await $('.ph-nav').waitFor({state:'hidden'})
        await $('[data-global-search]').waitFor({state:'hidden'})
        await $('.rw-links').waitFor({state:'hidden'})
      }
    }
    const openDetails = async (entry='.rw-expand') => {
      const button = $('.rw-top '+entry)
      if (phone) await button.tap()
      else await button.click()
      await memberSearch.waitFor()
      assert.equal(await memberSearch.inputValue(),'')
      if (phone || page.viewportSize().width===1440) {
        assert.equal(await $('.rw-dialog .mx-room-details').count(),phone ? 1 : 0)
      }
      assert.equal(await details.locator('.mx-room-options .mx-detail-pin').count(),1)
    }
    const closed = () => details.waitFor({state:'hidden'})
    const closeDetails = async () => {
      await $('.mx-detail-close').click()
      await closed()
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
      await page.goto(origin)
      await page.waitForFunction(()=>document.documentElement.dataset.mode==='light')
      await checkList()
      const target = $('.mx-channel-row').filter({hasText:current.name})
      if (!phone) await target.hover()
      await target.locator('.mx-pin').click()
      await $('.mx-filters button').last().click()
      assert.equal(await $('.rw-channel').count(), 1)
      await $('.mx-filters button').first().click()
      await search.fill('阿岚')
      assert.equal(await $('.rw-links .rw-channel, .rw-links .rw-person-name').count(),0)
      await search.fill('产品设计')
      assert.equal(await $('.rw-channel').count(),1)
      await row(design).waitFor()
      await search.fill('联调与回归')
      assert.equal(await $('.rw-channel').count(),1)
      await row(current).waitFor()
      await search.fill('')
      if (phone) await shot('inbox')
      await enter(current)
      await $('.rw-reply-message').nth(2).waitFor()
      assert.equal(await $('.rw-reply-message .rw-portrait').count(), 3)
      await shot('chat')
      if (phone) {
        const answer = $('.rw-reply-message').last()
        await answer.locator('.rw-react-toggle').tap()
        await $('.rw-touch-commands .rw-reply-action').waitFor()
        await shot('actions')
        await page.keyboard.press('Escape')
        await $('.rw-react-menu').waitFor({state:'hidden'})
      } else {
        await $('.rw-emoji-toggle').click()
        await $('button[data-emoji="😀"]').first().waitFor()
        await shot('emoji')
        await page.keyboard.press('Escape')
        await $('.rw-sticker-toggle').click()
        await $('button[data-sticker]').first().waitFor()
        await shot('stickers')
        await page.keyboard.press('Escape')
      }
      const settings = phone ? '.mx-more' : '.mx-settings'
      await openDetails(settings)
      assert.equal(await people.count(),staff.length)
      await shot('details')
      // Check both pin transitions against the actual inbox, whether or not
      // the action leaves the details view open.
      for (const pinned of [false,true]) {
        await details.locator('.mx-detail-pin').click()
        if (await details.isVisible()) await closeDetails()
        await openList()
        assert.equal(await target.locator('.mx-pin').getAttribute('aria-pressed'),String(pinned))
        if (phone) await enter(current)
        if (!pinned) await openDetails()
      }
      await $('.rw-reply-message').nth(2).waitFor()
      if (!phone) await page.keyboard.press('Control+f')
      else await $('.mx-history').click()
      const find = $('.mx-find input')
      await find.fill('409')
      assert.equal(await $('.mx-find output').textContent(),'1 / 2')
      const hit = $('.rw-message[data-match=true]')
      assert.ok((await hit.innerText()).includes('前端'))
      await find.press('Enter')
      assert.ok((await hit.innerText()).includes('接口已更新'))
      await shot('find')
      await find.press('Escape')
      assert.equal(await hit.count(),0)
      await editor.fill('未发送的草稿')
      const headshot = $('.rw-reply-message > .rw-headshot').first()
      await headshot.click()
      await $('.emp-card .emp-chat').waitFor()
      assert.equal(await $('.emp-card h2').innerText(),'小禾')
      await shot('member-card')
      const popover = $('.rw-shade[data-contact] > .rw-dialog')
      await popover.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
      const card = await popover.boundingBox(), anchor = await headshot.boundingBox()
      const viewport = page.viewportSize()
      assert(card.y >= 0 && card.x >= 0 && card.x + card.width <= viewport.width && card.y + card.height <= viewport.height)
      if (phone) assert(Math.abs(viewport.height - card.y - card.height - 10) < 2, 'Phone card should open along the bottom')
      else assert(Math.abs(card.x - anchor.x - anchor.width - 10) < 2, 'Desktop card should open next to the portrait')
      await $('.emp-close').click()
      await openDetails()
      await memberSearch.fill('阿岚')
      assert.equal(await people.count(),1)
      await people.filter({hasText:'阿岚'}).locator('.rw-avatar').click()
      await $('.emp-card .emp-chat').waitFor()
      await closed()
      assert.equal(await $('.emp-card h2').innerText(),'阿岚')
      await $('.emp-close').click()
      await openDetails()
      await memberSearch.fill('青柠')
      await roster.locator('.rw-mention[aria-label="@青柠"]').click()
      await closed()
      const recipient = $('.rw-picks button').filter({hasText:'@青柠'})
      await recipient.waitFor()
      assert.equal(await editor.inputValue(),'未发送的草稿')
      await $('.rw-tabs button').nth(1).click()
      await $('.rw-activity-entry').filter({hasText:'青柠'}).locator('.rw-headshot').click()
      await $('.emp-card .emp-chat').waitFor()
      assert.equal(await $('.emp-card h2').innerText(),'青柠')
      if (phone) await page.evaluate(() => window.dispatchEvent(new Event('phone:back',{cancelable:true})))
      else await page.keyboard.press('Escape')
      await $('.emp-card').waitFor({state:'hidden'})
      assert.equal(await $('.rw-tabs button').nth(1).getAttribute('aria-pressed'),'true')
      await $('.rw-tabs button').first().click()
      assert.equal(await editor.inputValue(),'未发送的草稿')
      await openDetails()
      await memberSearch.fill('阿岚')
      if (phone) {
        await page.evaluate(() => window.dispatchEvent(new Event('phone:back',{cancelable:true})))
        await closed()
        await openList()
      } else {
        // Desktop group details must leave both adjacent panes interactive.
        assert.equal(await search.inputValue(),'')
        assert.equal(await $('.rw-links .rw-channel').count(),groups.length+1)
        await search.fill('视觉走查')
        assert.equal(await $('.rw-links .rw-channel').count(),1)
        assert.equal(await memberSearch.inputValue(),'阿岚')
        await people.filter({hasText:'阿岚'}).waitFor()
        await editor.fill('草稿仍可编辑')
        assert.equal(await memberSearch.inputValue(),'阿岚')
        await editor.fill('未发送的草稿')
        await search.fill('')
        assert.ok(await details.isVisible())
      }
      await enter(design)
      await closed()
      assert.equal(await editor.inputValue(),'')
      assert.equal(await $('.rw-picks').count(),0)
      await openDetails()
      assert.equal(await people.count(),design.memberIds.length)
      await people.filter({hasText:'夏宁'}).waitFor()
      assert.equal(await people.filter({hasText:'阿岚'}).count(),0)
      await closeDetails()
      await openList()
      assert.ok((await row(current).innerText()).includes('未发送的草稿'))
      await enter(current)
      assert.equal(await editor.inputValue(),'未发送的草稿')
      await recipient.click()
      assert.equal(await $('.rw-picks').count(),0)
      assert.equal((await rpc('OrchService.RoomMessages',current.id,0)).length,3)
      if (!phone) {
        await $('.d-collapse').click()
        assert.equal(await $('.mx-inbox').count(),0)
        await $('.d-collapse').click()
        await $('.mx-inbox').waitFor()
        await $('.dr-title [data-global-search]').click()
        await $('.gs-result').first().waitFor()
        await page.keyboard.press('Escape')
      }
      await rpc('TreeService.SetSetting','theme','macos-dark')
      await page.reload()
      await page.waitForFunction(()=>document.documentElement.dataset.mode==='dark')
      await checkList()
      assert.equal(await target.locator('.mx-pin').getAttribute('aria-pressed'), 'true')
      if (phone) await shot('inbox-dark')
      await enter(current)
      await $('.rw-reply-message').nth(2).waitFor()
      await shot('dark')
      await openDetails()
      await shot('details-dark')
      await closeDetails()
      for (const width of phone ? [320,375,430] : [900,1024,1280,1440]) {
        await page.setViewportSize({width,height:780})
        await openDetails()
        await page.waitForFunction(() => Array.from(document.querySelectorAll('.rw-main,.mx-inbox,.rw-box,.rw-top,.mx-room-details,.rw-roster'))
          .every(el => el.scrollWidth <= el.clientWidth + 1))
        await closeDetails()
      }
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'mobile':'desktop','independent group and member search, details, pins, mentions, draft isolation, themes and sizing')
    } finally { await page.close() }
  }
}).catch(e => { console.error(e); process.exitCode = 1 })
