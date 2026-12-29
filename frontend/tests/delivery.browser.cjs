// Run after npm run build. Build an ephemeral core, with no real cloud or forge.
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {mkdtempSync, readFileSync, writeFileSync, rmSync} = require('node:fs')
const {resolve} = require('node:path')
const {tmpdir} = require('node:os')
const {setTimeout: wait} = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')
const cwd = resolve(__dirname, '../..')
const temp = mkdtempSync(tmpdir()+'/am-delivery-')
const cloud = cwd+'/internal/app/svc_cloud.go'
const overlay = temp+'/overlay.json'
const binary = temp+'/demo'
async function run() {
  const source = readFileSync(cloud,'utf8')
  assert(source.includes('func NewCloudService('))
  writeFileSync(temp+'/cloud.go',source.replace('func NewCloudService(', 'func NewCloudService(c *Core, d bool)*CloudService {return deliveryFixture(c,d)}\nfunc newFixtureCloudService('))
  writeFileSync(overlay,JSON.stringify({Replace:{[cloud]:temp+'/cloud.go',
    [cwd+'/internal/app/delivery_fixture.go']:__dirname+'/testdata/delivery.go'}}))
  execFileSync('go',['build','-tags','headless','-overlay',overlay,'-o',binary,'.'],{cwd})
  process.argv[2]=binary
  for(const phone of [false,true]) await withCore(async({browser,rpc,origin,token,restart})=>{
    let state = await rpc('CloudService.List','all')
    for (const [name,provider] of [['林舟','openai'],['方晴','anthropic']]) {
      state = await rpc('CloudService.Connect','all',state.revision,{name,provider,environmentId:'env_'+provider},'demo-token-'+provider)
    }
    await rpc('CloudService.LaunchBrief','all',state.revision,'商城订单改版','支付联调',true)
    const page = await browser.newPage({viewport:phone?{width:390,height:844}:{width:1440,height:1000},hasTouch:phone,isMobile:phone})
    page.setDefaultTimeout(12000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const $ = selector=>page.locator(selector)
    async function confirm(ok=true){
      const dialog = $('.am-confirm')
      const buttons = dialog.locator('button')
      await (ok?buttons.last():buttons.first()).click()
      await dialog.waitFor({state:'hidden'})
    }
    const shot = async label=>{
      await wait(400)
      const overflow = await page.evaluate(()=>Array.from(document.querySelectorAll('.dl-card,.dl-event,.rw-compose-bar,.dl-form')).filter(el=>el.scrollWidth>el.clientWidth+3).map(el=>el.className))
      if (process.env.SHOTS) await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone':'desktop')+'-'+label+'.png'})
      assert.deepEqual(overflow,[])
    }
    try{
      await page.addInitScript(value=>location.protocol==='http:'&&localStorage.setItem('agentmux.token',value),token)
      await page.goto(origin)
      const goal='修复商城结算页的金额精度，检查数量边界。'
      const input=$('.rw-compose .rw-entry textarea')
      if(phone){
        await $('.rw-mention-toggle').click()
        await $('.rw-cloud-option').first().click()
        await $('.dl-goal').fill(goal)
      }else{
        await input.fill('@林舟 '+goal)
        await input.press('Enter')
        await $('.dl-goal').waitFor()
        assert.equal(await $('.dl-goal').inputValue(),goal)
      }
      if(phone) await $('.dl-provider').selectOption('gitlab')
      await $('.dl-repository').fill('xingtu-demo/mall')
      await $('.dl-token').fill('demo-token-forge')
      await $('.dl-save').click()
      await $('.dl-bound').waitFor()
      assert.equal(await $('.dl-developer').inputValue(),state.accounts[0].id)
      assert(await $('.dl-reviewer option').nth(1).evaluate(el=>el.disabled))
      await $('.dl-reviewer').selectOption(state.accounts[1].id)
      await $('.dl-model').first().fill('gpt-5')
      await $('.dl-model').last().fill('agent_quality')
      await $('.dl-paths').fill('src/checkout.ts')
      if(!phone) await $('.dl-auto').uncheck()
      if (!phone) {
        await $('.dl-accounts').click()
        await $('.rw-cloud-room').waitFor()
        await $('.rw-sheet-title button').first().click()
        await $('.dl-bound').waitFor()
        assert.equal(await $('.dl-paths').inputValue(),'src/checkout.ts')
        assert.equal(await $('.dl-reviewer').inputValue(),state.accounts[1].id)
        assert(!await $('.dl-auto').isChecked())
      }
      assert.equal(await $('.dl-onboard').isChecked(),false)
      if(!phone)await $('.dl-onboard').check()
      await shot('dispatch')
      await $('.dl-start').click()
      await $('.am-confirm').waitFor()
      assert.equal((await $('.am-confirm').innerText()).includes('支付联调'),!phone)
      await confirm(false)
      assert.deepEqual((await rpc('OrchService.TeamRuns'))??[],[])
      await $('.dl-start').click()
      await confirm()
      await $('.dl-event[data-kind=changes]').waitFor()
      await $('.dl-event[data-kind=approve]').waitFor()
      await $('.dl-event[data-kind='+(phone?'accepted':'ready')+']').waitFor()
      await $('.dl-event[data-kind=changes]').evaluate(el=>el.scrollIntoView({block:'center'}))
      await shot('review')
      if(!phone){
        await $('.dl-return').click()
        await $('.dl-feedback').fill('请补充取整规则的注释。')
        await $('.dl-resubmit').click()
        await confirm()
        await $('.dl-event[data-kind=ready]').nth(1).waitFor()
        await $('.dl-accept').click()
        await confirm()
        await $('.dl-event[data-kind=accepted]').waitFor()
      }
      const list=await rpc('OrchService.TeamRuns')
      assert.equal(list.length,1)
      const run=await rpc('OrchService.TeamGet',list[0].id)
      assert.equal(run.status,'accepted')
      assert.equal(run.delivery.round,phone?2:3)
      assert(!JSON.stringify(run).includes('demo-token'))
      assert.equal(run.delivery.provider,phone?'gitlab':'github')
      assert.equal(run.delivery.ci,'success')
      assert.equal(!!run.delivery.includeOnboarding,!phone)
      await page.goto('about:blank')
      await restart()
      await page.goto(origin)
      await $('.dl-card[data-status=accepted]').waitFor()
      assert.equal(await $('.dl-event[data-kind=commit]').count(),run.delivery.round)
      assert.equal(await $('.dl-event[data-kind=changes]').count(),1)
      await $('.dl-card').evaluate(el=>el.scrollIntoView({block:'end'}))
      await shot('accepted')
      await $('.dl-launch').click()
      await $('.ls-review').filter({hasText:run.delivery.head.slice(0,12)}).waitFor()
      assert.equal(await $('.ls-tab[data-section=test]').getAttribute('aria-pressed'),'true')
      await $('.ls-title button').last().click()
      await $('.mx-history').click()
      await $('.mx-find input').fill('负金额')
      await $('.dl-event[data-kind=changes][data-match=true]').waitFor()
      await $('.mx-find input').press('Escape')
      await $('.rw-tabs button').nth(1).click()
      await $('.dl-card[data-status=accepted]').waitFor()
      assert.equal(await $('.dl-card').count(),1)
      assert.deepEqual(errors,[])
      console.log(run.delivery.provider,run.delivery.round,'rounds accepted, persisted after restart')
    }catch(error){
      console.error(errors,(await $('body').innerText()).slice(-650))
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/error.png'})
      throw error
    }
  })
}
run().finally(()=>rmSync(temp,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1})
