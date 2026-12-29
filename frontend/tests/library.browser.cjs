// Run with a Linux headless build. No external model or live API key needed.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token }) => {
  const serverId = (await rpc('ServerService.AddLocal','研发机')).id
  const projectId = (await rpc('TreeService.SaveProject',{name:'星图商城'})).id
  const other = (await rpc('TreeService.SaveProject',{name:'星图商城'})).id
  const bin = home + '/.local/bin'
  const deps = ['订单研发组','运营中心'].map(name => ({id:randomUUID(),name}))
  const profiles = [], workspaces = []
  for (const [i,nickname] of ['阿岚','青柠'].entries()) {
    const ws = await rpc('TreeService.SaveWorkspace',{name:i ? '日常运营':'订单研发',projectId:i ? other : projectId,
      serverId,remotePath:home,env:{PATH:bin}})
    workspaces.push(ws)
    const a = await rpc('AgentService.Save',{workspaceId:ws.id,command:'codex',name:nickname})
    profiles.push({agentId:a.id,nickname,departmentId:deps[i].id,title:i ? '运营负责人':'后端工程师',duty:i ? '运营排期':'负责结算和支付接口'})
  }
  await rpc('OrchService.SaveRoomDirectory',{revision:0,groups:[],profiles,departments:deps})
  await rpc('OrchService.SaveConfig',{enabled:true,patrolMinutes:0})
  await rpc('LLMService.SaveConfig',{baseUrl:origin,embedModel:'offline'})
  fs.writeFileSync(bin+'/codex',`#!/usr/bin/python3
import sys
assert sys.argv[1:]==['exec','-s','read-only','-']
phase=sys.stdin.readline().strip()
msg=sys.stdin.read()
open('calls','a').write(phase+'\\n')
if phase=='KNOWLEDGE_LOOKUP':
    assert '结算和支付' in msg
    print('{"query":"库存不足"}')
else:
    assert phase=='ROOM_CHAT' and '409' in msg and 'NEVER_SEND' not in msg
    print('库存不足时返回 409，提示用户调整数量后再提交。[K1]')
`,{mode:0o700})
  const file = (name,text) => ({name,mimeType:'text/plain',buffer:Buffer.from(text)})
  const company = {scope:'company',scopeId:''}
  const dept = {scope:'department',scopeId:deps[0].id}
  const project = {scope:'project',scopeId:projectId}
  const add = async (scope,name,body) => {
    const f = await rpc('OrchService.KnowledgeImport',{...scope,name,data:Buffer.from(body).toString('base64')})
    return rpc('OrchService.KnowledgeEnable',{...scope,id:f.id,version:f.version,enabled:true})
  }
  await add(dept,'接口联调规范.md','支付接口联调前，核对订单状态与重复请求处理。')
  await add(project,'订单接口约定.md','支付请求遇到库存不足返回 409，用户调整数量后再提交。')
  await add({...project,scopeId:other},'运营手册.md','支付数据 NEVER_SEND 仅用于周报。')
  for (const phone of [false,true]) {
    await rpc('TreeService.SetSetting','theme',phone?'macos-dark':'macos-light')
    const page = await browser.newPage({viewport:phone?{width:402,height:900}:{width:1440,height:1020},
      deviceScaleFactor:phone?2:1.25,hasTouch:phone,isMobile:phone,serviceWorkers:'block'})
    const errors = []
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(15000)
    const $ = s=>page.locator(s)
    const shot = async name=>{
      if (!process.env.SHOTS) return
      await page.mouse.move(2,2)
      await page.waitForTimeout(320)
      await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone':'desktop')+'-library-'+name+'.png'})
    }
    const approve = ()=>$('.am-confirm button').last().click()
    const find = async q=>{
      await $('.rl-query').fill(q)
      await $('.rl-search').click()
      await $('.rl-results').waitFor()
    }
    const open = async ()=>{
      await $('.rw-tabs button').nth(2).click()
      await $('.rl-input').waitFor({state:'attached'})
    }
    try {
      await page.addInitScript(v=>localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      if (phone) await $('.rw-channel').filter({ hasText: '全员工作群' }).click()
      await open()
      if (!phone) {
        await $('.rl-semantic').check()
        await $('.rl-input').setInputFiles([
          file('研发交付手册.md','# 支付验收\n所有改动需通过联调与验收，再提交上线审批。'),
          file('产品术语表.csv','字段,中文说明\namount,支付金额\norder_id,订单号'),
          file('损坏的文档.docx','not a zip'),
          file('研发交付手册副本.md','# 支付验收\n所有改动需通过联调与验收，再提交上线审批。'),
        ])
        await $('.rl-clear').waitFor()
        assert.equal(await $('.rl-upload[data-state=done]').count(),2)
        assert.equal(await $('.rl-upload[data-state=failed]').count(),2)
        assert.equal(await $('.rl-file[data-enabled=false]').count(),2)
        await shot('batch')
        await $('.rl-clear').click()
        await $('.rl-semantic').uncheck()
        await $('.rl-all').check()
        await $('.rl-enable-selected').click()
        await approve()
        await $('.rl-file[data-enabled=true]').nth(1).waitFor()
        const row=$('.rl-file').filter({hasText:'产品术语表'})
        await row.locator('.rl-preview').click()
        await $('.rl-page').first().waitFor()
        await shot('preview')
        await row.locator('.rl-preview').click()
        await page.reload()
        await open()
      }
      await $('.rl-file').nth(1).waitFor()
      await shot('overview')
      await find('支付')
      await $('.rl-hit').nth(1).waitFor()
      await $('.rl-as-agent').click()
      await $('.rl-employee').selectOption(profiles[0].agentId)
      await find('支付')
      assert.equal(await $('.rl-hit').count(),4)
      assert.doesNotMatch(await $('.rl-results').innerText(),/NEVER_SEND/)
      assert.equal(await $('.rl-hit[data-scope=department]').count(),1)
      assert.equal(await $('.rl-hit[data-scope=project]').count(),1)
      await shot('agent')
      await $('.rl-employee').selectOption(profiles[1].agentId)
      assert.equal(await $('.rl-hit').count(),0)
      await find('支付')
      assert.equal(await $('.rl-hit[data-scope=department]').count(),0)
      assert.doesNotMatch(await $('.rl-results').innerText(),/409|接口联调规范/)
      await $('.rl-back').click()
      await $('.rw-tabs button').first().click()
      if (!phone) {
        await $('.rw-entry textarea').fill('@阿岚 订单遇到缺货，应该怎么处理？')
        await $('.kfa-check').check()
        await $('.rw-send-group .rw-primary').click()
        assert.match(await $('.am-confirm').innerText(),/订单接口约定/)
        assert.doesNotMatch(await $('.am-confirm').innerText(),/运营手册/)
        assert.equal(fs.existsSync(home+'/calls'),false)
        await approve()
        await $('.kfa-ref').first().waitFor()
        assert.equal(fs.readFileSync(home+'/calls','utf8'),'KNOWLEDGE_LOOKUP\nROOM_CHAT\n')
      }
      await $('.kfa-ref').first().click()
      await $('.kfa-excerpt p').waitFor()
      assert.match(await $('.kfa-excerpt').innerText(),/409/)
      await shot('source')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false)
      if (phone) {
        // Another client moved the workspace to a different project with
        // the same name. An already open passage must disappear immediately.
        await rpc('TreeService.SaveWorkspace',{...workspaces[0],projectId:other})
        await $('.kfa-excerpt').waitFor({state:'detached'})
        await $('.kfa-ref').first().click()
        await $('.kfa-excerpt').filter({hasText:'原文不可用'}).waitFor()
        assert.doesNotMatch(await $('.kfa-excerpt').innerText(),/409/)
        const moved=await rpc('OrchService.KnowledgeForAgent',{agentId:profiles[0].agentId,query:'支付'})
        assert.ok(moved.hits.some(row=>row.scopeId===other))
        assert.ok(!moved.hits.some(row=>row.scopeId===projectId))
        await open()
        const row=$('.rl-file').filter({hasText:'产品术语表'})
        await row.locator('.rl-toggle').click()
        await $('.rl-file[data-enabled=false]').waitFor()
        await row.locator('.rl-remove').click()
        await approve()
        await row.waitFor({state:'detached'})
        assert.equal((await rpc('OrchService.KnowledgeList',company)).length,1)
      }
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'phone scoped search, citation revoked on workspace transfer, disable and delete':'desktop batch, offline fallback, partial failures, approval, isolated search and active lookup')
    }catch(e){
      await shot('failed')
      console.error(errors,(await $('body').innerText()).slice(-1100))
      throw e
    }finally{await page.close()}
  }
}).catch(e=>{console.error(e);process.exitCode=1})
