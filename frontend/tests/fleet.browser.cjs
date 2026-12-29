// Use a real local sample and a private fixture for all remote counters.
// The host names below exist only in Playwright, never in the SSH pool.
const assert = require('node:assert/strict')
const {setTimeout:wait} = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async({browser,rpc,origin,token})=>{
  const host=await rpc('ServerService.AddLocal','本机 · 研发')
  const [live]=await rpc('MetricsService.Fleet',[host.id])
  assert.equal(live.serverId,host.id)
  assert(live.memory>0 && live.cores>0,JSON.stringify(live))
  const snapshot=await rpc('TreeService.Snapshot')
  const servers=['华东 · 订单服务','华东 · 接口网关','华北 · 报表服务','华南 · 构建节点','华北 · 数据分析','华南 · 测试环境','华东 · 监控服务','西南 · 归档节点','北区 · 设计桌面'].map((name,i)=>({
    ...host,id:'test-'+i,kind:i===8?'desktop':'ssh',host:'192.0.2.'+(20+i),username:'ops',port:i===8?5900:22,
    tags:[i===0?'checkout':'service'],name,
  }))
  const values=[[22,44,35,1.1],[92,42,26,5.1],[45,92,34,4.6],[28,67,95,0.7],[23,45,60,1.4],[12,34,52,1.8],[null,null,null,null]]
  const rows=values.map(([cpu,memory,disk,load],i)=>({serverId:servers[i].id,cpu,memory,disk,load,mount:'/data',total:32*2**30,cores:12}))
  for(const phone of [false,true]){
    const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1440,height:920},isMobile:phone,hasTouch:phone,serviceWorkers:'block'})
    const errors=[], batches=[], probes=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(9000)
    const $=s=>page.locator(s)
    const shot=async label=>{
      if(!process.env.SHOTS)return
      await page.mouse.move(1,1)
      await page.evaluate(()=>document.fonts.ready)
      await wait(240)
      await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone-':'desktop-')+label+'.png'})
    }
    await page.route('**/api/call*',async route=>{
      const {name:method,args}=route.request().postDataJSON()
      const name=method.split('.').slice(-2).join('.')
      const json=obj=>route.fulfill({json:obj})
      if(name==='TreeService.Snapshot')return json({...snapshot,servers:[host,...servers]})
      if(name==='ServerService.Connections')return json([host,...servers].map((h,i)=>({serverId:h.id,connected:i<8,leases:0})))
      if(name==='MetricsService.Fleet'){
        const ids=args[0]
        batches.push(ids)
        return json(ids.map(id=>id===host.id?{...live,cpu:13,memory:30,disk:10}:rows.find(r=>r.serverId===id)))
      }
      if(name==='TmuxService.Info' && args[0].startsWith('test-')) {
        probes.push(args[0])
        return json({available:true,version:'3.5',path:'/usr/bin/tmux'})
      }
      if (['MetricsService.Sample','MetricsService.Hardware'].includes(name) && args[0].startsWith('test-')) {
        return json({ok:false,error:'Fixture offline'})
      }
      return route.continue()
    })
    await page.addInitScript(value=>localStorage.setItem('agentmux.token',value),token)
    try{
      await page.goto(origin)
      await $(phone?'.ph-nav button':'.d-nav nav button').filter({hasText:phone?'资源':'主机'}).first().click()
      await $('.fleet-meters[data-reading=failed]').waitFor()
      assert.equal(await $('.fleet-meters').count(),8)
      assert(batches.every(b=>b.length<=6 && !b.includes('test-7') && !b.includes('test-8')))
      await $('.fi-sort').selectOption('cpu')
      assert.match(await $('.fleet-meters').first().getAttribute('aria-label'),/接口网关/)
      const name=$(phone?'.ph-row .ph-pick':'.d-host-row .d-host-open').first()
      assert.match(await name.innerText(), /接口网关/)
      const box=await name.boundingBox()
      assert(box.width>110 && box.height>30,'host identity and connection controls must be visible')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      await shot('fleet')
      await $('.fi-signals [data-filter=high]').click()
      assert.equal(await $('.fleet-meters').count(),3)
      await $('.fi-sort').selectOption('disk')
      assert.match(await $('.fleet-meters').first().getAttribute('aria-label'),/构建节点/)
      await shot('high')
      await $('.fi-signals [data-filter=unread]').click()
      assert.equal(await $('.fleet-meters').count(),1)
      await $('.fleet-all').click()
      const search=$(phone?'.ph-page:visible input[enterkeyhint=search]':'.d-host-search input')
      await search.fill('checkout')
      assert.equal(await $('.fleet-meters').count(),1)
      assert.match(await $('.fleet-meters').first().getAttribute('aria-label'),/订单服务/)
      assert.deepEqual(probes,[], 'sorting or filtering must not initiate a remote probe')
      // A stalled transport must release its request on visibility loss.
      // Only the next Fleet RPC is held, never a server/SSH operation.
      await page.evaluate(() => {
        const original = window.fetch.bind(window)
        window.fetch = (url, init) => {
          if (String(url).endsWith('/api/call') && typeof init?.body === 'string' &&
              JSON.parse(init.body).name.endsWith('MetricsService.Fleet')) {
            window.fetch = original
            document.body.dataset.poll = 'pending'
            return new Promise((_, reject) => init.signal.addEventListener('abort', () => {
              document.body.dataset.poll = 'aborted'
              reject(init.signal.reason)
            }, { once: true }))
          }
          return original(url, init)
        }
      })
      const visible = shown => page.evaluate(value => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: !value })
        document.dispatchEvent(new Event('visibilitychange'))
      }, shown)
      const previous = batches.length
      await $('.fleet-reload').click()
      await $('body[data-poll=pending]').waitFor()
      await visible(false)
      await $('body[data-poll=aborted]').waitFor()
      await wait(80)
      assert.equal(batches.length, previous, 'hidden panel continued to poll')
      await visible(true)
      await page.waitForFunction(() => !document.querySelector('.fleet-reload').disabled)
      for (let i=0; i<30 && batches.length<previous+2; i++) await wait(60)
      assert(batches.length >= previous + 2, 'a fresh pass did not resume on visibility')
      if (!phone) {
        const view = title => $('.d-host-views:visible button').filter({hasText:title})
        await view('工具').click()
        const picker = $('.am-tool-header select')
        assert.equal(await picker.inputValue(), servers[0].id)
        await view('主机管理').click()
        assert.equal(await search.inputValue(), 'checkout', 'lost host filter on return')
        await view('工具').click()
        await picker.selectOption(servers[1].id)
        assert.equal(await $('.mx-places .d-nav-item[aria-pressed=true]').getAttribute('title'),servers[1].name)
        await view('主机管理').click()
        await $('.d-host-detail h2').filter({hasText:servers[1].name}).waitFor()
        assert.equal(await search.inputValue(), '')
        await search.fill('no-such-host')
        await view('工具').click()
        assert.equal(await picker.inputValue(), '', 'must not reuse a stale target')
        await view('主机管理').click()
      }
      await search.fill('本机')
      if (!phone) {
        // Selecting another machine in the tree must not retarget tools
        // opened from the current terminal.
        await $('.d-host-detail .am-task-actions button').filter({hasText:'打开终端'}).click()
        await $('.xterm-screen:visible').first().waitFor()
        await $('.d-work-header .d-btn').first().click()
        await $('.dr-tabs button').last().click()
        const other = $('.dr-item[data-kind=server] .dr-name').filter({hasText:servers[0].name})
        await other.click()
        assert.equal(await other.getAttribute('aria-pressed'), 'true')
        await $('.d-work-header .d-host-views button').filter({hasText:'工具'}).click()
        assert.equal(await $('.am-tool-header select').inputValue(), host.id, 'tools lost the active terminal host')
        await $('.d-host-views:visible button').filter({hasText:'主机管理'}).click()
        await $('.d-host-detail h2').filter({hasText:host.name}).waitFor()
        await search.fill('本机')
      }
      await $('.fleet-meters').first().click()
      await page.getByText('表格视图',{exact:true}).first().waitFor()
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'phone':'desktop','private local sample, batches, search, sorting, unavailable and high filters, hidden request abort/resume, metrics drilldown')
    }catch(e){
      console.error(errors,(await $('body').innerText()).slice(-850))
      await shot('error')
      throw e
    }finally{await page.close()}
  }
}).catch(e=>{console.error(e);process.exitCode=1})
