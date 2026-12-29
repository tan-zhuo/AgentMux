// Isolated profile. Real service for group writes, simulated remote hosts for scale.
const assert = require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const withCore=require('./core-fixture.cjs')

withCore(async({browser,rpc,origin,token})=>{
  const local=await rpc('ServerService.AddLocal','研发本机')
  const initial=await rpc('TreeService.Snapshot')
  const groupNames=['订单服务 · 生产','北京 · 数据库','海外 · 网关','智能推理集群','上海 · 测试','研发 · 构建','华南 · 灰度']
  const groups=groupNames.map(name=>({id:randomUUID(),name}))
  const membership={}
  const servers=Array.from({length:1507},(_,i)=>{
    const id='fleet-'+i
    if(i%14!==0) membership[id]=groups[i%groups.length].id
    return {...local,kind:i%80===0?'desktop':'ssh',name:['gateway','orders','db','node','runner'][i%5]+'-'+String(i).padStart(4,'0'),id,host:'host-'+i+'.invalid',username:'ops',port:22}
  })
  const connections=servers.map((s,i)=>({serverId:s.id,connected:i%13!==0,leases:0}))
  for(const phone of [false,true]){
    const prefix=phone?'phone':'desktop'
    const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1440,height:930},isMobile:phone,hasTouch:phone,serviceWorkers:'block'})
    const errors=[]
    const $=sel=>page.locator(sel)
    const shot=async label=>{
      if(!process.env.SHOTS)return
      await page.mouse.move(0,0)
      await page.evaluate(()=>document.fonts.ready)
      await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+prefix+'-'+label+'.png'})
    }
    page.on('pageerror',err=>errors.push(err.message))
    page.setDefaultTimeout(16000)
    const open=async()=>{
      await page.goto(origin)
      await $(phone?'.ph-nav button':'.mx-strip nav button').filter({hasText:phone?'资源':'主机'}).first().click()
      await $('.fi-group:enabled').waitFor()
    }
    const dialog=$('dialog.fi-dialog')
    const submit=async()=>{
      await dialog.locator('button[type=submit]').click()
      await dialog.waitFor({state:'detached'})
    }
    try{
      await page.addInitScript(token=>localStorage.setItem('agentmux.token',token),token)
      await open()
      await $('.fi-batch').click()
      await $('.fi-select-all').click()
      await $('.fi-selection .fi-create').click()
      await dialog.locator('input').fill('研发集群')
      await submit()
      const saved=await rpc('ServerService.HostGroups')
      assert.equal(saved.membership[local.id],saved.groups[0].id)
      await $('.fi-rename').click()
      await dialog.locator('input').fill('华东研发')
      await submit()
      await open()
      await $('.fi-group').selectOption(saved.groups[0].id)
      await $('.fi-delete').click()
      await dialog.getByText('华东研发',{exact:true}).waitFor()
      await submit()
      assert.equal((await rpc('ServerService.HostGroups')).groups.length,0)
      assert.equal((await rpc('TreeService.Snapshot')).servers[0].id,local.id)
      const sampled=new Set()
      let moved=[]
      await page.route('**/api/call*',route=>{
        const {name,args}=route.request().postDataJSON()
        const json=data=>route.fulfill({json:data})
        if(name.endsWith('TreeService.Snapshot'))return json({...initial,servers})
        if(name.endsWith('ServerService.HostGroups'))return json({revision:'test',groups,membership})
        if(name.endsWith('ServerService.UpdateHostGroups')){
          moved=args[0].serverIds
          return json({revision:'test',groups,membership})
        }
        if(name.endsWith('ServerService.Connections'))return json(connections)
        if(name.endsWith('MetricsService.Fleet')){
          return json(args[0].map(serverId=>{
            const n=Number(serverId.slice(6))
            if(n%80===0||n%13===0||args[0].length>6)errors.push('invalid sample '+serverId)
            sampled.add(serverId)
            return n%29===0?{serverId}:{serverId,cpu:n*41%97,memory:n*27%96,disk:n*13%95,load:2.7,cores:8,total:16*2**30,mount:'/'}
          }))
        }
        if(/\.(Connect|Start|Test|Launch)$/.test(name)){ errors.push(name); return route.abort() }
        if(name.endsWith('TmuxService.Info') && String(args[0]).startsWith('fleet-'))return json({available:false})
        return route.continue()
      })
      await open()
      const name=phone?'.ph-row .ph-pick':'.d-host-row .d-host-open'
      await $('.fi-results .fleet-meters[data-reading=high]').first().waitFor()
      assert.equal(await $('.fi-signals [data-filter=all] strong').textContent(),'1507')
      assert.equal(await $('.fi-results li').count(),phone?20:30)
      assert((await $('.mx-places .d-nav-item').count())<35)
      if (phone) {
        await $('.ph-sessions-link').click()
        const quick = $('.ph-sessions .pd-quick')
        const rows = quick.locator('.ph-pick strong')
        await quick.waitFor()
        const ssh = servers.filter(s => s.kind === 'ssh')
        assert.equal(await quick.locator('h2 small').innerText(),String(ssh.length))
        assert.equal(await rows.count(),20)
        const firstPage = await rows.allInnerTexts()
        await quick.locator('.fi-pages button:last-child').first().click()
        assert.equal(await rows.count(),20)
        assert(!(await rows.allInnerTexts()).some(name => firstPage.includes(name)))
        const search = quick.locator('input[type=search]')
        await search.fill('orders ops host-1506.invalid')
        assert.deepEqual(await rows.allInnerTexts(),['orders-1506'])
        await search.fill('host-0.invalid')
        assert.equal(await rows.count(),0)
        await quick.locator('[role=status]').waitFor()
        await $('.ph-sessions .ph-header button').first().click()
        await $('.fi-results .fleet-meters[data-reading=high]').first().waitFor()
      }
      await shot('inventory')
      await $('.fi-pages button:last-child').first().click()
      await $('.fi-batch').click()
      await $('.fi-select').first().check()
      await $('.fi-pages button:last-child').first().click()
      await $('.fi-select').first().check()
      await $('.fi-move').click()
      await dialog.locator('select').selectOption(groups[0].id)
      await submit()
      assert.equal(new Set(moved).size,2)
      await $('.fi-group').selectOption('')
      await $('.fi-batch').click()
      await $('.fi-select-all').click()
      await $('.fi-selection strong').filter({hasText:'1507'}).waitFor()
      await $('.fi-batch').click()
      const find=$('.fi-area .d-host-search input')
      const start=Date.now()
      await find.fill('host-1506.invalid')
      await $(name).filter({hasText:'orders-1506'}).waitFor()
      assert.equal(await $('.fi-results li').count(),1)
      console.log(prefix,'1507 hosts. Exact search and render',Date.now()-start,'ms')
      await find.fill('')
      await $('.fi-wall').click()
      await $('.fi-ranking button').first().waitFor()
      await $('.fi-expand').click()
      await $('.fi-area[data-screen]').waitFor()
      await shot('monitor')
      await $('.fi-expand').click()
      await $('.fi-group-row:is(button)').first().click()
      assert.notEqual(await $('.fi-group').inputValue(),'')
      await $('.fi-results').waitFor()
      for(const width of phone?[320,430]:[920,1100,1366]){
        await page.setViewportSize({width,height:816})
        assert.deepEqual(await $('.fi-body,.fi-tabs,.fi-area,.fi-folders,.fi-results,.fi-scope,.fi-read,.fi-signals,.fi-pages,.fi-results li').evaluateAll(xs=>
          xs.filter(x=>x.clientWidth && x.scrollWidth>x.clientWidth+2).map(x=>x.className).slice(0,5)),[])
      }
      assert.deepEqual(errors,[])
      console.log('PASS',prefix,'real groups, 1507-host view, paging, batch move, dashboard and drilldown.',sampled.size,'simulated monitors sampled')
    }catch(e){
      console.log(errors.slice(0,3),(await $('body').innerText()).slice(0,340))
      await shot('inventory-error')
      throw e
    }finally{await page.close()}
  }
}).catch(e=>{console.error(e);process.exitCode=1})
