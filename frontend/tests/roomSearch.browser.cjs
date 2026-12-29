// Search destinations use the real encrypted room store. Only a local
// manual draft is created. No model, SSH connection or agent is started.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, home, origin, token }) => {
  const host = await rpc('ServerService.AddLocal', '本机开发')
  const project = await rpc('TreeService.SaveProject', { name:'支付项目' })
  const ws = await rpc('TreeService.SaveWorkspace', { name:'支付研发', remotePath:home, projectId:project.id, serverId:host.id })
  const staff = []
  for (const name of ['星野','叶舟']) staff.push(await rpc('AgentService.Save', {workspaceId:ws.id, name, command:'codex'}))
  const dept = {id:randomUUID(),name:'研发一部'}
  const doc = {id:randomUUID(),title:'接口文档',body:'网关回滚约定',departmentId:dept.id,enabled:true}
  const saved = await rpc('OrchService.SaveRoomDirectory', {revision:0, profiles:[], departments:[dept], knowledge:[doc],
    groups:[{id:randomUUID(),name:'支付联调',projectId:project.id,memberIds:staff.map(p => p.id),leaderId:staff[0].id}]})
  const room = saved.groups[0]
  const early = await rpc('OrchService.RoomPost',room.id,'请核对原始验收编号')
  for (let i=0; i<52; i++) await rpc('OrchService.RoomPost',room.id,'后续进度 '+i)
  await rpc('OrchService.SaveConfig',{enabled:true,patrolMinutes:0})
  const draft = await rpc('OrchService.TeamPlan', {
    roomId:room.id,directoryRevision:saved.revision,mode:'parallel',planner:'manual',goal:'确认网关并发上限',
    assignments:[{instruction:'复核并发测试',readOnly:true,dependsOn:[]}],
    members:[{agentId:staff[0].id,role:'技术经理',workspaceId:ws.id,projectId:project.id,serverId:host.id}],
  })
  const template = {id:randomUUID(),roomId:room.id,name:'支付回归模板',rules:'交接时写清证据和待验证项。',clarify:true,maxQuestions:2,
    steps:[
      {name:'设计',role:'开发',agentId:staff[0].id,readOnly:true,dependsOn:[],instruction:'复核接口。'},
      {name:'验收',role:'测试',agentId:staff[1].id,readOnly:true,gate:true,dependsOn:[1],instruction:'核对证据。'},
    ]}
  const catalog = await rpc('OrchService.WorkflowCatalog')
  await rpc('OrchService.SaveWorkflowCatalog',catalog.revision,catalog.directoryRevision,room.id,[template],'')
  const file = await rpc('OrchService.KnowledgeImport',{scope:'project',scopeId:project.id,name:'测试规范.md',
    data:Buffer.from('明确同步边界与责任人。\n'.repeat(500)).toString('base64')})
  assert(file.chunks>1)
  const find = async (kind, query) => {
    const result = await rpc('OrchService.GlobalSearch',query,'')
    const hit = result.hits.find(h => h.kind===kind)
    assert(hit,'missing '+kind+' match')
    return hit
  }
  const message = await find('message','原始验收编号')
  const task = await find('task','网关并发上限')
  assert.equal(task.id,draft.id)
  const workflow = await find('workflow',template.name)
  const note = await find('knowledge',doc.title)
  const attachment = await find('file',file.name)
  for (const phone of [false,true]) {
    const page = await browser.newPage({ viewport:phone?{width:390,height:844}:{width:1360,height:860},
      isMobile:phone, hasTouch:phone, serviceWorkers:'block' })
    const errors = [], requests = []
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/api/call', route => {
      const method = route.request().postDataJSON().name.split('.').at(-1)
      requests.push(method)
      if (['TeamStart','TeamPlan','TeamRetry','RoomPost','RoomChat','BossSpeak','DeliveryStart','Connect','SaveConfig'].includes(method)) {
        errors.push(method)
        return route.abort()
      }
      return route.continue()
    })
    const $ = selector => page.locator(selector)
    const locate = detail => page.evaluate(hit => {
      window.dispatchEvent(new CustomEvent('agentmux:locate', {detail:hit}))
    }, detail)
    try {
      await page.addInitScript(value => localStorage.setItem('agentmux.token',value),token)
      await page.goto(origin)
      if (phone) await $('.rw-channel').filter({ hasText: '全员工作群' }).click()
      await $('.rw-box textarea').fill('保留全员群草稿')
      await locate(message)
      await $('.rw-name h1').filter({hasText:room.name}).waitFor()
      const first = $('[id="rw-post/'+early.id+'"]')
      await first.waitFor()
      await $('.rw-older').waitFor()
      assert.equal(await first.count(),1)
      await $('.rw-older').click()
      await $('.rw-message').filter({hasText:'后续进度 0'}).waitFor()
      assert.equal(await first.count(),1)
      await locate(task)
      await $('.pm-focused[data-run="'+draft.id+'"]').filter({hasText:draft.goal}).waitFor()
      await locate(workflow)
      const pick = $('.wc-top .wf-template select:visible')
      await pick.waitFor()
      assert.equal(await pick.inputValue(),template.id)
      await $('.wc-exit:visible').click()
      await locate(note)
      await $('.rk-document[data-id="'+doc.id+'"] .rk-read[aria-expanded=true]').waitFor()
      assert.equal(await $('.rk-department select').inputValue(),dept.id)
      await locate({...attachment,part:2})
      await $('.rl-page[data-id="'+file.id+'"][data-number="2"]').first().waitFor()
      assert.equal(await $('.rk-project select').inputValue(),project.id)
      assert.equal(await $('.rl-page').first().getAttribute('data-number'),'2')
      await locate({kind:'employee',id:staff[1].id})
      await $('.emp-card h2').filter({hasText:staff[1].name}).waitFor()
      await $('.emp-close').click()
      assert.equal(await $('.rw-box textarea').inputValue(),'保留全员群草稿')
      const before = requests.filter(n => n==='RoomMessage').length
      await locate({...message,scopeStamp:'retired'})
      await page.getByText('搜索结果已更新或不可用，请重新搜索。',{exact:true}).first().waitFor()
      assert.equal(requests.filter(n => n==='RoomMessage').length,before)
      assert.equal(await $('.rw-box textarea').inputValue(),'保留全员群草稿')
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'phone':'desktop','old message paging, group run, workflow, scoped note and file passage, employee, draft and retired scope')
    } catch (e) {
      console.error(errors,(await $('body').innerText()).slice(-650))
      throw e
    } finally { await page.close() }
  }
}).catch(e => {console.error(e);process.exitCode=1})
