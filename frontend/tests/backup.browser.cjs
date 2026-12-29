// Temporary server and independent browsers. No key or archive enters the
// project's data directory, test logs or screenshot directory.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const withCore = require('./core-fixture.cjs')

// Keep the original server running. A second temporary profile has its own
// port, token and HOME. Playwright owns both downloaded files until page close.
async function checkRestore(file, keyFile, oldToken, post) {
  await withCore(async ({ browser, rpc, origin, token }) => {
    assert.ok(token !== oldToken)
    const page = await browser.newPage({ serviceWorkers: 'block' })
    page.setDefaultTimeout(15000)
    try {
      await page.goto(origin)
      const input = page.locator('.ph-lock input[type=password]')
      const submit = page.locator('.ph-lock .ph-primary')
      await input.fill(oldToken)
      const [denied] = await Promise.all([page.waitForResponse(origin + '/api/auth'), submit.click()])
      assert.equal(denied.status(), 401)
      await page.locator('.ph-lock [role=alert]').waitFor()
      assert.equal(await page.locator('.rw-thread').count(), 0)
      await input.fill(token)
      await submit.click()
      await page.locator('.rw-thread').getByText(post.text, { exact: true }).waitFor()
      const history = await rpc('OrchService.RoomMessages', 'all', 0)
      assert.equal(history.length, 1)
      assert.equal(history[0].id, post.id)
      assert.equal(history[0].text, post.text)
      assert.equal((await rpc('OrchService.Config')).enabled, false)
      assert.equal((await rpc('BackupService.Status')).enabled, false)
    } finally {
      await page.close()
    }
  }, ({ binary, home, env }) => {
    function backup(action, ...extra) {
      const command = spawnSync(binary, ['--backup', action, '--file', file, '--key-file', keyFile, ...extra],
        { cwd: home, env, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'] })
      assert.equal(command.status, 0, 'offline ' + action + ' failed')
      return JSON.parse(command.stdout)
    }
    const verified = backup('verify')
    assert.equal(verified.messages, 1)
    assert.deepEqual(backup('restore', '--dest', env.AGENTMUX_DATA_DIR), verified)
  })
  console.log('PASS offline verify and restore with downloaded files, new server login and original message')
}

withCore(async ({ browser, rpc, origin, token, home }) => {
  const post = await rpc('OrchService.RoomPost', 'all', '备份前记录 · 明天复核接口。')
  for (const phone of [false, true]) {
    await rpc('TreeService.SetSetting', 'theme', phone ? 'macos-dark' : 'macos-light')
    const page = await browser.newPage({
      viewport: phone ? { width: 402, height: 900 } : { width: 1440, height: 1080 },
      isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1.25, serviceWorkers: 'block',
    })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(25000)
    const $ = s => page.locator(s)
    const shot = async name => {
      if (!process.env.SHOTS) return
      await page.mouse.move(1, 1)
      await page.waitForTimeout(350)
      await page.screenshot({
        animations: 'disabled', path: path.join(process.env.SHOTS, (phone ? 'phone' : 'desktop') + '-backup-' + name + '.png'),
      })
    }
    const open = async () => {
      if (phone) {
        await $('.ph-nav button').last().click()
        await $('.ph-page .ph-pick').filter({ hasText: '设置' }).first().click()
        await $('.am-category').selectOption('data')
      } else {
        await $('.d-icon[aria-label="设置"]').first().click()
        await $('.am-section-nav button').filter({ hasText: '数据与备份' }).click()
      }
      await $('.bk-panel[data-mode=server] .bk-policy').waitFor()
    }
    const noOverflow = async () => {
      assert.ok(await $('.bk-panel').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.ok(await $('.am-settings:visible').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
      await page.goto(origin)
      await open()
      if (!phone) {
        await shot('setup')
        await $('.bk-keep').fill('101')
        assert.ok(await $('.bk-generate').isDisabled())
        await $('.bk-keep').fill('2')
        await $('.bk-hours').selectOption('6')
        await $('.bk-generate').click()
        await $('.bk-secret').waitFor()
        assert.ok(await $('.bk-activate').isDisabled())
        const [key] = await Promise.all([page.waitForEvent('download'), $('.bk-key-save').click()])
        const identity = fs.readFileSync(await key.path(), 'utf8').trim()
        assert.ok(identity.startsWith('AGE-SECRET-KEY-'))
        assert.ok(identity === await $('.bk-secret').textContent())
        await $('.bk-pair input').check()
        await $('.bk-activate').click()
        await $('.bk-archives article').first().waitFor()
        assert.equal(await $('.bk-secret').count(), 0)
        assert.ok(!(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).includes(identity))
        const status = await rpc('BackupService.Status')
        assert.equal(status.enabled, true)
        assert.equal(status.keep, 2)
        assert.equal(status.intervalHours, 6)
        assert.ok(!JSON.stringify(status).includes(identity))
        assert.ok(status.nextRun > status.lastSuccess)
        await $('.bk-now').click()
        await $('.bk-archives article').nth(1).waitFor()
        const [archive] = await Promise.all([page.waitForEvent('download'), $('.bk-download').first().click()])
        const data = fs.readFileSync(await archive.path())
        assert.ok(data.toString('ascii', 0, 21).startsWith('age-encryption.org/v1'))
        assert.ok(data.equals(fs.readFileSync(path.join(home, 'backups', archive.suggestedFilename()))))
        assert.equal(data.includes(Buffer.from(identity)), false)
        await rpc('OrchService.RoomPost', 'all', '这条消息只在原服务中。')
        await checkRestore(await archive.path(), await key.path(), token, post)
        assert.equal((await rpc('OrchService.RoomMessages', 'all', 0)).length, 2)
        await page.reload()
        await open()
      }
      await $('.bk-archives article').nth(1).waitFor()
      assert.equal(await $('.bk-hours').inputValue(), '6')
      assert.equal(await $('.bk-secret').count(), 0)
      await noOverflow()
      await $('.am-settings:visible').evaluate(el => el.scrollTop = 0)
      await shot('overview')
      await $('.bk-restore summary').click()
      await $('.am-settings:visible').evaluate(el => el.scrollTop = el.scrollHeight)
      await shot('restore')
      const commands = await $('.bk-restore code').allTextContents()
      assert.equal(commands.length, 2)
      assert.ok(commands[0].includes('--backup verify --file amx-'))
      assert.ok(commands[1].endsWith('--dest NEW_DIR'))
      await noOverflow()
      if (phone) {
        await $('.bk-policy [role=switch]').click()
        await $('.bk-save').click()
        await $('.bk-state[data-state=paused]').waitFor()
        assert.equal((await rpc('BackupService.Status')).enabled, false)
        const latest = (await rpc('BackupService.Status')).files[0].name
        await $('.bk-now').click()
        await page.waitForFunction(prev => document.querySelector('.bk-name')?.textContent !== prev, latest)
        const next = await rpc('BackupService.Status')
        assert.equal(next.files.length, 2)
        assert.equal(next.enabled, false)
      }
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone shared schedule, retention, manual run while paused' :
        'desktop enrollment, encrypted download, offline recovery guide and reload')
    } finally {
      await page.close()
    }
  }
}).catch(e => { console.error(e); process.exitCode = 1 })
