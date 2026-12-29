// Real isolated storage and room UI. No model accounts or live agents.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { join } = require('node:path')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, origin, token, home, restart }) => {
  const host = await rpc('ServerService.AddLocal','研发机')
  const project = await rpc('TreeService.SaveProject',{name:'星图商城'})
  const ws = await rpc('TreeService.SaveWorkspace',{name:'客户端',serverId:host.id,projectId:project.id,remotePath:home})
  const staff = []
  for (const name of ['小禾','星野','路遥']) staff.push(await rpc('AgentService.Save',{workspaceId:ws.id,name,command:'codex'}))
  const groups = ['客户端研发','交互设计','版本发布'].map(name => ({
    id:randomUUID(),name,projectId:project.id,memberIds:staff.map(p => p.id),leaderId:staff[0].id,
  }))
  const [room, design, release] = groups
  await rpc('OrchService.SaveRoomDirectory',{revision:0,profiles:[],departments:[],knowledge:[],groups})
  await rpc('OrchService.RoomPost',release.id,'周五下午确认发布清单')
  await rpc('OrchService.RoomPost',design.id,'应用图标已更新，准备交付。')
  await rpc('OrchService.RoomPost',room.id,'今天核对一下客户端配置和应用图标。')
  const picture = fs.readFileSync(join(__dirname,'../public/icon-192.png')).toString('base64')
  const source = 'export const theme = {\n  color: "#3878ff",\n  scale: 1.25,\n}'
  const doc = {name:'theme.ts', type:'text/plain', data:btoa(source)}
  const icon = {name:'应用图标.png', type:'image/png', data:picture}
  const file = {name:'交付清单.md', type:'text/plain', data:Buffer.from('核对所有图标和色值').toString('base64')}
  const messages = () => rpc('OrchService.RoomMessages',room.id,0)
  for (const phone of [false,true]) {
    const page = await browser.newPage({viewport:phone ? {width:390,height:844} : {width:1440,height:930},
      isMobile:phone,hasTouch:phone,deviceScaleFactor:phone?2:1.25,serviceWorkers:'block'})
    const $ = s => page.locator(s)
    page.setDefaultTimeout(10000)
    const input = $('.rw-box textarea')
    const send = $('.rw-send-group .rw-primary')
    const drafts = $('.rw-file-draft')
    const errors = [], writes = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('request',req => {
      if (!req.url().endsWith('/api/call')) return
      const name = req.postDataJSON()?.name || ''
      if (/\.(RoomPostFiles|RoomChat|RoomPost|BossSpeak|RoomFile)$/.test(name)) writes.push(name.split('.').pop())
    })
    const row = group => $('.rw-channel').filter({hasText:group.name})
    const paste = (files,kind='paste') => input.evaluate((el,{files,kind}) => {
      const data = new DataTransfer()
      data.setData('text/plain','this fallback must not leak into the message')
      for (const {name,type,data:content} of files) {
        data.items.add(new File([Uint8Array.from(atob(content), c=>c.charCodeAt(0))], name, {type}))
      }
      const opts = {bubbles:true,cancelable:true}
      const event = kind==='paste' ? new ClipboardEvent('paste',{...opts,clipboardData:data}) :
        new DragEvent(kind,{...opts,dataTransfer:data})
      return !el.dispatchEvent(event)
    },{files,kind})
    const shot = async name => {
      if (!process.env.SHOTS) return
      await page.mouse.move(2,2)
      await page.evaluate(()=>document.fonts.ready)
      await page.waitForTimeout(380)
      await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone-':'desktop-')+name+'.png'})
    }
    try {
      await page.addInitScript(v=>localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      await row(room).click()
      await page.waitForSelector('.rw-box textarea:enabled')
      if (!phone) {
        await page.context().grantPermissions(['clipboard-read','clipboard-write'])
        await page.evaluate(async data => {
          const bytes = Uint8Array.from(atob(data), c=>c.charCodeAt(0))
          await navigator.clipboard.write([new ClipboardItem({'image/png':new Blob([bytes],{type:'image/png'})})])
        },picture)
        await input.press('Control+v')
        await $('.rw-file-icon img').waitFor()
        assert.deepEqual(writes,[])
        await $('.rw-file-remove').click()
        await page.evaluate(()=>navigator.clipboard.writeText('a'.repeat(4001)))
        await input.press('Control+v')
        await $('.rw-compose [role=alert]').waitFor()
        assert.equal(await input.inputValue(),'')
        await page.evaluate(()=>navigator.clipboard.writeText('const message = "ok"'))
        await input.press('Control+v')
        assert.equal(await input.inputValue(),'const message = "ok"')
        await input.press('Control+a')
        await input.press('Control+Shift+e')
        assert.equal(await input.inputValue(),'```\nconst message = "ok"\n```')
        await input.fill('`@小禾`')
        assert.equal(await $('.rw-picker').count(),0)
        await input.fill('查看以下配置，保留行内代码 `theme.color`。')
        await input.press('End')
        await $('.rw-code-toggle').click()
        await page.keyboard.insertText('// @小禾 保留 <style> 中的缩放比例')
        await input.press('Enter')
        await input.press('Tab')
        await page.keyboard.insertText('let scale = 1.25')
        assert.equal(await $('.rw-picker').count(),0)
        const expected = '// @小禾 保留 <style> 中的缩放比例\n  let scale = 1.25'
        assert.ok((await input.inputValue()).includes(expected))
        await input.press('Control+Enter')
        const code = $('.rw-code-block pre code')
        await code.waitFor()
        assert.equal(await code.textContent(),expected)
        assert.equal(await code.locator('style').count(),0)
        assert.equal(await $('.rw-inline-code').textContent(),'theme.color')
        assert.deepEqual(writes,['RoomPost'])
        await input.fill('客户端的主题参数放在这里。')
        assert.equal(await paste([doc]),true)
        await $('.rw-file-convert').click()
        await page.waitForFunction(()=>document.querySelector('.rw-box textarea').value.includes('export const theme'))
        assert.equal(await drafts.count(),0)
        assert.ok((await input.inputValue()).includes('```ts\n'+source))
        await send.click()
        await $('.rw-code-block[data-language=ts]').waitFor()
        assert.equal(await $('.rw-code-block[data-language=ts] pre code').textContent(),source)
        await $('.rw-code-block[data-language=ts] .rw-code-copy').click()
        await $('.rw-code-copy[data-status=done]').waitFor()
        assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),source)
        writes.length = 0
        assert.equal(await paste([icon,file]),true)
        await drafts.nth(1).waitFor()
        await $('.rw-file-icon img').waitFor()
        assert.equal(await input.inputValue(),'')
        assert.deepEqual(writes,[])
        await row(design).click()
        await page.waitForSelector('.rw-box textarea:enabled')
        assert.equal(await drafts.count(),0)
        await row(room).click()
        await drafts.nth(1).waitFor()
        await input.fill('@小禾 请查看')
        assert.ok(await send.isDisabled())
        await input.fill('新版图标与交付清单，请核对。')
        await input.blur()
        await shot('chat-code')
        assert.equal(await paste(Array(5).fill(doc)),true)
        await $('.rw-compose [role=alert]').waitFor()
        assert.equal(await drafts.count(),2)
        let fail = true
        await page.route('**/api/call', r => {
          if (fail && r.request().postDataJSON().name.endsWith('.RoomPostFiles')) {
            fail = false
            return r.fulfill({status:409,json:{error:'room directory changed'}})
          }
          return r.continue()
        })
        await send.click()
        await $('.rw-compose [role=alert]').filter({hasText:'群成员'}).waitFor()
        assert.equal(await drafts.count(),2)
        assert.equal(await input.inputValue(),'新版图标与交付清单，请核对。')
        await send.click()
        await $('.rw-attachment-image img').waitFor()
        assert.equal(await drafts.count(),0)
        assert.equal(writes.filter(n=>n==='RoomPostFiles').length,2)
        assert.ok(writes.every(n=>['RoomPostFiles','RoomFile'].includes(n)))
        assert.equal((await rpc('OrchService.RoomMessages',design.id,0)).length,1)
        const result = (await messages()).find(m=>m.attachments?.length===2)
        assert.equal(result.text,'新版图标与交付清单，请核对。')
        for (const [i,entry] of result.attachments.entries()) {
          assert.equal(entry.data,undefined)
          assert.equal((await rpc('OrchService.RoomFile',room.id,result.id,entry.id)).data,[picture,file.data][i])
        }
        await assert.rejects(rpc('OrchService.RoomFile',design.id,result.id,result.attachments[0].id))
        await page.keyboard.press('Control+f')
        await $('.mx-find input').fill(file.name)
        await $('.mx-find output').filter({hasText:'1 / 1'}).waitFor()
        await page.keyboard.press('Escape')
        const chooser = page.waitForEvent('filechooser')
        await $('.rw-file-toggle').click()
        await (await chooser).setFiles({name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('notes')})
        await drafts.waitFor()
        await $('.rw-file-remove').click()
        assert.equal(await drafts.count(),0)
        assert.ok(await send.isDisabled())
        assert.equal(await paste([doc],'dragover'),true)
        await $('.rw-file-drop').waitFor()
        assert.equal(await paste([doc],'drop'),true)
        await drafts.waitFor()
        assert.ok(await send.isEnabled())
        // Hold the response across a group switch and ensure it cannot
        // erase the destination group's independent draft.
        let unlock
        const response = new Promise(resolve => { unlock = resolve })
        await page.route('**/api/call', async route => {
          if (!route.request().postDataJSON().name.endsWith('.RoomPostFiles')) return route.fallback()
          await response
          return route.fallback()
        })
        await send.click()
        await $('.rw-box textarea:disabled').waitFor()
        await row(design).click()
        await input.fill('设计群草稿')
        const sent = page.waitForResponse(r => r.url().endsWith('/api/call') && r.request().postDataJSON().name.endsWith('.RoomPostFiles'))
        unlock()
        await sent
        assert.equal(await input.inputValue(),'设计群草稿')
        await row(room).click()
        await $('.rw-attachment').filter({hasText:doc.name}).waitFor()
        assert.equal(await drafts.count(),0)
        assert.equal((await messages()).filter(m=>m.attachments?.length===1).length,1)
      } else {
        await $('.rw-attachment-image img').waitFor()
        await $('.rw-style-toggle').click()
        await $('.rw-format-block').click()
        assert.equal(await input.inputValue(),'```\n\n```')
        await input.fill('')
        await $('.rw-style-toggle').click()
      }
      await paste([icon,doc])
      await drafts.nth(1).waitFor()
      await input.fill('改动已整理，准备联调。')
      await input.blur()
      await shot('chat-files')
      if (phone) {
        await page.setViewportSize({width:320,height:690})
        const tray = await $('.rw-file-list').evaluate(el=>({width:el.clientWidth, content:el.scrollWidth}))
        assert.equal(tray.width,tray.content)
      }
      const fits = await $('.rw-compose-bar').evaluate(bar => {
        const rect = bar.getBoundingClientRect()
        return bar.scrollWidth <= bar.clientWidth + 1 && rect.right <= window.innerWidth &&
          bar.querySelector('.rw-primary').getBoundingClientRect().right <= rect.right + 1
      })
      assert.ok(fits,'toolbar does not fit')
      if (phone) {
        await $('.rw-file-remove').first().click()
        await $('.rw-file-remove').click()
        const line = 'const longLine = "' + 'x'.repeat(700) + '"'
        await input.fill('```js\n'+line+'\n```')
        await send.click()
        const block = $('.rw-code-block[data-language=js]')
        await block.waitFor()
        assert.equal(await block.locator('pre code').textContent(),line)
        assert.ok(await block.evaluate(el => {
          const pre = el.querySelector('pre')
          return pre.scrollWidth > pre.clientWidth && el.getBoundingClientRect().right <= innerWidth &&
            el.closest('.rw-main').scrollWidth <= innerWidth
        }), 'long code must scroll inside its own message')
      }
      assert.deepEqual(errors,[])
    } catch (e) {
      await shot('chat-failure')
      console.error(errors.slice(0,4),writes,await $('.rw-compose [role=alert]').allTextContents())
      throw e
    } finally { await page.close() }
    if (!phone) await restart()
  }
  console.log('chat files, code, toolbar, routing and persistence OK')
}).catch(e=>{ console.error(e);process.exitCode=1 })
