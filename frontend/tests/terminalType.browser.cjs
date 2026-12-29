// node frontend/tests/terminalType.browser.cjs /path/to/linux-headless
// Pass --baseline after the binary path to measure the pre-controls build.
// SHOTS=/tmp/type captures each viewport and the measured CSS-pixel geometry.
// Private home, one local PTY per layout. No SSH credentials or remote shell.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

// Keep the ruler exactly 16 columns long in each script, with both narrow
// and wide Latin letters. Style changes and wide characters split xterm's
// DOM spans, so testing a span count or one element's width is insufficient.
const ruler = 'WiiiMM00----abcd'
const wide = '终端中文双列对齐'
const mixed = 'AgentMux任务进度'
const prompt = 'dev:~$ '
const command = 'printf "%s" ready'
const sample = [
  "PS1='dev:~$ '",
  "printf '\\033[2J\\033[H'",
  "printf '\\033[1;36mAgentMux\\033[0m / PTY %s\\n\\n' \"$round\"",
  "printf '%s\\n' 'dev:~$ echo $TERM' \"$TERM\" ''",
  "printf '\\033[32mPASS\\033[0m  \\033[33mWARN\\033[0m  \\033[31mFAIL\\033[0m\\n\\n'",
  "printf '%s\\n' '" + ruler + "| ASCII' '" + wide + "| CJK' '" + mixed + "| MIX' ''",
  "printf '%s\\n' 'dev:~$ stty size'",
  '/usr/bin/stty size',
  '',
].join('\n')

// Measure the real laid-out cells. This also catches a proportional fallback
// font with xterm compensating for narrow glyphs via large letter-spacing.
function geometry(screen, {ruler, wide, mixed, prompt, command}) {
  const lines = Array.from(screen.querySelectorAll('.xterm-rows > div'))
  const plain = element => element.textContent.replaceAll('\xa0', ' ')
  const row = start => lines.find(el => plain(el).startsWith(start))
  function cells(el) {
    const result = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let n=walker.nextNode(); n; n=walker.nextNode()) {
      const style = getComputedStyle(n.parentElement)
      for (let i=0; i<n.length; i++) {
        range.setStart(n,i)
        range.setEnd(n,i+1)
        result.push({
          x:range.getBoundingClientRect().left, gap:parseFloat(style.letterSpacing)||0,
          color:style.color,
        })
      }
    }
    return result
  }
  const ascii = row(ruler), cjk = row(wide), both = row(mixed)
  const english = cells(ascii), han = cells(cjk), combined = cells(both)
  const colors = cells(row('PASS'))
  const rect = ascii.getBoundingClientRect()
  const style = getComputedStyle(ascii.firstElementChild)
  const frame = screen.getBoundingClientRect()
  const [rows, cols] = plain(lines[lines.indexOf(row('dev:~$ stty size'))+1]).trim().split(/\s+/).map(Number)
  const unit = frame.width / cols
  const distance = (letters, offsets) => Math.max(...offsets.map((col,i) => Math.abs(letters[i].x-rect.left-col*unit)))
  const indices = n => Array.from({length:n},(_,i)=>i)
  const cursor = screen.querySelector('.xterm-cursor').getBoundingClientRect()
  const cursorLine = row(prompt+command).getBoundingClientRect()
  return {
    viewport:[innerWidth,innerHeight], dpr:devicePixelRatio, font:style.fontFamily,
    fontSize:parseFloat(style.fontSize), line:rect.height, lineStep:cjk.getBoundingClientRect().top-rect.top,
    cols, rows, renderedRows:lines.length, unit,
    asciiWidth:(english[ruler.length].x-english[0].x)/ruler.length,
    hanWidth:(han[wide.length].x-han[0].x)/wide.length,
    tracking:Math.max(...english.slice(0,ruler.length).map(c=>Math.abs(c.gap))),
    hanTracking:Math.max(...han.slice(0,wide.length).map(c=>Math.abs(c.gap))),
    alignment:Math.max(distance(english,indices(17)),distance(han,indices(9).map(i=>2*i)),
      distance(combined,indices(13).map(i=>i<=8?i:i*2-8))),
    cursorWidth:cursor.width, cursorDelta:cursor.left-rect.left-unit*(prompt+command).length,
    cursorLineDelta:cursor.top-cursorLine.top,
    colors:[0,6,12].map(i=>colors[i].color),
    overflow:Math.max(0,frame.right-innerWidth,frame.bottom-innerHeight,-frame.left,-frame.top),
    rowIndex:lines.indexOf(ascii)+1,
  }
}

async function test(phone) {
  await withCore(async ({browser,home,origin,token,rpc}) => {
    const host = await rpc('ServerService.AddLocal','本机开发')
    fs.writeFileSync(home+'/terminal-sample',sample)
    const initial = phone ? {width:390,height:844} : {width:1360,height:860}
    const narrow = phone ? {width:320,height:720} : {width:1080,height:740}
    const page = await browser.newPage({viewport:initial,isMobile:phone,hasTouch:phone,
      deviceScaleFactor:phone ? 2 : 1,serviceWorkers:'block'})
    const $ = selector => page.locator(selector)
    const screen = $('.xterm-screen:visible').first()
    const debug = await page.context().newCDPSession(page)
    await debug.send('DOM.enable')
    await debug.send('CSS.enable')
    const fontsUsed = async index => {
      const {root} = await debug.send('DOM.getDocument')
      const {nodeId} = await debug.send('DOM.querySelector', {
        nodeId:root.nodeId,selector:'.xterm-rows > div:nth-child('+index+')',
      })
      const {fonts} = await debug.send('CSS.getPlatformFontsForNode',{nodeId})
      return fonts.map(f=>f.familyName)
    }
    const errors = [], calls = []
    page.setDefaultTimeout(16000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => { if (r.url().endsWith('/api/call')) calls.push(r.postDataJSON()) })
    const matching = method => calls.filter(c=>c.name.endsWith('TerminalService.'+method))
    const shot = async name => {
      if (process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'/terminal-'+name+'.png',animations:'disabled'})
    }
    try {
      await page.addInitScript(v=>localStorage.setItem('agentmux.token',v),token)
      await page.goto(origin)
      if (phone) {
        await $('.ph-nav button').filter({hasText:'资源'}).click()
        await $('.ph-sessions-link').click()
        await $('.ph-sessions .ph-pick').filter({hasText:host.name}).last().click()
      } else {
        await $('.mx-strip nav button').filter({hasText:'主机'}).click()
        await $('.d-host-detail .am-task-actions button').filter({hasText:'打开终端'}).click()
      }
      await screen.waitFor()
      const panel = $('.dterm-panel-bar button:last-child:visible')
      if (!phone && await panel.count()) {
        await panel.click()
        await panel.waitFor({state:'hidden'})
      }
      await page.mouse.move(1,1)
      await page.waitForFunction(()=>document.querySelector('.xterm-rows')?.textContent.trim())
      await page.evaluate(()=>document.fonts.ready)
      const session = (await rpc('TerminalService.List'))[0]
      assert(session.alive && session.serverId===host.id)
      const input = $('.xterm-helper-textarea').first()
      const type = async text => {
        await input.focus()
        await page.keyboard.insertText(text)
      }
      const metrics = []
      const prefix = phone?'phone':'desktop'
      const controls = !process.argv.includes('--baseline')
      // A missing CJK face is a legitimate platform fallback. Where the
      // mixed-script font exists, regressions must not go unnoticed just
      // because xterm managed to preserve column boundaries by adding gaps.
      const hasCjkMono = controls && await page.evaluate(async () => {
        try {
          await new FontFace('terminalProbe','local("Noto Sans Mono CJK SC")').load()
          return true
        } catch { return false }
      })
      const names = ['','-narrow','-restore']
      if (controls) names.push('-native','-reset')
      const panelOpen = $('.tt-panel[open]')
      async function settings() {
        await $('.tt-open:visible').click()
        await panelOpen.waitFor()
        assert(await panelOpen.evaluate(el=>{
          const r = el.getBoundingClientRect()
          return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && el.scrollWidth<=el.clientWidth+1
        }), 'font controls overflow the viewport')
      }
      for (const [i,suffix] of names.entries()) {
        const name = prefix+suffix
        if (i) {
          // Closing controls on a phone does not automatically bring the
          // software keyboard back. Refocus before editing the existing line.
          await input.press('Control+u')
          await screen.locator('.xterm-rows > div').filter({hasText:prompt+command}).waitFor({state:'detached'})
          const previous = matching('Resize').length
          if (i<3) {
            const viewport = i===1 ? narrow : initial
            await page.setViewportSize(viewport)
            if (!phone) await debug.send('Emulation.setDeviceMetricsOverride',{
              ...viewport,deviceScaleFactor:i===1?1.25:1,mobile:false,
            })
          } else {
            await settings()
            if (i===3) {
              await panelOpen.locator('.tt-plus').click()
              await panelOpen.locator('.tt-row button[aria-pressed]').last().click()
              await panelOpen.locator('select').selectOption('native')
              await shot(prefix+'-controls')
            } else await panelOpen.locator('.tt-reset').click()
            await panelOpen.locator('header button').click()
            await page.mouse.move(1,1)
          }
          await page.waitForFunction(last=>document.querySelectorAll('.xterm-rows > div').length!==last,metrics.at(-1).rows)
          const current = await screen.locator('.xterm-rows > div').count()
          for (let j=0;j<100;j++) {
            const requests = matching('Resize')
            if (requests.length>previous && requests.at(-1).args[2]===current) break
            await delay(50)
          }
          assert(matching('Resize').length>previous,'missing PTY resize')
        }
        await type('round='+i+'; . '+home+'/terminal-sample')
        await page.keyboard.press('Enter')
        await screen.locator('.xterm-rows > div').filter({hasText:'PTY '+i}).waitFor()
        await screen.locator('.xterm-rows > div').filter({hasText:wide}).waitFor()
        await type(command)
        await screen.locator('.xterm-rows > div').filter({hasText:prompt+command}).waitFor()
        const m = await screen.evaluate(geometry,{ruler,wide,mixed,prompt,command})
        m.asciiFonts = await fontsUsed(m.rowIndex)
        m.wideFonts = await fontsUsed(m.rowIndex+1)
        metrics.push(m)
        console.log(name, JSON.stringify(m,(key,v)=>key==='font' ? undefined : typeof v==='number'?+v.toFixed(3):v))
        await shot(name)
        if (controls && i===1) {
          await settings()
          await shot(name+'-controls')
          await panelOpen.locator('header button').click()
          await page.mouse.move(1,1)
        }
      }
      if (process.env.SHOTS) fs.writeFileSync(process.env.SHOTS+'/terminal-'+(phone?'phone':'desktop')+'.json',JSON.stringify(metrics,null,2))
      for (const [i,m] of metrics.entries()) {
        if (hasCjkMono && names[i]!=='-native') assert(m.hanTracking<0.2,'large CJK spacing correction')
        assert.equal(m.rows,m.renderedRows)
        assert(m.tracking<0.5,'large per-character spacing correction')
        assert.equal(new Set(m.colors).size,3)
        assert(Math.abs(m.lineStep-m.line)<0.2 && m.line>=m.fontSize)
        assert(m.overflow<1)
        assert(Math.abs(m.cursorWidth-m.unit)<1 && Math.abs(m.cursorDelta)<1 && Math.abs(m.cursorLineDelta)<1)
        assert(Math.abs(m.hanWidth-2*m.asciiWidth)<0.2 && m.alignment<1)
      }
      assert(metrics[1].cols!==metrics[0].cols && metrics[1].rows<metrics[0].rows)
      const dimensions = m => [m.cols,m.rows,m.unit]
      assert.deepEqual(dimensions(metrics[0]),dimensions(metrics[2]))
      if (controls) {
        assert.equal(metrics[3].fontSize,metrics[0].fontSize+1)
        assert.notEqual(metrics[3].font,metrics[0].font)
        assert(metrics[3].line>metrics[0].line)
        assert.deepEqual(dimensions(metrics[4]),dimensions(metrics[0]))
        assert.equal(metrics[4].font,metrics[0].font)
      }
      await page.keyboard.press('Enter')
      await screen.locator('.xterm-rows > div').filter({hasText:'ready'+prompt.trim()}).waitFor()
      assert.equal(matching('OpenShell').length,1)
      assert(matching('WriteSeq').some(c=>c.args[0]===session.id))
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'phone':'desktop','local PTY, ASCII, CJK, ANSI, cursor, resize and restore')
    } catch (e) {
      console.error(errors,(await $('body').innerText()).slice(-720))
      await shot(phone?'phone-error':'desktop-error')
      throw e
    } finally { await page.close() }
  })
}

test(false).then(()=>test(true)).catch(e=>{console.error(e);process.exitCode=1})
