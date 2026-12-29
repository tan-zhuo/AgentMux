// Run against a headless core. Input timings are observations, not a universal
// frame-rate guarantee. This test does not start an agent or contact a model.
const assert = require('node:assert/strict')
const {setTimeout:wait} = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({browser,rpc,origin,token}) => {
  const post = text => rpc('OrchService.RoomPost','all',text)
  const sample = '<img src="https://example.invalid/tracker" onerror="window.bad=true"> [打开](javascript:alert(1))'
  for(let i=1;i<=200;i++)await post(i===200 ? sample : '项目进度周报 '+i+' · **接口联调** 已完成，准备核对库存异常。')
  const page=await browser.newPage({viewport:{width:1360,height:910},serviceWorkers:'block',reducedMotion:'reduce'})
  const errors=[], outside=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const url=route.request().url()
    if(!/^https?:/.test(url) || new URL(url).origin===origin)return route.continue()
    outside.push(url)
    return route.abort()
  })
  const $=selector=>page.locator(selector)
  page.setDefaultTimeout(12000)
  await page.addInitScript(t=>localStorage.setItem('agentmux.token',t),token)
  await page.goto(origin)
  const rows=$('.rw-log .rw-own')
  for(const count of [50,100,150]){
    await rows.nth(count-1).waitFor()
    await $('.rw-older').click()
  }
  await rows.nth(199).waitFor()
  assert.equal(await rows.count(),200)
  // Loading earlier pages leaves the reader near the top. Ensure search
  // can reveal a previously skipped row before checking its rendered text.
  assert.equal(await rows.last().locator('.rw-balloon p').textContent(),sample)
  await page.keyboard.press('Control+f')
  await $('.mx-find input').fill('example.invalid')
  await page.waitForFunction(() => {
    const el = document.querySelector('.rw-message[data-match=true]')
    const edge = el?.closest('.rw-scroll').getBoundingClientRect()
    const rect = el?.getBoundingClientRect()
    return rect && rect.bottom <= edge.bottom+1 && rect.top >= edge.top-1
  })
  await page.keyboard.press('Escape')
  await $('.mx-find').waitFor({state:'hidden'})
  await wait(150)
  assert.equal(await rows.last().locator('.rw-balloon p').innerText(),sample)
  assert.equal(await $('.rw-balloon img,.rw-balloon a,.rw-balloon script').count(),0)
  const input=$('.rw-entry textarea')
  await input.focus()
  const timing=await input.evaluate(box=>{
    const setValue=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set
    const stream=document.querySelector('.rw-stream > .rw-scroll')
    const observer=new MutationObserver(()=>{})
    observer.observe(document.querySelector('.rw-log'),{subtree:true,childList:true,attributes:true,characterData:true})
    const y=stream.scrollTop
    const samples=[]
    for(let n=1;n<=110;n++){
      const start=performance.now()
      setValue.call(box,'字'.repeat(n))
      box.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'字'}))
      void box.offsetHeight
      if(n>10)samples.push(performance.now()-start)
    }
    const changes=observer.takeRecords().length
    observer.disconnect()
    samples.sort((a,b)=>a-b)
    return {median:samples[49],p95:samples[94],changes,drift:Math.abs(stream.scrollTop-y)}
  })
  assert.equal(timing.changes,0)
  assert.equal(timing.drift,0)
  assert.equal(await input.inputValue(),'字'.repeat(110))
  if (process.argv.includes('--measure')) {
    console.log(JSON.stringify(timing))
    await page.close()
    return
  }
  await input.fill('')
  const height = () => input.evaluate(el=>el.clientHeight)
  const small = await height()
  await input.fill('自动换行与尺寸恢复'.repeat(50))
  assert(await height()>small)
  await input.fill('检查输入法')
  assert.equal(await height(),small)
  await input.evaluate(box=>box.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})))
  assert.equal(await input.inputValue(),'检查输入法')
  await input.fill('')
  await rows.last().locator('.rw-balloon').click({button:'right'})
  await $('.rw-react-menu[data-context=true] .rw-copy-message').waitFor()
  const menu=await $('.rw-react-menu').boundingBox()
  assert(menu && menu.y>=0 && menu.x>=0 && menu.y+menu.height<=910 && menu.x+menu.width<=1360)
  await page.keyboard.press('Escape')
  await $('.rw-react-menu').waitFor({state:'hidden'})
  await page.keyboard.press('Control+f')
  await $('.mx-find input').fill('库存异常')
  assert.equal(await $('.mx-find output').textContent(),'1 / 199')
  if(await page.evaluate(()=>!!window.CSS?.highlights)){
    assert(await page.evaluate(()=>CSS.highlights.get('agentmux-query')?.size>0))
  }
  await page.keyboard.press('Escape')
  await $('.mx-find').waitFor({state:'hidden'})
  await $('.rw-emoji-toggle').click()
  await $('.rw-expression-panel').waitFor()
  await wait(30)
  assert.equal(await $('.rw-hub').evaluate(hub=>hub.getAnimations({subtree:true}).filter(a=>a.playState==='running').length),0)
  assert.deepEqual(outside,[])
  assert.deepEqual(errors,[])
  console.log('PASS 200 messages, 100 timed keystrokes, no transcript mutations or scroll drift, no external HTML, context menu, search, reduced motion',JSON.stringify(timing))
  await page.close()
})
