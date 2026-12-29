// Real local core and isolated profile. No vendor calls. Use an isolated encrypted store for AI and a test double for Git.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, home, origin, token }) => {
  const project = await rpc('TreeService.SaveProject', { name: '订单平台' })
  const host = await rpc('ServerService.AddLocal', '本机开发环境')
  const ws = await rpc('TreeService.SaveWorkspace', { name:'产品研发', serverId:host.id, projectId:project.id, remotePath:home })
  const agent = await rpc('AgentService.Save', { name:'后端开发', workspaceId:ws.id, command:'codex' })
  const directory = await rpc('OrchService.RoomDirectory')
  const room = { id: randomUUID(), name: '订单平台研发群', memberIds:[agent.id], topic:'', projectId:project.id, leaderId:agent.id }
  await rpc('OrchService.SaveRoomDirectory', { ...directory, groups: [room] })
  for (const phone of [false, true]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 320, height: 820 } : { width: 1188, height: 818 },
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
    })
    const errors = []
    let fail = false, git
    const key = 'local-test-fixture-only'
    const writes = []
    page.setDefaultTimeout(8500)
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', async route => {
      const req = route.request()
      if (new URL(req.url()).origin !== origin) return route.abort()
      if (!req.url().endsWith('/api/call')) return route.continue()
      const { name, args } = req.postDataJSON()
      if (name.endsWith('.PluginProbe')) {
        assert.equal(args[0], room.id)
        assert.equal(args[2].kind, 'figma')
        assert.equal(args[3], key)
        return route.fulfill({json:[{name:'file_outline',description:'Figma pages',schema:{},readOnly:true}]})
      }
      if (/\.(PluginRun|PluginGenerate)$/.test(name)) {
        errors.push('unexpected provider operation')
        return route.abort()
      }
      if (name.includes('CloudService.')) {
        const method = name.split('.').at(-1)
        if (method === 'SetDefaultAssistant') {
          writes.push(method)
          return route.continue()
        }
        if (method === 'AutoAuthorize') {
          const [roomId, revision, previous, spec, keys, confirm] = args
          writes.push({roomId,previous,spec,keys,confirm})
          git = {...spec,id:randomUUID()}
          return route.fulfill({json:{revision,autoSetup:git}})
        }
        if (method === 'LaunchOptions' && git) {
          const result = await rpc('CloudService.LaunchOptions','all')
          return route.fulfill({json:{...result,autoSetup:git}})
        }
        if (!['List','BossOptions','LaunchOptions','DefaultAssistant','RailwayAccess','HostCloud'].includes(method)) {
          errors.push('unexpected cloud action ' + method)
          return route.abort()
        }
        if (fail && method === 'LaunchOptions') return route.fulfill({status:503, json:{error:'fixture offline'}})
      }
      return route.continue()
    })
    const $ = s => page.locator(s)
    const button = id => $('[data-access=' + id + ']')
    const access = async () => {
      if (phone) await $('.ph-nav button').filter({hasText:'更多'}).click()
      await page.getByRole('button', { name: '账号与授权', exact: true }).first().click()
      await button('github').waitFor()
    }
    const shot = async label => {
      if (!process.env.SHOTS) return
      await page.mouse.move(1,1)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone':'desktop')+'-'+label+'.png'})
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      if (phone) await $('.rw-channel').filter({hasText:'全员工作群'}).click()
      await $('.rw-box textarea').fill('保留这条草稿')
      if (phone) await $('.mx-back').click()
      if (!phone) {
        const picker = $('.dr-title [data-global-search]')
        for (const [label,query] of [['消息','订单'],['项目','产品研发'],['协作','后端开发'],['主机','订单']]) {
          await $('.mx-strip nav button').filter({hasText:label}).first().click()
          await picker.click()
          await $('.gs-search input').fill(query)
          await $('.gs-result[data-kind=project]').filter({hasText:project.name}).waitFor()
          await page.keyboard.press('Escape')
          await $('.gs-search input').waitFor({state:'hidden'})
        }
        await picker.click()
        await $('.gs-search input').fill(project.name)
        await $('.gs-result[data-kind=project]').filter({hasText:project.name}).click()
        await $('.pj-header h1').filter({hasText:project.name}).waitFor()
        await $('.mx-strip footer button[aria-label="设置"]').click()
        await $('.am-themes:visible').waitFor()
        assert.equal(await $('.gs-search:visible').count(),0)
        assert.equal(await $('.am-section-nav button').filter({hasText:'账号与授权'}).count(),0)
        await $('.mx-strip nav button').filter({hasText:'消息'}).click()
      }
      const fits = async () => assert.deepEqual(await $('.aa-access,.aa-scroll,.aa-row,.aa-form,.aa-grid,.aa-methods').evaluateAll(els =>
        els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)), [])
      fail = true
      await access()
      await $('.aa-issue').waitFor()
      assert.match(await button('github').innerText(), /未知/)
      assert(await button('github').isDisabled())
      fail = false
      await $('.aa-issue button').click()
      await $('.aa-row[data-access=github]:enabled').waitFor()
      assert.equal(await $('.am-settings:visible,.rw-dialog:visible,.gs-search:visible').count(),0)
      for (const name of ['Codex','Claude','GitHub','GitLab','Railway','Vercel','Cloudflare','Neon']) assert((await $('.aa-access').innerText()).includes(name))
      assert.equal(await $('.aa-row').count(),21)
      await fits()
      await shot('access')
      const search = $('.aa-search input')
      await search.fill('不存在的服务')
      await $('.aa-empty').waitFor()
      await $('.aa-empty button').click()
      await $('.aa-filters [data-category=design]').click()
      assert.deepEqual(await $('.aa-row').evaluateAll(rows=>rows.map(r=>r.dataset.access)),['figma','v0','penpot','framer'])
      await search.fill('FIG MA')
      assert.equal(await $('.aa-row').count(),1)
      await button('figma').click()
      await $('.aa-plugin-group').selectOption(room.id)
      await $('.pl-endpoint').waitFor()
      assert.equal(await $('.pl-endpoint').inputValue(),'https://api.figma.com/v1')
      assert(await $('.pl-endpoint').evaluate(el=>el.readOnly))
      assert(await $('.pl-probe').isDisabled())
      await $('.pl-key').fill(key)
      await $('.pl-probe').click()
      const tool = $('.pl-tool[data-tool=file_outline]')
      await tool.waitFor()
      assert.equal(await tool.isChecked(),false)
      assert(await $('.pl-save').isDisabled())
      await tool.check()
      await fits()
      await shot('access-figma')
      await $('.pl-save').click()
      await $('.aa-plugin .pl-delete').waitFor()
      assert.equal(await $('.pl-key').inputValue(),'')
      const saved = await rpc('OrchService.RoomPlugins',room.id)
      assert.deepEqual(saved.connections[0].tools,['file_outline'])
      assert(!JSON.stringify(saved).includes(key))
      await $('.pl-delete').click()
      await $('.am-confirm button').last().click()
      await $('.pl-delete').waitFor({state:'hidden'})
      await search.fill('Penpot')
      await button('penpot').click()
      await $('.aa-plugin-group').selectOption(room.id)
      await $('.pl-endpoint').waitFor()
      assert.equal(await $('.pl-endpoint').inputValue(),'')
      assert.equal(await $('.pl-key').inputValue(),'')
      assert(await $('.pl-probe').isDisabled())
      assert.match(await $('.aa-plugin').innerText(),/OAuth/)
      await search.fill('')
      await $('.aa-filters [data-category=all]').click()
      await search.fill('hugging face')
      await button('huggingface').waitFor()
      await search.fill('')
      await button('railway').click()
      assert.equal(await $('.aa-scope').inputValue(),'')
      assert.equal(await $('#aa-railway-token').inputValue(),'')
      assert(await $('.aa-save').isDisabled())
      await $('#aa-railway-token').fill(key)
      await $('.aa-scope').selectOption('p/'+project.id)
      assert(await $('.aa-save').isEnabled())
      await fits()
      for (const id of ['codex','claude','gemini','deepseek','gitlab','github']) {
        await button(id).click()
        assert.equal(await $('.aa-scope').inputValue(), '')
        assert.equal(await $('.aa-form').count(),1)
        assert.equal(await $('.aa-methods,.rw-dialog:visible').count(),0,'no CLI login on web and no secondary dialogs')
        if (!phone) {
          const ys = await $('.aa-grid:first-of-type input:not([type=checkbox])').evaluateAll(xs => xs.map(x=>x.getBoundingClientRect().top))
          assert(ys.length === 2 && Math.abs(ys[0]-ys[1]) < 2, id+' credential inputs are not aligned')
        }
        assert.equal(await $('.aa-form input[type=password]').inputValue(),'')
        await $('.aa-form input[type=password]').fill(key)
        await fits()
      }
      assert.deepEqual(writes,[])
      assert(await button('neon').isDisabled())
      await $('.aa-owner').fill('fixture')
      await $('#aa-token').fill(key)
      await $('.aa-scope').selectOption('g/'+room.id)
      assert.equal(await $('#aa-token').inputValue(),key)
      await $('.aa-confirm-owner').fill('fixture')
      await $('#aa-token').fill('')
      await shot('access-git')
      await $('#aa-token').fill(key)
      await $('.aa-save').click()
      await button('github').filter({hasText:room.name}).waitFor()
      assert.equal(writes[0].spec.roomId,room.id)
      assert.equal(writes[0].spec.global,false)
      assert.equal(writes[0].keys.git,key)
      assert.equal(writes[0].confirm,'fixture')
      await button('vercel').click()
      await $('.aa-team').fill('team_fake')
      await $('#aa-token').fill(key)
      await $('.aa-confirm-owner').fill('fixture')
      await $('.aa-save').click()
      await button('vercel').filter({hasText:room.name}).waitFor()
      assert.equal(writes[1].spec.roomId,room.id)
      assert.equal(writes[1].keys.git,'')
      assert.equal(writes[1].keys.vercel,key)
      assert(!await button('neon').isDisabled())
      git.unavailable = true
      await $('.aa-refresh').click()
      await button('github').filter({hasText:'原范围不可用'}).waitFor()
      assert(await button('vercel').isDisabled())
      await button('github').click()
      assert.equal(await $('.aa-scope').inputValue(),'-')
      assert(await $('.aa-save').isDisabled())
      await $('.aa-scope').selectOption('g/'+room.id)
      await $('.aa-confirm-owner').fill('fixture')
      await $('.aa-save').click()
      await button('github').filter({hasText:room.name}).waitFor()
      assert.equal(writes[2].spec.reauthorize,true)
      assert.equal(writes[2].spec.global,false)
      await button('codex').click()
      await $('.aa-scope').selectOption('p/'+project.id)
      await shot('access-ai')
      await $('#aa-key').fill(key)
      await $('.aa-save').click()
      await button('codex').filter({hasText:project.name}).waitFor()
      assert.equal((await rpc('CloudService.BossOptions','all')).enabled,false)
      assert.equal((await rpc('CloudService.BossOptions',room.id)).inherited,true)
      await button('codex').click()
      assert.equal(await $('#aa-key').inputValue(),'')
      await $('.aa-scope').selectOption('')
      await $('.aa-save').click()
      await button('codex').filter({hasText:'全局'}).waitFor()
      assert.equal((await rpc('CloudService.BossOptions','all')).inherited,true)
      await button('codex').click()
      await $('.aa-revoke').click()
      await $('.aa-confirm').click()
      await button('codex').filter({hasText:'连接'}).waitFor()
      assert.equal((await rpc('CloudService.BossOptions',room.id)).enabled,false)
      assert(!await page.evaluate(secret => JSON.stringify([localStorage,sessionStorage]).includes(secret),key))
      await $('.aa-back').click()
      if (phone) {
        await $('.ph-nav button').first().click()
        await $('.rw-channel').filter({hasText:'全员工作群'}).click()
      }
      assert.equal(await $('.rw-box textarea').inputValue(),'保留这条草稿')
      assert.deepEqual(errors, [])
      console.log('PASS',phone?'phone':'desktop','standalone accounts, inline connection, restricted Git + hosting double, real AI scope, refresh, revoke, isolation')
    } catch(e) {
      console.error(errors, (await $('body').innerText()).slice(-560))
      await shot('access-failure')
      throw e
    } finally { await page.close() }
  }
}).catch(e => { console.error(e); process.exitCode = 1 })
