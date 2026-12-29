// Two isolated browser profiles share a real temporary core and one saved message.
const assert = require('node:assert/strict')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, origin, token }) => {
  const text = '今天先核对进度，下午一起评审。'
  await rpc('OrchService.RoomPost', 'all', text)
  const messages = await rpc('OrchService.RoomMessages', 'all', 0)
  const profile = { name: '林小羽', role: '产品负责人', company: '青桥研发中心', status: '把体验做细一点。' }

  for (const phone of [false, true]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 320, height: 720 } : { width: 1240, height: 820 },
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
    })
    const errors = []
    page.setDefaultTimeout(10000)
    page.on('pageerror', err => errors.push(err.message))
    await page.route('**/*', route => {
      const req = route.request()
      if (new URL(req.url()).origin !== origin) return route.abort()
      if (Object.values(profile).some(value => (req.postData() || '').includes(value))) {
        errors.push('Device profile included in an outgoing request')
        return route.abort()
      }
      return route.continue()
    })
    const $ = selector => page.locator(selector)
    const menu = $(phone ? '.ph-more .ph-profile' : '.mx-me')
    const message = $('.rw-own').filter({ hasText: text }).locator('.my-avatar')
    const card = page.getByRole('dialog', { name: '我的名片' })
    const field = name => card.locator('input[name=' + name + ']')
    const click = button => phone ? button.tap() : button.click()
    const enter = async () => {
      if (phone) await click($('.rw-channel').filter({ hasText: '全员工作群' }))
    }
    const portrait = button => button.locator('svg').first().innerHTML()
    const fits = async () => {
      assert(await card.evaluate(async el => {
        await Promise.all(el.getAnimations().map(a => a.finished))
        const r = el.getBoundingClientRect()
        return r.x >= 0 && r.y >= 0 && r.right <= innerWidth + 1 &&
          r.bottom <= innerHeight + 1 && el.scrollWidth <= el.clientWidth + 1
      }), 'Profile outside the viewport or overflowing horizontally')
    }
    const shot = async label => {
      if (!process.env.SHOTS) return
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ animations: 'disabled', path: process.env.SHOTS + '/' +
        (phone ? 'phone-' : 'desktop-') + 'profile-' + label + '.png' })
    }
    const dismiss = async anchor => {
      if (phone) {
        const handled = await page.evaluate(() => !window.dispatchEvent(new Event('agentmux:back', { cancelable: true })))
        assert(handled, 'Android Back was not consumed')
      } else await page.keyboard.press('Escape')
      await $('.my-card').waitFor({ state: 'detached' })
      await anchor.waitFor()
      assert(await anchor.evaluate(el => el === document.activeElement), 'Focus did not return to the avatar')
    }
    const check = async () => {
      await card.locator('.my-edit').waitFor()
      const content = await card.innerText()
      for (const value of Object.values(profile)) assert(content.includes(value), 'Missing profile value ' + value)
      assert.match(content, /时区/)
      await fits()
    }

    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
      await page.goto(origin)
      await enter()
      await message.waitFor()
      const original = await portrait(message)
      if (phone) {
        await click($('.mx-back'))
        await click($('.ph-nav button').filter({ hasText: '更多' }))
      }
      await click(menu)
      await card.waitFor()
      assert.equal(await $('.am-settings:visible').count(), 0)
      await click(card.locator('.my-edit'))
      // A fresh context on the same service must not inherit another device's card.
      assert.equal(await field('name').inputValue(), '')
      assert.match(await card.innerText(), /仅在这台设备上显示/)
      const options = card.locator('.my-options button')
      assert.equal(await options.first().getAttribute('aria-pressed'), 'true')
      await fits()
      assert(await options.evaluateAll(choices => choices.every(c => {
        const option = c.getBoundingClientRect(), portrait = c.querySelector('svg').getBoundingClientRect()
        return portrait.width <= option.width + 1 && portrait.height <= option.height + 1
      })), 'The portrait must fit inside its option without overlapping the next one')
      const chosen = options.nth(3)
      await click(chosen)
      assert.equal(await chosen.getAttribute('aria-pressed'), 'true')
      const selected = await portrait(chosen)
      assert.notEqual(selected, original)
      for (const [key, value] of Object.entries(profile)) await field(key).fill(' ' + value + ' ')
      await fits()
      await shot('edit')
      await click(card.getByRole('button', { name: '保存', exact: true }))
      await check()
      assert.equal(await portrait(menu), selected)
      if (phone) {
        assert.equal(await menu.locator('strong').innerText(), profile.name)
        assert((await menu.locator('small').innerText()).includes(profile.company))
      }
      await shot('card')
      await dismiss(menu)
      if (phone) await click($('.ph-nav button').first())
      await enter()
      assert.equal(await portrait(message), selected)
      const editor = $('.rw-box textarea')
      await editor.fill('未发送的草稿')
      await click(message)
      await check()
      await click(card.locator('.my-edit'))
      await field('name').fill('这次不保存')
      await click(options.first())
      await click(card.getByRole('button', { name: '取消', exact: true }))
      await check()
      assert.equal(await portrait(card.locator('.my-photo')), selected)
      await shot('chat')
      await dismiss(message)
      assert.equal(await editor.inputValue(), '未发送的草稿')

      await page.reload()
      await enter()
      await click(message)
      await check()
      assert.equal(await portrait(message), selected)
      await click(card.locator('.my-edit'))
      for (const [key, value] of Object.entries(profile)) assert.equal(await field(key).inputValue(), value)
      await field('status').fill('离开后丢弃')
      await dismiss(message)
      await click(message)
      await check()
      await click(card.locator('.my-cover button'))
      await $('.my-card').waitFor({ state: 'detached' })
      assert.deepEqual(await rpc('OrchService.RoomMessages', 'all', 0), messages)
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
  console.log('profile card desktop and phone passed')
})
