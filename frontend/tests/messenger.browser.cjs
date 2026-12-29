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
    const row = group => $('.rw-channel').filter({hasText:group.name})
    const openList = async () => {
      if (phone) await $('.mx-back').click()
      await row(current).waitFor()
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
      await page.goto(origin)
      await openList()
      const target = $('.mx-channel-row').filter({hasText:current.name})
      if (!phone) await target.hover()
      await target.locator('.mx-pin').click()
      await $('.mx-filters button').last().click()
      assert.equal(await $('.rw-channel').count(), 1)
      await $('.mx-filters button').first().click()
      const search = $('.mx-search-row input')
      await search.fill('阿岚')
      assert.equal(await $('.rw-links .rw-person-name').count(),1)
      await search.fill('产品设计')
      assert.equal(await $('.rw-channel').count(),1)
      await search.fill('')
      if (phone) await shot('inbox')
      await row(current).click()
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
      if (phone) {
        await $('.mx-more').tap()
        await $('.mx-room-options button').first().tap()
        await $('.rw-dialog').waitFor({ state:'hidden' })
      }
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
      const editor = $('.rw-box textarea')
      await editor.fill('未发送的草稿')
      await openList()
      await row(design).click()
      await $('.rw-name h1').filter({hasText:design.name}).waitFor()
      assert.equal(await editor.inputValue(),'')
      await openList()
      assert.ok((await row(current).innerText()).includes('未发送的草稿'))
      await row(current).click()
      await $('.rw-name h1').filter({hasText:current.name}).waitFor()
      assert.equal(await editor.inputValue(),'未发送的草稿')
      assert.equal((await rpc('OrchService.RoomMessages',current.id,0)).length,3)
      if (!phone) {
        await $('.d-collapse').click()
        assert.equal(await $('.mx-inbox').count(),0)
        await $('.d-collapse').click()
        await $('.mx-inbox').waitFor()
        await $('.mx-strip [popoverTarget]').click()
        await $('.mx-places .d-nav-item').first().waitFor()
        await page.keyboard.press('Escape')
        await rpc('TreeService.SetSetting','theme','macos-dark')
        await page.reload()
        await row(current).waitFor()
        assert.equal(await target.locator('.mx-pin').getAttribute('aria-pressed'), 'true')
        await row(current).click()
        await $('.rw-reply-message').nth(2).waitFor()
        await shot('dark')
        await rpc('TreeService.SetSetting','theme','macos-light')
      }
      for (const width of phone ? [320,375,430] : [900,1024,1280,1440]) {
        await page.setViewportSize({width,height:780})
        await page.waitForFunction(() => Array.from(document.querySelectorAll('.rw-main,.mx-inbox,.rw-box,.rw-top'))
          .every(el => el.scrollWidth <= el.clientWidth + 1))
      }
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'mobile':'desktop','inbox search, pins, message navigation, draft isolation and sizing')
    } finally { await page.close() }
  }
}).catch(e => { console.error(e); process.exitCode = 1 })
