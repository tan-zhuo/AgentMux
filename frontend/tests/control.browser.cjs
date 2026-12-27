// Optional end-to-end smoke test. See docs/control-verification.zh-CN.md.
// Run against a freshly built Linux headless binary and a private tmux socket.
const assert = require('node:assert/strict')
const { execFileSync, spawn, spawnSync } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const net = require('node:net')
const { resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { chromium } = require('playwright')

async function run() {
  assert.equal(process.platform, 'linux')
  assert(process.argv[2], 'Pass the path to a Linux headless AgentMux build')
  const binary = resolve(process.argv[2])
  const tmux = execFileSync('/bin/sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).trim()
  assert(tmux.startsWith('/'))
  const probe = net.createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const addr = '127.0.0.1:' + probe.address().port
  await new Promise(done => probe.close(done))
  const home = fs.mkdtempSync('/tmp/agentmux-ui-')
  const token = randomBytes(32).toString('hex')
  const env = {
    PATH: '/usr/bin:/bin', SHELL: '/bin/sh', HOME: home, TMUX_TMPDIR: home,
    LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home,
    AGENTMUX_TOKEN: token, AGENTMUX_DATA_DIR: home, DBUS_SESSION_BUS_ADDRESS: 'unix:path=' + home + '/no-bus',
  }
  const origin = 'http://' + addr
  async function rpc(name, ...args) {
    const response = await fetch(origin + '/api/call', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, args }),
    })
    assert(response.ok, name + ' failed with HTTP ' + response.status)
    return response.json()
  }
  let child, browser
  try {
    fs.mkdirSync(home + '/.local/bin', { recursive: true })
    fs.writeFileSync(home + '/.profile', 'export PATH=/nonexistent\n')
    fs.writeFileSync(home + '/.local/bin/tmux',
      "#!/bin/sh\nexec '" + tmux.replaceAll("'", "'\\''") + "' -f /dev/null -S " + home + '/socket "$@"\n', { mode: 0o700 })
    fs.writeFileSync(home + '/.local/bin/test-agent', `#!/usr/bin/python3
import time
print("Please confirm")
answer = input("Apply edit to main.py? (Y)es/(N)o [Yes]: ")
print(("Received " + answer + "\\n") * 20 + "Working (Esc to interrupt)", flush=True)
time.sleep(120)
`, { mode: 0o700 })
    child = spawn(binary, ['--serve', '--addr', addr], { env, cwd: home, stdio: 'ignore' })
    await once(child, 'spawn')
    for (let i = 0; ; i++) {
      if (await rpc('ServerService.Platform').catch(() => '') === 'linux') break
      assert(child.exitCode === null && i < 120, 'Cannot reach the temporary server')
      await delay(100)
    }
    await rpc('TreeService.SetSetting', 'language', 'zh')
    const host = await rpc('ServerService.AddLocal', 'linux-fixture')
    const project = await rpc('TreeService.SaveProject', { name: 'UI-test' })
    const ws = await rpc('TreeService.SaveWorkspace', {
      name: 'isolated', serverId: host.id, projectId: project.id, remotePath: home,
    })
    const agent = await rpc('AgentService.Save', { name: 'Local fixture', workspaceId: ws.id, command: 'test-agent' })
    const info = await rpc('TmuxService.Info', host.id)
    assert.equal(info.path, home + '/.local/bin/tmux')
    assert.equal(info.available, true)
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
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
      await page.locator(phone ? '.ph-task' : '.d-task').filter({ hasText: agent.name }).first().click()
      const detail = page.locator('.d-detail:visible')
      await detail.locator('.am-task-path').getByText('linux-fixture').waitFor()
      await detail.locator('.am-task-path').getByText('isolated').waitFor()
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
  } finally {
    await browser?.close()
    if (child?.pid && child.exitCode === null) {
      child.kill('SIGTERM')
      await once(child, 'exit')
    }
    spawnSync(tmux, ['-S', home + '/socket', 'kill-server'], { env, stdio: 'ignore' })
    fs.rmSync(home, { recursive: true, force: true })
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
