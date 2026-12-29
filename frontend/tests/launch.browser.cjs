// Local Go, real SQLite, isolated browser. No live hosting, Git or AI access.
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {mkdtempSync,readFileSync,writeFileSync,rmSync} = require('node:fs')
const {resolve} = require('node:path')
const {tmpdir} = require('node:os')
const {setTimeout:wait} = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')
const cwd = resolve(__dirname,'../..')
const temp = mkdtempSync(tmpdir()+'/am-launch-')
async function run() {
  const cloud=cwd+'/internal/app/svc_cloud.go'
  const source=readFileSync(cloud,'utf8')
  assert(source.includes('func NewCloudService('))
  const overlay=temp+'/overlay.json'
  const binary=temp+'/demo'
  writeFileSync(temp+'/cloud.go',source.replace('func NewCloudService(', 'func NewCloudService(c *Core,d bool)*CloudService{return launchFixture(c,d)}\nfunc newBossFixtureService('))
  writeFileSync(overlay,JSON.stringify({Replace:{[cloud]:temp+'/cloud.go',
    [cwd+'/internal/app/launch_fixture.go']:__dirname+'/testdata/launch.go',
    [cwd+'/internal/app/boss_fixture.go']:__dirname+'/testdata/boss.go'}}))
  execFileSync('go',['build','-tags','headless','-overlay',overlay,'-o',binary,'.'],{cwd})
  process.argv[2]=binary
  for(const phone of [false,true]) await withCore(async ({browser,origin,token,rpc,restart})=>{
    const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1440,height:940},deviceScaleFactor:phone?1.5:1,isMobile:phone,hasTouch:phone,serviceWorkers:'block'})
    page.setDefaultTimeout(9000)
    const errors=[],requests=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().endsWith('/api/call'))requests.push(r.postDataJSON().name)})
    const $=s=>page.locator(s)
    const step=async id=>$('.ls-tab[data-section='+id+']').click()
    const saved=async()=>$('.ls-layout[aria-busy=false] .ls-message[role=status]').waitFor()
    const close=async()=>$('.ls-title button').last().click()
    const open=async()=>{
      if(phone){await $('.mx-more').click();await $('.mx-room-options .rw-setup').click()}
      else await $('.rw-launch').click()
      await $('.ls-goal').waitFor()
    }
    const shot=async label=>{
      await page.mouse.move(1,1)
      await page.evaluate(()=>document.fonts.ready)
      await wait(290)
      const overflow=await page.evaluate(()=>[...document.querySelectorAll('.ls-layout,.ls-main,.ls-scroll,.ls-form,.ls-binding,.ls-actions')].filter(el=>el.scrollWidth>el.clientWidth+3).map(el=>el.className))
      if(process.env.SHOTS)await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone':'desktop')+'-'+label+'.png'})
      assert.deepEqual(overflow,[])
    }
    try {
      await page.addInitScript(v=>localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      await $('.ba-setup').waitFor()
      await shot('start')
      await $('.ba-setup').click()
      await $('.ls-goal').fill('为星图商城搭建门店自提服务。首版实现下单、库存校验和缺货提醒。')
      await $('.ls-phase').fill('接口已定稿，前后端联调中，下周进入验收测试。')
      assert(!await $('.ls-share').isChecked())
      await $('.ls-share').check()
      await $('.ls-save-brief').click()
      await saved()
      await shot('brief')
      await step('repo')
      await $('.dl-repository').fill('https://user:secret@github.com/xingtu/shop.git')
      assert(await $('.dl-save').isDisabled())
      await $('.dl-repository').fill('https://github.com/xingtu/shop.git')
      await $('.dl-token').fill('demo-gh-token')
      await $('.dl-save').click()
      await $('.ls-check-repo').click()
      await $('.ls-verified').waitFor()
      assert.match(await $('.ls-verified code').innerText(),/^49c0/)
      await shot('repo')
      for(const stage of ['test','production']){
        const prod=stage==='production'
        await step(stage)
        assert.equal(await $('.ls-branch').inputValue(),prod?'main':'staging')
        assert.equal(await $('.ls-branch').isEditable(),!prod)
        await $('.ls-project').fill('prj_xingtu')
        await $('.ls-domain').fill(prod?'shop.example.com':'staging.example.com')
        await $('.ls-token').fill('host-fixture-'+stage)
        await $('.ls-save-target').click()
        await $('.ls-check').click()
        await $('.ls-deploy').waitFor()
        await shot(stage)
        await $('.ls-deploy').click()
        const confirm=$('.am-confirm')
        const submit=confirm.locator('button').last()
        if(prod){
          assert(await submit.isDisabled())
          await confirm.locator('input').fill('xingtu/shop')
          await shot('confirm')
          await confirm.locator('button').first().click()
          assert.equal(requests.filter(v=>v.endsWith('.LaunchDeploy')).length,1)
        } else {
          await submit.click()
          await $('.ls-status').waitFor()
          assert(await $('.ls-edit-target').isDisabled())
          await close()
          await restart()
          await page.reload()
          await open()
          await step(stage)
          await $('.ls-status').click()
          await $('.ls-pill[data-health=ready]').first().waitFor()
          await $('.ls-history summary').click()
          await shot('released')
        }
      }
      const setup=await rpc('CloudService.LaunchOptions','all')
      assert.equal(setup.repo.repository,'xingtu/shop')
      assert(!/demo-gh-token|host-fixture/.test(JSON.stringify(setup)))
      assert.equal(setup.targets.length,2)
      assert(!/shop.example.com|prj_/.test(setup.brief))
      await close()
      await $('.ba-connect').click()
      await $('.ba-settings input[type=password]').fill('demo-test-key')
      await $('.ba-enable').click()
      await $('.ba-settings').waitFor({state:'hidden'})
      await $('.ba-examples button').first().click()
      await $('.rw-send-group .rw-primary').click()
      await $('.ba-joined').waitFor()
      await open()
      await step('people')
      await $('.ls-person').first().waitFor()
      assert.equal(await $('.ls-person').count(),4)
      assert.match(await $('.ls-context').innerText(),/星图商城/)
      await shot('people')
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'phone':'desktop','onboarding, Git preflight, staging deploy, persisted receipt, poll, production approval cancelled')
    } catch(error) {
      console.error(errors,requests.slice(-6),(await page.locator('body').innerText()).slice(-650))
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/launch-failed.png'})
      throw error
    } finally { await page.close() }
  })
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>rmSync(temp,{recursive:true,force:true}))
