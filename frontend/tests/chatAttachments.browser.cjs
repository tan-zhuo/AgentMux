// Isolated core, encrypted store, real Blob URLs and browser downloads. The
// Android test exercises the MessagePort contract only, not a native device.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({browser,origin,token,rpc})=>{
  const setup = await browser.newPage()
  const photo = await setup.evaluate(()=>{
    const canvas = document.createElement('canvas')
    canvas.width=720
    canvas.height=540
    const c=canvas.getContext('2d')
    c.fillStyle='#e9effe'
    c.fillRect(0,0,720,540)
    c.fillStyle='#fff'
    c.beginPath()
    c.roundRect(36,34,648,472,24)
    c.fill()
    c.fillStyle='#12203d'
    c.font='bold 28px sans-serif'
    c.fillText('Weekly progress',72,102)
    c.fillStyle='#66728a'
    c.font='20px sans-serif'
    c.fillText('Resolved requests',72,144)
    for(const [i,v] of [60,75,52,89,70,85,103].entries()){
      c.fillStyle=i===6?'#245fee':'#98b2ff'
      c.beginPath()
      c.roundRect(72+i*83,422-v*2.4,54,v*2.4,9)
      c.fill()
      c.fillStyle='#475261'
      c.fillText(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i],80+i*83,461)
    }
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await setup.close()
  const send=(caption,files)=>rpc('OrchService.RoomPostFiles','all',0,caption,files)
  const older=await send('历史图片',[{name:'chart.png',data:photo}])
  for(let i=1;i<=25;i++)await rpc('OrchService.RoomPost','all','接口回归验证记录 '+i)
  const opaque = '<svg xmlns="http://www.w3.org/2000/svg" onload="window.bad=true"></svg>'
  const bytes=Buffer.alloc(137218,0x6b)
  const name='本周工作进展与待复核内容-'+ '期末验收附件'.repeat(7)+'.pdf'
  const posted=await send('本周研发进展，请复核附件。',[
    {name:'Weekly progress.png',data:photo},
    {name,data:bytes.toString('base64')},
    {name:'diagram.svg',data:Buffer.from(opaque).toString('base64')},
  ])
  const [image,file,vector]=posted.attachments
  assert.equal(image.mime,'image/png')
  assert.equal(vector.mime,'application/octet-stream')
  for(const phone of [false,true]){
    const page = await browser.newPage({
      viewport:phone?{width:340,height:864}:{width:1336,height:920},isMobile:phone,hasTouch:phone,
      acceptDownloads:true,serviceWorkers:'block',reducedMotion:'reduce',
    })
    const logs=[],errors=[]
    let fail = true
    const $=s=>page.locator(s)
    const item = f=>$('.rw-attachment[data-file="'+f.id+'"]')
    const download = f=>item(f).locator('.rw-attachment-download')
    page.setDefaultTimeout(24000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>{
      const req=route.request()
      if(!/^https?:/.test(req.url())) return route.continue()
      if(new URL(req.url()).origin!==origin){errors.push('unexpected external request');return route.abort()}
      if(req.url().endsWith('/api/call')){
        const {name,args}=req.postDataJSON()
        if(name.endsWith('.RoomFile')){
          logs.push(args)
          if(fail&&args[2]===image.id)return route.fulfill({json:{name:image.name,mime:'image/svg+xml',data:photo}})
        }
      }
      return route.continue()
    })
    await page.addInitScript(secret=>{
      localStorage.setItem('agentmux.token',secret)
      const revoke=URL.revokeObjectURL.bind(URL)
      window.revoked=[]
      URL.revokeObjectURL=url=>{window.revoked.push(url);revoke(url)}
      Object.defineProperty(window,'showSaveFilePicker',{value:undefined,writable:true})
    },token)
    try {
      await page.goto(origin)
      if(phone)await $('.rw-channel').filter({hasText:'全员工作群'}).click()
      const thumb = item(image).locator('.rw-attachment-image')
      const photoImg = thumb.locator('img')
      await thumb.locator('span').waitFor()
      assert.equal(await photoImg.count(),0,'mismatched MIME must not render')
      fail=false
      await thumb.click()
      await photoImg.waitFor()
      const url=await photoImg.getAttribute('src')
      assert(url.startsWith('blob:'))
      assert(!logs.some(args=>[file.id,vector.id].includes(args[2])),'non-images loaded before user requested them')
      assert.equal(await item(vector).locator('img').count(),0)
      assert.equal(await item(file).locator('.rw-attachment-name').textContent(),name)
      const overflow=await $('.rw-attachments,.rw-attachment-meta,.rw-attachment-name,.rw-attachment-caption').evaluateAll(nodes=>
        nodes.filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>n.className))
      assert.deepEqual(overflow,[])
      const shot=async label=>{
        if(!process.env.SHOTS)return
        await page.mouse.move(0,0)
        await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone-':'desktop-')+label+'.png'})
      }
      await shot('sent-files')
      await thumb.click()
      const dialog=$('.rw-photo-viewer')
      await dialog.waitFor()
      assert.equal(await dialog.locator('img').getAttribute('src'),url)
      await dialog.locator('img').click()
      assert.equal(await dialog.locator('.rw-photo-canvas').getAttribute('data-zoom'),'true')
      await dialog.locator('header button').first().click()
      assert.equal(await dialog.locator('.rw-photo-canvas').getAttribute('data-zoom'),'false')
      await shot('attachment-preview')
      if(phone)await page.evaluate(()=>window.dispatchEvent(new Event('agentmux:back',{cancelable:true})))
      else await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
      for(const [attachment,expected] of [[file,bytes],[vector,Buffer.from(opaque)],[image,Buffer.from(photo,'base64')]]){
        const [saved]=await Promise.all([page.waitForEvent('download'),download(attachment).click()])
        assert.equal(saved.suggestedFilename(),attachment.name)
        const output=await fs.readFile(await saved.path())
        assert(output.equals(expected),'download bytes differ')
        await saved.delete()
      }
      assert(!await page.evaluate(()=>window.bad))
      const count=logs.length
      await page.evaluate(()=>{window.showSaveFilePicker=async()=>{throw new DOMException('cancel','AbortError')}})
      await download(file).click()
      await page.waitForFunction(()=>!document.querySelector('.rw-attachment-download:disabled'))
      assert.equal(logs.length,count,'cancellation must not read file')
      assert.equal(await $('.rw-attachment-error').count(),0)
      await page.evaluate(()=>{
        window.showSaveFilePicker=async ({suggestedName})=>({
          createWritable:async()=>({
            write:async blob=>{window.written=[suggestedName,blob.size]},
            close:async()=>{window.closedWriter=true},
            abort:async()=>{},
          }),
        })
      })
      await download(file).click()
      await page.waitForFunction(()=>window.closedWriter)
      assert.deepEqual(await page.evaluate(()=>window.written),[name,bytes.length])
      await item(older.attachments[0]).scrollIntoViewIfNeeded()
      await page.waitForFunction(url=>window.revoked.includes(url),url)
      await item(image).scrollIntoViewIfNeeded()
      await photoImg.waitFor()
      assert.notEqual(await photoImg.getAttribute('src'),url)
      if(phone){
        await page.addInitScript(()=>{
          localStorage.setItem('agentmux.shell','http://localhost')
          document.addEventListener('click',e=>{
            const link=e.target.closest('a.rw-attachment-download')
            if(!link)return
            e.preventDefault()
            const ticket=link.href.match(/^agentmux-attachment:\/\/save\/([a-f0-9]{32})$/)?.[1]
            const {port1,port2}=new MessageChannel()
            let meta,bytes=0,chunks=0
            port1.onmessage=({data})=>{
              if(!meta)meta=JSON.parse(data)
              else {bytes+=atob(data).length;chunks++}
              if(bytes<meta.size)port1.postMessage('next')
              else {window.transferred=[meta.name,bytes,chunks];port1.postMessage('received')}
            }
            setTimeout(()=>window.dispatchEvent(new MessageEvent('message',{data:'agentmux-attachment:'+ticket,ports:[port2]})),30)
          },true)
        })
        await page.reload()
        await $('.rw-channel').filter({hasText:'全员工作群'}).click()
        await item(file).locator('a.rw-attachment-download').waitFor()
        await download(file).click()
        await page.waitForFunction(()=>window.transferred)
        assert.deepEqual(await page.evaluate(()=>window.transferred),[name,bytes.length,3])
      }
      assert.deepEqual(errors,[])
      assert(!await page.evaluate(p=>JSON.stringify([localStorage,sessionStorage]).includes(p),photo))
      console.log('PASS',phone?'phone':'desktop','lazy images, MIME mismatch, retry, preview, save/cancel, exact bytes, object URL cleanup')
    } finally {await page.close()}
  }
}).catch(e=>{console.error(e);process.exitCode=1})
