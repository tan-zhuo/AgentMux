// Private Linux core. One real manual draft, with simulated activity and additional task states.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

withCore(async ({browser, rpc, origin, token, home}) => {
  const names = ['星图商城', '商户工作台', '支付网关', '数据分析平台', '客户支持中心', '移动端改版']
  // A first project can be created before configuring any host.
  const start = await browser.newPage({ viewport:{width:1280,height:800}, serviceWorkers:'block' })
  start.setDefaultTimeout(12000)
  await start.addInitScript(v=>localStorage.setItem('agentmux.token',v),token)
  await start.goto(origin)
  await start.locator('.mx-strip nav button').filter({hasText:'项目'}).click()
  await start.locator('.pj-empty').waitFor()
  assert.equal(await start.locator('.pj-create').count(),1)
  await start.locator('.pj-create').click()
  await start.getByPlaceholder('checkout-service').fill(names[5])
  await start.getByRole('button',{name:'保存',exact:true}).click()
  await start.locator('.pj-header h1').filter({hasText:names[5]}).waitFor()
  await start.locator('.pj-history-back:visible').click()
  await start.locator('.pj-open').filter({hasText:names[5]}).waitFor()
  const disposable = await rpc('TreeService.SaveProject',{name:'可删除项目'})
  await start.reload()
  await start.locator('.mx-strip nav button').filter({hasText:'项目'}).click()
  const temp = start.locator('.pj-card[data-project="'+disposable.id+'"]')
  await temp.locator('.pj-delete').click()
  await start.locator('[role=alertdialog]').filter({hasText:disposable.name}).waitFor()
  await start.keyboard.press('Escape')
  await temp.locator('.pj-open').click()
  await start.locator('.pj-header .pj-delete').click()
  await start.getByRole('alertdialog').getByRole('button',{name:'删除项目'}).click()
  await start.locator('.pj-open').filter({hasText:names[5]}).waitFor()
  assert.equal(await temp.count(),0)
  await start.close()
  const first = (await rpc('TreeService.Snapshot')).projects[0]
  const host = await rpc('ServerService.AddLocal', '内部机器名称')
  const projects = [], groups = [], states = []
  const activity = ['wwirq','wir','iiww','wwwq','r','']
  for (const [i, name] of names.entries()) {
    const p = name===first.name ? first : await rpc('TreeService.SaveProject', { name })
    projects.push(p)
    if (!activity[i]) continue
    const ws = await rpc('TreeService.SaveWorkspace',{name:name + '研发',remotePath:home,projectId:p.id,serverId:host.id})
    const memberIds = []
    for (let k=0;k<activity[i].length;k++) {
      const name = ['接口设计','交互实现','集成测试','质量评审','运维支持'][k]
      const a = await rpc('AgentService.Save', {workspaceId:ws.id, name:p.name+name, command:['codex','claude','gemini'][k%3]})
      memberIds.push(a.id)
      states.push([a.id,activity[i][k]])
    }
    if (i<4) groups.push({ id:randomUUID(), name:name+'项目群', projectId:p.id, memberIds, leaderId:memberIds[0] })
  }
  const directory = await rpc('OrchService.RoomDirectory')
  const saved = await rpc('OrchService.SaveRoomDirectory', {...directory, groups})
  await rpc('OrchService.SaveConfig',{enabled:true,patrolMinutes:0})
  const snapshot = await rpc('TreeService.Snapshot')
  const group = groups[0], ws = snapshot.workspaces.find(w=>w.projectId===group.projectId)
  const planned = await rpc('OrchService.TeamPlan', {
    roomId:group.id, directoryRevision:saved.revision, mode:'parallel', planner:'manual', goal:group.name+'需求评审',
    assignments:[{instruction:'核对支付接口参数',readOnly:true,dependsOn:[]}],
    members:[{agentId:group.leaderId, role:'技术经理', workspaceId:ws.id, projectId:group.projectId,serverId:host.id}],
  })
  const realRows = await rpc('OrchService.ProjectTeams',group.projectId,group.id,'pending')
  assert.equal(realRows[0].id,planned.id)
  assert.deepEqual(await rpc('OrchService.ProjectTeamCounts'),[{projectId:group.projectId,roomId:group.id,count:1,status:'draft'}])
  const activityMap = new Map(states)
  snapshot.agents = snapshot.agents.map(agent => {
    const a = activityMap.get(agent.id)
    return {...agent,status:'running',activity:a==='i'?'input':a==='w'?'working':'quiet',attention:a==='r'?'done':''}
  })
  const jobs = groups.map((g,i)=>({id:randomUUID(),roomId:g.id,projectId:g.projectId,goal:g.name+'需求评审',status:['todo','failed','review','accepted'][i],updatedAt:Date.now(),revision:1,chat:false}))
  jobs[0]=realRows[0]
  for (const [i,status,goal] of [[1,'running','登录接口联调'],[2,'running','核对结算规则'],[2,'accepted','支付回调验签'],[3,'accepted','报表筛选器'],[3,'accepted','权限范围确认']]) {
    jobs.push({...jobs[i], id:randomUUID(), status, goal})
  }
  const realTrend = await rpc('OrchService.ProjectTeamTrend',group.projectId,7,'UTC')
  assert.equal(realTrend.days.at(-1).created,1)
  assert.equal((await rpc('OrchService.ProjectTeamDetails',group.projectId,group.id,'pending',realTrend.days.at(-1).date,false,'UTC'))[0].id,planned.id)
  const day = i=>new Date(Date.now()-86400000*i).toISOString().slice(0,10)
  const offsets = [0,5,3,4,0,2,3,1,5]
  jobs.forEach((j,i)=>{ j.date=day(offsets[i]); j.stale=i===1; if (j.stale)j.updatedAt-=86400000*2 })
  const breakdown = jobs.map(({roomId,projectId,status})=>({roomId,projectId,status,count:1}))
  jobs.push({...jobs[0], id:randomUUID(), chat:true, goal:'聊天不计入任务'})
  for(const phone of [false,true]) {
    const page = await browser.newPage({viewport:phone?{width:390,height:844}:{width:1280,height:838},isMobile:phone,hasTouch:phone,serviceWorkers:'block'})
    const errors = []
    let failCounts = false
    page.setDefaultTimeout(14000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/api/call*',route=>{
      const name = route.request().postDataJSON().name.split('.').slice(-2).join('.')
      if(name==='TreeService.Snapshot')return route.fulfill({json:snapshot})
      if(name==='AgentService.Logs')return route.fulfill({json:'接口参数已经核对完毕。\n是否继续进行回归测试？'})
      if(name==='ServerService.Connections')return route.fulfill({json:[{serverId:host.id,connected:true,leases:0}]})
      if(name==='OrchService.ProjectTeamCounts')return route.fulfill(failCounts?{status:503,body:'fixture unavailable'}:{json:breakdown})
      if(name==='OrchService.ProjectTeamTrend') {
        const [project,n] = route.request().postDataJSON().args
        const all=jobs.filter(j=>!j.chat && (!project||j.projectId===project))
        return route.fulfill({json:{stale:all.filter(j=>j.stale).length,days:Array.from({length:n},(_,i)=>{
          const date=day(n-i-1), rows=all.filter(j=>j.date===date)
          return {date, created:rows.length,accepted:rows.filter(j=>j.status==='accepted').length}
        })}})
      }
      if(name==='OrchService.ProjectTeamDetails') {
        const [project, room, bucket, date, stale] = route.request().postDataJSON().args
        const filtered = jobs.filter(j=>(!date||j.date===date)&&(!stale||j.stale)&&(!project||j.projectId===project) && (!room||j.roomId===room) &&
          (!bucket||bucket===(['todo','draft'].includes(j.status)?'pending':j.status)))
        return route.fulfill({json:filtered})
      }
      if(/\.(TeamStart|Start|LaunchDeploy|TeamSubmit)$/.test(name)){ errors.push(name); return route.abort() }
      return route.continue()
    })
    const $=selector=>page.locator(selector)
    const shot=async name=>{
      if(!process.env.SHOTS)return
      await page.mouse.move(1,1)
      await page.evaluate(()=>document.fonts.ready)
      await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone':'desktop')+'-'+name+'.png'})
    }
    const nav = $(phone?'.ph-nav button':'.mx-strip nav button')
    const back = $('.pj-history-back:visible')
    const chart = async i=>{ if (phone) await $('.pj-chart-tabs button').nth(i).click() }
    const rows = $('.pj-person:visible')
    const entry= i=>$('.pj-card[data-project="'+projects[i].id+'"]')
    const check = async () => assert.deepEqual(await $('.pj-dashboard,.pj-scroll,.pj-body,.pj-kpis,.pj-kpi,.pj-panel,.pj-plots,.pj-agents,.pj-frame,.pj-tools,.pj-card,.pj-header,.pj-title,.pj-status').evaluateAll(xs =>
      xs.filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+2).map(el=>el.className)),[])
    try {
      // Avoid replacing the simulated workload with the real core's idle agents on a poll.
      await page.addInitScript(v=>{
        localStorage.setItem('agentmux.token',v)
        window.EventSource = class { close() {} }
      },token)
      await page.goto(origin)
      await nav.filter({hasText:'项目'}).click()
      await entry(0).locator('.pj-chats button').waitFor()
      assert.equal(await nav.filter({hasText:'任务'}).count(),0)
      assert.equal(await $('.pj-open').count(),6)
      assert.equal(await $('.mx-places:visible').count(),0)
      assert.deepEqual(await $('.pj-stat strong').allTextContents(),['17','8','4','3'])
      assert(!((await $('.pj-dashboard').innerText()).includes(host.name)))
      await chart(1)
      await $('.pj-metrics button[data-bucket=failed]:enabled').waitFor()
      assert.deepEqual(await $('.pj-metrics strong').allTextContents(),['1','2','1','4','1','0'])
      await chart(0)
      await $('.pj-plot button').nth(6).waitFor()
      if (phone) assert((await $('.pj-card').first().boundingBox()).y < 700)
      assert.deepEqual(await $('.pj-kpi strong').allTextContents(),['6','9','44%','1','1'])
      await check()
      await shot('projects')
      await $('.pj-screen').click()
      await $('.pj-frame[data-screen]').waitFor()
      await shot('project-wall')
      await $('.pj-screen').click()
      await $('.pj-period button').last().click()
      await $('.pj-plot button').nth(29).waitFor()
      await $('.pj-plot button').last().click()
      await $('.pj-job').first().waitFor()
      assert.equal(await $('.pj-job').count(),2)
      await $('.pj-kpi').nth(3).click()
      await $('.pj-job').filter({hasText:'商户工作台项目群需求评审'}).waitFor()
      assert.equal(await $('.pj-job').count(),1)
      await $('.pj-period button').first().click()
      await chart(1)
      await $('.pj-metrics button[data-bucket=failed]').click()
      await $('.pj-job-open').first().waitFor()
      assert.equal(await $('.pj-job-open').count(),1)
      assert.match(await $('.pj-job-open').innerText(),/商户工作台项目群需求评审/)
      await $('.pj-bucket').selectOption('pending')
      await $('.pj-job-open').filter({hasText:'星图商城项目群需求评审'}).waitFor()
      await chart(0)
      await $('.pj-tabs button').first().click()
      await entry(5).locator('.pj-pin').click()
      assert.equal(await $('.pj-card').first().getAttribute('data-project'),projects[5].id)
      await entry(5).locator('.pj-pin').click()
      await $('.pj-search input').fill('星图商城集成测试')
      assert.equal(await $('.pj-open').count(),1)
      await $('.pj-search input').fill('')
      await entry(2).locator('.pj-open').click()
      await $('.pj-job').nth(2).waitFor()
      assert.equal(await $('.pj-kpi strong').nth(1).innerText(),'3')
      await $('.pj-scroll').evaluate(el=>el.scrollTop=0)
      await shot('project-detail')
      await back.click()
      await entry(0).locator('.pj-orders').click()
      await $('.pj-job-open').first().waitFor()
      assert.equal(await $('.pj-job-open').count(),1)
      assert.match(await $('.pj-job-open').innerText(),/星图商城项目群需求评审/)
      await shot('project-orders')
      await $('.pj-history-back').click()
      await entry(0).locator('.pj-open').click()
      await $('.pj-job-open').filter({hasText:planned.goal}).click()
      await $('p:visible').filter({hasText:planned.goal}).waitFor()
      await shot('project-plan')
      await nav.filter({hasText:'项目'}).click()
      await entry(0).locator('.pj-open').click()
      await $('.pj-to-agents').click()
      await rows.first().waitFor()
      assert.equal(await rows.count(),5)
      await rows.first().scrollIntoViewIfNeeded()
      await shot('project-control')
      assert.equal(await $('.mx-places .d-nav-item').filter({hasText:host.name}).count(),0)
      assert(!(await rows.allInnerTexts()).join('').includes(host.name))
      assert.equal(await $('select[aria-label=全部主机]:visible').count(),0)
      await back.click()
      await entry(4).locator('.pj-open').click()
      await rows.first().waitFor()
      assert.equal(await rows.count(),1)
      assert((await rows.first().innerText()).includes('客户支持中心'))
      await back.click()
      await chart(2)
      await $('.pj-stat[data-state=waiting]').click()
      await rows.first().waitFor()
      assert.equal(await rows.count(),4)
      await $('.pj-tabs button').first().click()
      await entry(5).locator('.pj-open').click()
      await back.waitFor()
      assert.equal(await rows.count(),0)
      if(phone)await page.evaluate(()=>window.dispatchEvent(new Event('agentmux:back',{cancelable:true})))
      else await back.click()
      await $('.pj-to-agents').click()
      await rows.first().waitFor()
      assert.equal(await rows.count(),17)
      await $('.pj-tabs button').first().click()
      await entry(1).locator('.pj-delete').click()
      await page.getByRole('alertdialog').waitFor()
      await page.keyboard.press('Escape')
      await entry(1).locator('.pj-chats button').click()
      await $('.rw-name h1:visible').filter({hasText:groups[1].name}).waitFor()
      if(phone)await $('.mx-back').click()
      await nav.filter({hasText:'项目'}).click()
      await $('.pj-dashboard').waitFor()
      for(const width of phone?[320,430]:[900,1060,1440]){
        await page.setViewportSize({width,height:820})
        await check()
      }
      failCounts = true
      await $('.pj-header .am-icon-btn').first().click()
      await $('.pj-warning').filter({hasText:'无法读取群任务统计'}).waitFor()
      assert.equal(await $('.pj-metrics strong').first().textContent(),'–')
      assert.equal(await $('.pj-stat strong').first().textContent(),'17')
      failCounts = false
      await $('.pj-warning button').click()
      await chart(1)
      await $('.pj-metrics button[data-bucket=failed]:enabled').waitFor()
      assert.equal((await rpc('OrchService.TeamGet',planned.id)).status,'draft')
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'phone':'desktop','projects, task scopes, empty project, linked group jobs, chat jump, responsive layout')
    } catch(e) {
      console.error(errors,(await $('body').innerText()).slice(-650))
      await shot('projects-failure')
      throw e
    } finally {await page.close()}
  }
}).catch(e=>{console.error(e);process.exitCode=1})
