// Linux headless binary + private local fixture. No installation or external requests.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const withCore = require('./core-fixture.cjs')

async function checkGrid(page) {
  await page.evaluate(() => document.fonts.ready)
  const rows = await page.locator('.cli-row > .cli-grid').evaluateAll(grids => grids.map(grid => {
    const box = selector => grid.querySelector(selector).getBoundingClientRect()
    return [
      grid.getBoundingClientRect().height,
      box('.cli-name').x, box('.cli-status').x, box('.cli-method').x,
      box('.cli-main').x, box('.cli-main').width, box('.cli-main').height,
      box('.cli-doc').x, box('[aria-expanded]').x,
    ]
  }))
  assert(rows.length >= 13)
  for (const row of rows) assert.deepEqual(row, rows[0], 'Rows and controls must align across groups')
  assert(await page.locator('[data-tool=toolkit]').evaluate(pane => pane.scrollWidth === pane.clientWidth))
}

withCore(async ({ browser, rpc, home, token, origin }) => {
  fs.writeFileSync(home + '/.profile', 'export PATH="$HOME/.local/bin:/usr/bin:/bin"\n')
  const errors = []
  let host
  for (const phone of [false, true]) {
    await rpc('TreeService.SetSetting', 'theme', phone ? 'macos-dark' : 'macos-light')
    const page = await browser.newPage({
      viewport: phone ? { width: 320, height: 800 } : { width: 1440, height: 950 },
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(12000)
    const $ = selector => page.locator(selector)
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(value => localStorage.setItem('agentmux.token', value), token)
    if (!host) {
      await page.goto(origin)
      await $('.d-nav nav button').filter({ hasText: '主机' }).first().click()
      await $('.d-hosts .d-host-views button').filter({ hasText: '工具' }).click()
      await $('.am-section-nav button').filter({ hasText: 'CLI' }).click()
      await $('.am-tool-empty button').filter({ hasText: '添加主机' }).waitFor()
      host = await rpc('ServerService.AddLocal', 'CLI fixture')
    }
    const report = await rpc('ToolkitService.Detect', host.id)
    assert(report.tmux.available)
    // Keep the real catalogue. Mix actionable, blocked and installed rows and
    // a long version string without depending on the runner's package managers.
    const find = id => report.agents.find(row => row.tool.id === id)
    const claude = find('claude-code')
    Object.assign(claude, { available: claude.tool.methods, installed: false })
    Object.assign(find('codex'), { installed: false, available: null, blocked: 'needs one of: npm' })
    const path = '/opt/' + 'long-path/'.repeat(30) + 'gemini'
    Object.assign(find('gemini-cli'), { installed: true, path, version: 'Gemini CLI 1.2.3-beta, build ' + 'a'.repeat(180) })
    const docker = report.runtimes.find(row => row.tool.id === 'docker')
    Object.assign(docker, { installed: false, available: docker.tool.methods })
    let fail = false
    await page.route('**/api/call', route => {
      const { name, args } = route.request().postDataJSON()
      if (name.includes('ToolkitService.Install')) {
        errors.push('Unexpected installation')
        return route.abort()
      }
      if (!name.endsWith('ToolkitService.Detect')) return route.continue()
      assert.equal(args[0], host.id)
      return route.fulfill({ json: fail ? { error: 'host unavailable', agents: null, runtimes: null } : report })
    })
    await page.goto(origin)
    await $(phone ? '.ph-nav button' : '.d-nav nav button').filter({ hasText: phone ? '资源' : '主机' }).first().click()
    await $(phone ? '.ph-row .ph-pick' : '.d-host-row .d-host-open').filter({ hasText: host.name }).first().click()
    await $('.am-task-links button').filter({ hasText: 'CLI' }).first().click()
    await $('.cli-row').first().waitFor()
    await checkGrid(page)
    const row = title => page.getByRole('article', { name: title, exact: true })
    const expand = title => row(title).locator('[aria-expanded]').click()
    assert.match(await row('Codex CLI').innerText(), /缺少依赖/)
    assert.match(await row('Docker').innerText(), /sudo/)
    assert.match(await row('Gemini CLI').innerText(), /创建 Agent/)
    assert.equal(await row('Gemini CLI').locator('.cli-method').innerText(), '1.2.3-beta')
    await expand('Gemini CLI')
    assert((await row('Gemini CLI').innerText()).includes(path))
    await expand('Claude Code')
    assert.equal(await row('Claude Code').locator('.cli-command').count(), claude.available.length)
    assert.equal(await row('Claude Code').locator('.cli-doc').getAttribute('href'), claude.tool.docs)
    await checkGrid(page)
    await $('.cli-toolbar [aria-expanded]').click()
    assert(await $('.cli-setup textarea').isVisible())
    await $('.cli-toolbar [aria-expanded]').click()
    fail = true
    await $('.cli-toolbar button').filter({ hasText: '重新检测' }).click()
    await $('.cli-error').filter({ hasText: 'host unavailable' }).waitFor()
    assert.equal(await $('.cli-row').count(), 0)
    fail = false
    report.tmux = { ...report.tmux, available: false, reason: 'not_executable' }
    await $('.cli-error button').click()
    await row('tmux').locator('[data-state=unusable]').waitFor()
    if (!phone) {
      // A moving link under the grab point must not steal a second resize.
      await $('.d-nav nav button').filter({ hasText: '主机' }).first().click()
      await $('.d-host-actions button').first().click()
      await $('.dterm-panel-picker').click()
      await page.getByRole('menuitem', { name: 'CLI 安装' }).click()
      await $('.dterm-panel .cli-host').filter({ hasText: host.name }).waitFor()
      const handle = page.getByRole('separator', { name: '工具面板宽度' })
      for (const dx of [160, -80]) {
        const before = Number(await handle.getAttribute('aria-valuenow'))
        const { x, y, width, height } = await handle.boundingBox()
        await page.mouse.move(x + width / 2, y + height / 2)
        await page.mouse.down()
        await page.mouse.move(x + width / 2 + dx, y + height / 2, { steps: 8 })
        await page.mouse.up()
        assert((Number(await handle.getAttribute('aria-valuenow')) - before) * dx < 0)
        await checkGrid(page)
      }
    }
    assert.deepEqual(errors, [])
    await page.close()
    console.log('PASS', phone ? 'phone' : 'desktop', 'CLI alignment, details, permissions, retry and tmux diagnostics')
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
