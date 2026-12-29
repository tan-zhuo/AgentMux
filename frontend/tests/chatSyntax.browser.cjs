// node frontend/tests/chatSyntax.browser.cjs /path/to/linux-headless
// SHOTS=/tmp/syntax saves the four real UI views. The local core, workspaces
// and read-only CLI stub live only in the core fixture's temporary directory.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

const sample = [
  '// 实付满 99 元免邮',
  'function fee(total: number) {',
  '  if (total >= 99) {',
  '    return "免邮"',
  '  }',
  '  return "运费 8 元"',
  '}',
  '',
  'fee(128)',
].join('\n')
const fence = (language, code) => '```'+language+'\n'+code+'\n```'
const block = id => '[id="rw-post/'+id+'"] .rw-code-block'

// Inspect the color of rendered text, not the number of syntax spans. A
// single inherited CSS override can make a correctly tokenized block gray.
async function check(page, id, source, minColors) {
  const selector = block(id)+' pre code'
  const code = page.locator(selector)
  await code.scrollIntoViewIfNeeded()
  const palette = await page.waitForFunction(({selector,minColors}) => {
    const root = document.querySelector(selector)
    if (!root) return false
    const text = document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
    const colors = new Set()
    for (let node=text.nextNode(); node; node=text.nextNode()) {
      if (node.textContent.trim()) colors.add(getComputedStyle(node.parentElement).color)
    }
    return colors.size>=minColors && [...colors].sort()
  },{selector,minColors})
  assert.equal(await code.textContent(),source)
  return palette.jsonValue()
}

async function copy(page, id, expected) {
  const button = page.locator(block(id)+' .rw-code-copy')
  await button.click()
  await page.locator(block(id)+' .rw-code-copy[data-status=done]').waitFor()
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),expected)
}

withCore(async ({ browser, rpc, origin, token, home }) => {
  const host = await rpc('ServerService.AddLocal','研发机')
  const project = await rpc('TreeService.SaveProject',{name:'星图商城'})
  const bin = home+'/.local/bin'
  const workspace = await rpc('TreeService.SaveWorkspace',{name:'结算页',serverId:host.id,
    projectId:project.id,remotePath:home,env:{PATH:bin}})
  fs.writeFileSync(bin+'/codex', [
    '#!/usr/bin/python3',
    'import json, sys',
    'request = next(json.loads(s) for s in sys.stdin if s.startswith("{"))',
    'assert request["readOnly"]',
    'print("按优惠后的商品金额计算。满 99 元免邮，未满收 8 元运费。")',
  ].join('\n'),{mode:0o700})
  const people = await rpc('OrchService.RoomHireBatch',[
    ['小禾','产品经理'], ['青柠','前端工程师'], ['阿岚','后端工程师'], ['星野','测试工程师'],
  ].map(([nickname,title])=>({nickname,title,command:'codex',revision:0,workspaceId:workspace.id,roomId:'all'})))
  const groups = ['星图商城 · 研发群','组件联调','设计交付','版本发布'].map(name=>({
    id:randomUUID(),name,memberIds:people.map(p=>p.id),leaderId:people[0].id,
  }))
  const [room, checks, design, release] = groups
  const directory = await rpc('OrchService.RoomDirectory')
  const saved = await rpc('OrchService.SaveRoomDirectory',{...directory,groups})
  const post = (group,text)=>rpc('OrchService.RoomPost',group.id,text)
  await post(release,'周五下午核对发布清单。')
  await post(design,'新版结算页已交付。')
  const cases = [
    ['js','export const label = (id) => "订单 " + (id + 1)',3],
    ['python','def total(items):\n    return sum(items) + 8  # 运费',3],
    ['py','\n# @小禾 金额保留两位小数  \n\ndef price(n):\n\treturn round(n, 2)\n',3],
    ['','const total = 125',2],
    ['html','<img src="/syntax-probe.png" onerror="window.syntaxProbe=true">\n<script>window.syntaxProbe=true</script>',1],
    ['js','const payload = "'+'x'.repeat(980)+'"',2],
  ]
  const posted = []
  for (const [language,source,colors] of cases) {
    const {id} = await post(checks,fence(language,source))
    posted.push({id,language,source,colors})
  }
  // Only a normal project note is visible in the inbox while taking shots.
  await post(checks,'价格组件的示例已同步。')
  await post({id:'all'},'下午三点同步项目进度。')
  await rpc('OrchService.SaveConfig',{enabled:true,patrolMinutes:0})
  const run = await rpc('OrchService.RoomChat',{roomId:room.id,directoryRevision:saved.revision,
    goal:'结算页的免邮门槛按折扣前还是折扣后的金额计算？',hostName:host.name,path:home,cli:'codex',
    member:{agentId:people[0].id,serverId:host.id,workspaceId:workspace.id,projectId:project.id}})
  let result
  for (let i=0;i<160;i++) {
    result = await rpc('OrchService.TeamGet',run.id)
    if (result.status!=='running') break
    await wait(100)
  }
  assert.equal(result.status,'accepted')
  const sent = await post(room,'结算页统一用 `fee` 展示运费。\n'+fence('ts',sample))

  for (const phone of [false,true]) for (const mode of ['light','dark']) {
    const label = (phone?'phone':'desktop')+'-syntax-'+mode
    await rpc('TreeService.SetSetting','theme','macos-'+mode)
    const page = await browser.newPage({viewport:phone?{width:402,height:874}:{width:1400,height:920},
      isMobile:phone,hasTouch:phone,deviceScaleFactor:phone?2:1.25,serviceWorkers:'block'})
    const errors = []
    page.setDefaultTimeout(15000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',req=>{
      if (req.url().includes('/syntax-probe.png')) errors.push('HTML in a code block loaded an image')
    })
    const $ = s=>page.locator(s)
    const open = async group => {
      if (phone && await $('.mx-back').isVisible()) await $('.mx-back').click()
      await $('.rw-channel').filter({hasText:group.name}).click()
      await $('.rw-name h1').filter({hasText:group.name}).waitFor()
    }
    try {
      await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin})
      await page.addInitScript(v=>localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      await page.waitForFunction(mode=>document.documentElement.dataset.mode===mode,mode)
      await open(room)
      await $('.rw-reply-message .rw-balloon').filter({hasText:'按优惠后的商品金额计算'}).waitFor()
      const palette = await check(page,sent.id,sample,4)
      assert.equal(await $('.rw-inline-code').textContent(),'fee')
      if (process.env.SHOTS) {
        await page.mouse.move(1,1)
        await page.evaluate(()=>document.fonts.ready)
        await wait(420)
        await page.screenshot({path:process.env.SHOTS+'/'+label+'.png',animations:'disabled'})
      }
      await copy(page,sent.id,sample)
      if (!phone) {
        await page.keyboard.press('Control+f')
        await $('.mx-find input').fill('function fee(total')
        await page.waitForFunction(()=>[...CSS.highlights.get('agentmux-query')??[]].some(
          r=>r.toString()==='function fee(total' && r.startContainer!==r.endContainer))
        await page.keyboard.press('Escape')
      }
      const input = $('.rw-box textarea')
      const draft = $('.rw-draft-code')
      const draftReady = async () => {
        await page.waitForFunction(()=>{
          const el = document.querySelector('.rw-draft-code')
          return el && getComputedStyle(el).visibility==='visible' &&
            el.querySelector('[data-syntax="keyword"]') && el.querySelector('[data-syntax="literal"]') &&
            el.textContent===document.querySelector('.rw-box textarea').value
        })
      }
      const raw = '补一组边界用例。\n'+fence('ts','// 刚好免邮\nconst expected = fee(99)\nconsole.log(expected)')
      await input.fill(raw)
      await draftReady()
      assert.equal(await draft.getAttribute('aria-hidden'),'true')
      await input.dispatchEvent('compositionstart')
      assert.equal(await draft.isVisible(),false)
      assert.notEqual(await input.evaluate(el=>getComputedStyle(el).color),'rgba(0, 0, 0, 0)')
      await input.dispatchEvent('compositionend')
      await draftReady()
      await input.evaluate((el,i)=>el.setSelectionRange(i,i+2),raw.indexOf('99'))
      await page.keyboard.insertText('98')
      assert.equal(await input.inputValue(),raw.replace('99','98'))
      await draftReady()
      await input.fill(raw)
      await draftReady()
      if (process.env.SHOTS && !phone && mode==='light') {
        await input.blur()
        await page.screenshot({path:process.env.SHOTS+'/desktop-syntax-editor.png',animations:'disabled'})
      }
      const long = fence('ts',sample+'\n'+'  // @小禾 check\n'.repeat(32)+'const xml = "<img>"')
      await input.fill(long)
      await draftReady()
      await input.evaluate(el=>{ el.scrollTop = el.scrollHeight })
      await page.waitForFunction(()=>{
        const el = document.querySelector('.rw-box textarea')
        return el.scrollTop > 0 && el.scrollTop===document.querySelector('.rw-draft-code').scrollTop
      })
      assert.equal(await $('.rw-picker').count(),0)
      await input.fill(raw)
      await input.blur()
      await open(checks)
      assert.equal(await draft.count(),0)
      await open(room)
      assert.equal(await input.inputValue(),raw)
      await draftReady()
      await input.fill('普通文本')
      assert.equal(await draft.count(),0)
      await open(checks)
      const counts = {}
      for (const {id,language,source,colors} of posted) {
        const values = await check(page,id,source,colors)
        counts[language||'auto'] = values.length
        if (language==='py') await copy(page,id,source)
        if (language==='html') {
          assert.equal(await $(block(id)+' pre :is(img,script,iframe,style)').count(),0)
          assert.equal(await page.evaluate(()=>window.syntaxProbe),undefined)
        }
      }
      if (phone) await page.setViewportSize({width:320,height:720})
      const pre = $(block(posted.at(-1).id)+' pre')
      await pre.scrollIntoViewIfNeeded()
      const layout = await pre.evaluate(el=>{
        const outer = ['.rw-code-block','.rw-balloon','.rw-message','.rw-scroll','.rw-main'].map(s=>el.closest(s))
        el.scrollLeft=el.scrollWidth
        const bounds = el.getBoundingClientRect()
        return {
          scrolls:el.scrollLeft>0,
          fits:bounds.left>=0 && bounds.right<=innerWidth+1,
          overflow:outer.filter(parent=>parent.scrollWidth>parent.clientWidth+1).map(parent=>parent.className),
        }
      })
      assert.deepEqual(layout,{scrolls:true,fits:true,overflow:[]})
      assert.deepEqual(errors,[])
      console.log('PASS',label,{ts:palette.length,...counts},'clipboard, whitespace, inert HTML and horizontal scroll')
    } catch (e) {
      console.error(await $('.rw-entry textarea, .rw-draft-code').evaluateAll(nodes=>nodes.map(el=>({
        element:el.tagName, scroll:[el.scrollTop,el.scrollHeight], height:el.clientHeight, width:el.clientWidth,
        content:(el.value??el.textContent).length, aligned:el.dataset.aligned, colors:el.querySelectorAll('[data-syntax]').length,
      }))))
      console.error(label,errors,await $('.rw-code-block').evaluateAll(blocks=>blocks.map(b=>b.dataset.language)))
      throw e
    } finally { await page.close() }
  }
}).catch(e=>{console.error(e);process.exitCode=1})
