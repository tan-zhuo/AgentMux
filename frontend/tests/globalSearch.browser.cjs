// node frontend/tests/globalSearch.browser.cjs /path/to/headless-agentmux
// Real temporary DB, no external provider or SSH access.
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const withCore=require('./core-fixture.cjs')

withCore(async({browser,rpc,home,origin,token})=>{
  const host=await rpc('ServerService.AddLocal','北辰研发机')
  const group=await rpc('ServerService.UpdateHostGroups',{
    action:'create',revision:(await rpc('ServerService.HostGroups')).revision,name:'华东测试组',serverIds:[host.id],
  })
  const project=await rpc('TreeService.SaveProject',{name:'北辰商城',description:'移动端电商与库存管理'})
  const ws=await rpc('TreeService.SaveWorkspace',{name:'北辰客户端',projectId:project.id,serverId:host.id,remotePath:home})
  const users=[]
  for(const name of ['小禾','蓝星']) users.push(await rpc('AgentService.Save',{workspaceId:ws.id,name,command:'codex'}))
  const directory=await rpc('OrchService.SaveRoomDirectory',{revision:0,departments:[],knowledge:[],profiles:[],
    groups:[{id:randomUUID(),name:'北辰设计评审',projectId:project.id,memberIds:users.map(p=>p.id),leaderId:users[0].id}]})
  const room=directory.groups[0]
  const post=await rpc('OrchService.RoomPost',room.id,'北辰的订单页原型已交给前端，等设计确认空状态。')
  for(let i=1;i<=10;i++)await rpc('OrchService.RoomPost',room.id,'评审意见 '+i)
  for(const phone of [false,true]){
    const viewport=phone?{width:390,height:844}:{width:1410,height:920}
    const page=await browser.newPage({viewport,isMobile:phone,hasTouch:phone,serviceWorkers:'block'})
    page.setDefaultTimeout(10000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    let fail=false,release,notify
    const waiting=new Promise(resolve=>release=resolve)
    const pending=new Promise(resolve=>notify=resolve)
    await page.route('**/api/call*',async route=>{
      const {name,args}=route.request().postDataJSON()
      if(/\.(Connect|Start|PluginRun|PluginGenerate|PluginProbe|TeamPlan|TeamStart|RoomPost|SaveConfig)$/.test(name)){
        errors.push(name);return route.abort()
      }
      if(name.endsWith('GlobalSearch')){
        if(fail)return route.fulfill({status:503,body:'unavailable'})
        if(args[0]==='延迟请求'){
          notify()
          await waiting
          return route.fulfill({json:{hits:[{kind:'message',id:'777',title:'错误的过时响应'}],next:''}})
        }
      }
      await route.continue()
    })
    const $=s=>page.locator(s)
    const input=$('.gs-search input')
    const hit=k=>$('.gs-result[data-kind='+k+']')
    async function open(q){
      if(phone) {
        if(await $('.mx-back').isVisible()) await $('.mx-back').click()
        await $('.ph-nav button').filter({hasText:'更多'}).click()
      }
      await $('[data-global-search]:visible').first().click()
      await input.fill(q)
    }
    async function shot(name){
      if(!process.env.SHOTS)return
      await page.mouse.move(0,0)
      await page.evaluate(()=>document.fonts.ready)
      await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone-':'desktop-')+name+'.png'})
    }
    try{
      await page.addInitScript(v=>localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      if(phone)await $('.rw-channel').filter({hasText:'全员工作群'}).click()
      await $('.rw-box textarea').fill('保留我的草稿')
      if(!phone){
        const trigger=await $('.dr-title [data-global-search]').boundingBox()
        assert(Math.abs(trigger.x+trigger.width/2-viewport.width/2)<1 && trigger.y<40)
        await page.keyboard.press('Control+k')
        await input.waitFor()
        await $('.gs-categories [data-commands]').click()
        await $('.am-command').first().waitFor()
        await $('.am-palette .gs-btn').click()
        await input.press('Escape')
      }
      await open('北辰')
      for(const k of ['project','workspace','room','host','message'])await hit(k).first().waitFor()
      const r=await $('.gs-panel').boundingBox()
      assert(Math.abs(r.x+r.width/2-viewport.width/2)<1 && r.y>0 && r.y<viewport.height/4)
      await shot('search')
      await $('.gs-categories button').filter({hasText:'消息'}).click()
      assert.equal(await hit('project').count(),0)
      await input.fill('评审意见')
      await $('.gs-info button').filter({hasText:'继续搜索'}).click()
      await hit('message').locator('b').filter({hasText:/^评审意见 1$/}).waitFor()
      assert.equal(await hit('message').locator('small').filter({hasText:room.name}).count(),10)
      await input.fill('延迟请求')
      await Promise.race([pending,page.waitForTimeout(3000).then(()=>{throw Error('request did not start')})])
      await input.fill('订单页原型')
      await hit('message').filter({hasText:'订单页原型'}).waitFor()
      release()
      await input.press('Enter')
      await $('[id="rw-post/'+post.id+'"]').waitFor()
      await $('.rw-name h1').filter({hasText:room.name}).waitFor()
      await open('小禾')
      await hit('employee').click()
      await $('.emp-card h2').filter({hasText:'小禾'}).waitFor()
      await $('.emp-close').click()
      assert.equal(await $('.rw-box textarea').inputValue(),'保留我的草稿')
      await open('北辰客户端')
      await hit('workspace').click()
      await $('.pj-workspace').waitFor()
      assert.equal(await $('.pj-workspace').inputValue(),ws.id)
      await open('华东测试组')
      await hit('group').click()
      await page.waitForFunction(id=>document.querySelector('.fi-group')?.value===id,group.groups[0].id)
      await open('北辰研发机')
      await hit('host').filter({hasText:host.name}).click()
      await $(phone?'.ph-list h1:visible':'.d-host-detail').filter({hasText:host.name}).waitFor()
      await open('监控大屏')
      await hit('page').click()
      await $('.fi-monitor').waitFor()
      await open('AI 云环境')
      await hit('page').click()
      await $('.fi-area[data-view=cloud]').waitFor()
      fail=true
      await open('原型')
      await $('.gs-info button').filter({hasText:'重试'}).waitFor()
      assert.equal(await hit('account').count(),4)
      fail=false
      await $('.gs-info button').click()
      await hit('message').first().waitFor()
      await input.fill('ＦＩＧＭＡ')
      await hit('account').filter({hasText:'Figma'}).click()
      await $('.aa-plugin-group').waitFor()
      assert.equal(await $('.aa-search input').inputValue(),'Figma')
      assert.equal(await $('.aa-row').count(),1)
      await shot('figma')
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'phone':'desktop','global search and scoped destinations, paging, cancel, retry, no write or external actions')
    }catch(e){
      console.error(errors,(await $('body').innerText()).slice(-680))
      throw e
    }finally{release();await page.close()}
  }
}).catch(e=>{console.error(e);process.exitCode=1})
