// Optional end-to-end smoke test. See docs/control-verification.zh-CN.md.
// Run against a freshly built Linux headless binary and a private tmux socket.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token }) => {
  fs.writeFileSync(home + '/.local/bin/test-agent', `#!/usr/bin/python3
import time
print("Please confirm")
answer = input("Apply edit to main.py? (Y)es/(N)o [Yes]: ")
print(("Received " + answer + "\\n") * 20 + "Working (Esc to interrupt)", flush=True)
time.sleep(120)
`, { mode: 0o700 })
  const host = await rpc('ServerService.AddLocal', 'linux-fixture')
  const project = await rpc('TreeService.SaveProject', { name: 'UI-test' })
  const ws = await rpc('TreeService.SaveWorkspace', {
    name: 'isolated', serverId: host.id, projectId: project.id, remotePath: home,
  })
  const agent = await rpc('AgentService.Save', { name: 'Local fixture', workspaceId: ws.id, command: 'test-agent' })
  const info = await rpc('TmuxService.Info', host.id)
  assert.equal(info.path, home + '/.local/bin/tmux')
  assert.equal(info.available, true)
  for (const phone of [false, true]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(20000)
    const calls = [], errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => {
      if (request.url().endsWith('/api/call')) calls.push(request.postDataJSON())
    })
    const matching = suffix => calls.filter(call => call.name.endsWith(suffix))
    await page.addInitScript(value => localStorage.setItem('agentmux.token', value), token)
    await page.goto(origin)
    await page.locator(phone ? '.ph-nav button' : '.d-nav nav button').nth(1).click()
    await page.locator('.pj-open').click()
    await page.locator('.pj-person').filter({ hasText: agent.name }).first().click()
    const detail = page.locator('.d-detail:visible')
    await detail.locator('.am-task-path').getByText('linux-fixture').waitFor()
    await detail.locator('.am-task-path').getByText('isolated').waitFor()
    assert.equal(await detail.locator('.d-detail-body').count(), 1)
    assert.equal(matching('TerminalService.AttachAgent').length, 0)
    if (!phone) {
      await detail.locator('.am-task-actions .d-primary').click()
      await detail.locator('.d-output pre').filter({ hasText: 'Apply edit' }).waitFor()
      assert.equal(matching('AgentService.Start').length, 1)
      await detail.locator('.am-task-actions button').filter({ hasText: 'Ctrl+C' }).click()
      await page.locator('[role=alertdialog], [aria-modal=true]').first().waitFor()
      await page.keyboard.press('Escape')
      assert.equal(matching('AgentService.Stop').length, 0)
    }
    const compose = detail.locator('.d-reply textarea')
    await compose.fill('draft')
    await detail.locator('.d-detail-top .d-text').click()
    await page.locator('.xterm-screen:visible').first().waitFor()
    if (phone) {
      await page.evaluate(() => window.dispatchEvent(new Event('agentmux:back', { cancelable: true })))
    } else {
      assert.equal(await page.locator('.d-term-reply textarea').inputValue(), 'draft')
      await page.locator('.d-work-header .d-btn:last-child').click()
    }
    assert.equal(await compose.inputValue(), 'draft')
    assert.equal(await detail.locator('.am-task-path').count(), 1)
    assert.equal(matching('TerminalService.AttachAgent').length, 1)
    if (!phone) {
      await compose.fill('yes')
      await compose.press('Control+Enter')
      await page.waitForFunction(() => document.querySelector('.d-reply textarea')?.value === '')
      assert.deepEqual(matching('AgentService.Send').map(x => x.args), [[agent.id, 'yes', true]])
      assert.match(await rpc('AgentService.Logs', agent.id, 45), /Received yes/)
    }
    assert.deepEqual(errors, [])
    console.log('PASS', phone ? 'phone' : 'desktop', info.version)
    await page.close()
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
