// Linux headless smoke test. The only executable member is a private read-only CLI double.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token }) => {
  const bin = home + '/.local/bin'
  const log = home + '/prompts.jsonl'
  fs.writeFileSync(log, '')
  fs.writeFileSync(bin + '/codex', `#!/usr/bin/python3
import json, sys
with open("prompts.jsonl", "a") as f:
    prompt = sys.stdin.read()
    print(json.dumps(prompt), file=f)
assert sys.argv[1:] == ["exec", "-s", "read-only", "-"]
assert prompt.startswith("ROOM_CHAT")
turn = json.loads(next(line for line in prompt.splitlines() if line.startswith("{")))
print("已收到" + turn["question"])
`, { mode: 0o700 })
  const host = await rpc('ServerService.AddLocal', '测试机')
  const project = await rpc('TreeService.SaveProject', { name: '验收' })
  const ws = await rpc('TreeService.SaveWorkspace', {
    name: '测试', projectId: project.id, serverId: host.id, remotePath: home, env: { PATH: bin },
  })
  await rpc('AgentService.Save', { workspaceId: ws.id, name: '小禾', command: 'codex' })
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  const prompts = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))

  for (const phone of [false, true]) {
    const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
    const page = await browser.newPage({ viewport, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' })
    page.setDefaultTimeout(10000)
    const errors = [], calls = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => {
      if (r.url() === origin + '/api/call') calls.push(r.postDataJSON().name)
    })
    const before = prompts().length
    function assertInvocations(n) {
      assert.equal(calls.filter(name => name.endsWith('OrchService.RoomChat')).length, n)
      assert(!calls.some(name => /\.(TeamPlan|TeamStart|TeamSubmit|TeamRetry|Launch|Send)$/.test(name)))
      assert.equal(prompts().length, before + n)
    }
    const label = phone ? '手机端' : '桌面端'
    const question = label + '首次提问'
    const draft = label + '继续追问'
    const input = page.locator('.rw-box textarea')
    const enter = async () => {
      if (phone) await page.locator('.rw-channel').filter({ hasText: '全员工作群' }).click()
    }
    const send = page.locator('.rw-compose-bar .rw-primary')
    const panel = page.locator('.rw-expression-panel')
    const own = page.locator('article.rw-post').filter({ has: page.getByText(question, { exact: true }) })
    const answer = page.locator('.rw-reply-message[data-status="done"]').filter({ hasText: '已收到' + question })
    const stickers = page.locator('article.rw-post .rw-sticker[data-sticker="fox-01"]')
    const customImage = page.locator('article.rw-post .rw-sticker[data-sticker^="custom-"] img')
    const chip = '.rw-reaction-chip[data-reaction="👍"]'
    async function checkLayout() {
      const overflow = await page.locator('.rw-main, .rw-thread, .rw-compose-bar, .rw-expression-panel:visible, .rw-react-menu:visible')
        .evaluateAll(nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1 ||
          el.getBoundingClientRect().left < -1 || el.getBoundingClientRect().right > innerWidth + 1)
          .map(el => [el.className, el.scrollWidth, el.clientWidth]))
      assert.deepEqual(overflow, [])
    }
    async function react(message) {
      if (!phone) await message.hover()
      await message.locator('.rw-react-toggle').click()
      await page.locator('.rw-react-menu').waitFor()
      await checkLayout()
      await page.waitForFunction(() => {
        const menu = document.querySelector('.rw-react-menu')?.getBoundingClientRect()
        const row = document.querySelector('.rw-react-toggle[aria-expanded=true]')?.closest('.rw-balloon-row').getBoundingClientRect()
        return menu && row && (menu.bottom <= row.top || menu.top >= row.bottom)
      })
      await page.locator('.rw-react-menu button[data-reaction="👍"]').click()
      await message.locator(chip).waitFor()
    }
    try {
      await page.addInitScript(value => localStorage.setItem('agentmux.token', value), token)
      await page.goto(origin)
      await enter()
      await input.fill(label + '你好')
      // IME candidate confirmation must not dispatch the draft, even in WebKit.
      await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 })
      await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
      assert.equal(calls.filter(name => name.endsWith('.RoomPost')).length, 0)
      if (phone) await page.emulateMedia({ reducedMotion: 'reduce' })
      await input.press('ArrowLeft')
      await page.locator('.rw-emoji-toggle').click()
      await panel.waitFor()
      await checkLayout()
      if (phone) assert.equal(await panel.evaluate(el => getComputedStyle(el).animationName), 'none')
      const search = panel.locator('.rw-emoji-search')
      await search.fill('no-such-emoji-12345')
      await panel.locator('button[data-emoji="😀"]').first().waitFor({ state: 'hidden' })
      await search.fill('😀')
      await panel.locator('button[data-emoji="😀"]').first().click()
      const note = label + '你😀好'
      assert.equal(await input.inputValue(), note)
      // The composer restores the selection on the frame after React updates the input.
      await page.waitForFunction(pos => document.querySelector('.rw-box textarea')?.selectionStart === pos, note.length - 1)
      await input.click()
      await send.click()
      await page.locator('.rw-thread').getByText(note, { exact: true }).waitFor()
      assertInvocations(0)

      await input.fill('@小禾 ' + question)
      await send.click()
      await page.locator('.am-confirm button').last().click()
      await answer.waitFor()
      const continuation = page.locator('.rw-continuation').filter({ hasText: '已收到' + question })
      await continuation.waitFor()
      const previousStickers = await stickers.count()
      await input.fill(draft)
      await page.locator('.rw-emoji-toggle').click()
      await panel.locator('button[data-pack="bun"]').click()
      await panel.locator('button[data-sticker^="bun-"]').first().waitFor()
      if (phone) {
        await page.setViewportSize({ width: 320, height: 620 })
        await panel.waitFor()
        await checkLayout()
        await page.setViewportSize(viewport)
      }
      await panel.locator('button[data-pack="fox"]').click()
      await panel.locator('button[data-sticker="fox-01"]').first().click()
      await stickers.nth(previousStickers).waitFor()
      await continuation.waitFor()
      assert.equal(await input.inputValue(), draft)
      assertInvocations(1)

      await page.locator('.rw-emoji-toggle').click()
      await panel.locator('button[data-category="recent"]').click()
      await search.press('Enter')
      assert.equal(await input.inputValue(), draft)
      await panel.waitFor()
      assert.equal(await stickers.count(), previousStickers + 1)
      await panel.locator('.rw-panel-close').click()
      if (phone) {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
        await answer.locator('.rw-react-toggle').tap()
        await page.locator('.rw-react-menu .rw-copy-message').tap()
        await page.locator('.rw-react-menu [role="status"]').waitFor()
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '已收到' + question)
        await page.keyboard.press('Escape')
        await page.locator('.rw-react-menu').waitFor({ state: 'hidden' })
        assert.equal(await input.inputValue(), draft)
      }
      if (!phone) {
        const png = await page.evaluate(() => {
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 48
          const ctx = canvas.getContext('2d')
          ctx.fillStyle = '#475eed'
          ctx.fillRect(0, 0, 48, 48)
          ctx.fillStyle = 'white'
          ctx.fillRect(16, 16, 16, 16)
          return canvas.toDataURL('image/png').split(',')[1]
        })
        await input.click()
        await page.locator('.rw-emoji-toggle').click()
        await panel.locator('button[data-pack="custom"]').click()
        await page.locator('input[type=file].rw-import-file').setInputFiles({
          name: 'private-square.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
        })
        await page.locator('.rw-import-save').click()
        await panel.locator('button[data-sticker^="custom-"]').first().click()
        await customImage.waitFor()
        await continuation.waitFor()
        assert.equal(await input.inputValue(), draft)
        assertInvocations(1)
      }

      // One run has two independent reaction targets. Updating the answer must not change the question.
      await react(answer)
      assert.equal(await own.locator(chip).count(), 0)
      await react(own)
      await answer.locator(chip).waitFor()
      await checkLayout()
      await continuation.waitFor()
      assert.equal(await input.inputValue(), draft)
      assertInvocations(1)
      await send.click()
      await page.locator('.rw-reply-message').filter({ hasText: '已收到' + draft }).waitFor()
      const second = prompts().at(-1)
      const payload = JSON.parse(second.split('\n').find(line => line.startsWith('{')))
      assert.equal(payload.question, draft)
      assert.deepEqual(payload.thread, [{ question, answer: '已收到' + question }])
      for (const prompt of prompts().slice(before)) {
        assert(![note, 'fox-01', '👍', 'private-square', 'custom-', 'data:image/', 'iVBORw0KGgo'].some(text => prompt.includes(text)))
      }

      await page.reload()
      await enter()
      await stickers.nth(previousStickers).waitFor()
      assert.equal(await stickers.count(), previousStickers + 1)
      if (!phone) {
        await customImage.waitFor()
        assert(await customImage.evaluate(async img => {
          await img.decode()
          return img.naturalWidth > 0 && img.naturalHeight > 0
        }))
      }
      await answer.locator(chip).waitFor()
      await own.locator(chip).click()
      await own.locator(chip).waitFor({ state: 'hidden' })
      await page.reload()
      await enter()
      await answer.locator(chip).waitFor()
      await own.waitFor()
      assert.equal(await own.locator(chip).count(), 0)
      await checkLayout()
      if (!phone) {
        // Formatting, send preference, and raw clipboard text have separate roles.
        await input.fill('交付检查')
        await input.selectText()
        await input.press('Control+b')
        assert.equal(await input.inputValue(), '**交付检查**')
        await page.locator('.rw-expand-input').click()
        await page.locator('.rw-expand-input[aria-expanded=true]').waitFor()
        await input.press('Escape')
        await page.locator('.rw-send-keys').click()
        await page.locator('.rw-key-menu button').last().click()
        await input.press('End')
        await input.press('Enter')
        assert.equal(await input.inputValue(), '**交付检查**\n')
        await input.press('Control+Enter')
        await page.locator('.rw-own .rw-balloon strong').filter({ hasText: '交付检查' }).waitFor()
      }
      assertInvocations(2)
      // The receiving CLI must see code unchanged, even if it contains
      // a department mention or a different employee's name.
      const code = 'if (ready) {\n  // @全体成员 @未入职\n  deploy()\n}'
      const request = '检查以下代码\n```ts\n'+code+'\n```'
      const codeReplies = page.locator('.rw-reply-message .rw-code-block[data-language="ts"] pre code')
      const previous = await codeReplies.count()
      await input.fill('@小禾 '+request)
      await send.click()
      await page.locator('.am-confirm button').last().click()
      await codeReplies.nth(previous).waitFor()
      const sent = JSON.parse(prompts().at(-1).split('\n').find(line=>line.startsWith('{')))
      assert.equal(sent.question,request)
      assert.equal(await codeReplies.nth(previous).textContent(),code)
      assertInvocations(3)
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone' : 'desktop', 'emoji caret, packs, sticker, reactions, follow-up and reload')
    } catch (e) {
      console.error(errors, calls.slice(-10), (await page.locator('body').innerText()).slice(-650))
      throw e
    } finally { await page.close() }
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
