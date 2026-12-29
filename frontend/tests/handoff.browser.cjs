// A real local coordinator with three scripted CLI processes. The upstream
// check is paused to prove the group sees the live conversation BEFORE any
// editable task starts. The mobile scenario exercises an unresolved handoff.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token }) => {
  const bin = home + '/.local/bin'
  const serverId = (await rpc('ServerService.AddLocal', '研发机')).id
  const projectId = (await rpc('TreeService.SaveProject', { name: '星图商城' })).id
  const workspace = await rpc('TreeService.SaveWorkspace', { name: '订单服务', projectId,
    serverId, remotePath: home, env: { PATH: bin } })
  const departments = ['研发部', '质量保障'].map(name => ({ id: randomUUID(), name }))
  const dir = await rpc('OrchService.SaveRoomDirectory', {revision: 0, departments, profiles: [], groups: []})
  const hires = await rpc('OrchService.RoomHireBatch', [
    ['阿岚', '后端工程师', 'codex'], ['青柠', '前端工程师', 'claude'], ['星野', '测试主管', 'gemini'],
  ].map(([nickname, title, command], index) => ({
    nickname, title, command, departmentId: departments[index === 2 ? 1 : 0].id, workspaceId: workspace.id,
    revision: dir.revision, roomId: 'all',
  })))
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  for (const name of ['codex', 'claude', 'gemini']) fs.writeFileSync(bin + '/' + name, `#!/usr/bin/python3
import json,sys,os,time
phase = sys.stdin.readline().strip()
msg = next(json.loads(s) for s in sys.stdin if s.startswith('{'))
cli = os.path.basename(sys.argv[0])
def reply(kind,text):
    assert msg['readOnly'] and msg['criteria'].startswith('订单接口 v1.3')
    assert 'plan' in sys.argv or 'read-only' in sys.argv
    print(json.dumps(dict(kind=kind, text=text, ref=msg['ref'])))
with open('events','a') as f: print(phase,cli,file=f)
if msg['goal'].startswith('新版本'):
    assert msg['readOnly'] and ('plan' in sys.argv or 'read-only' in sys.argv)
    if phase=='TEAM_TASK':
        print({'codex':'新版仅允许用分提交，旧版订单不受影响。','claude':'新订单页面需转换单位，旧版展示逻辑不变。','gemini':'我会补充一分、新旧订单并存的回归用例。'}[cli])
    elif phase=='HANDOFF_RESTATE':
        assert cli in ('claude','gemini') and '旧版订单' in msg['report']
        print(json.dumps(dict(ref=msg['ref'],kind='restate',text='仅新订单改动，1 元传 100，旧订单保持原样。')))
    elif phase=='HANDOFF_CHECK':
        assert cli=='codex' and msg['history'][-1]['kind']=='restate'
        print(json.dumps(dict(ref=msg['ref'],kind='confirm',text='是的，旧订单保持原来的约定。')))
    else: raise Exception(phase)
elif phase=='HANDOFF_RESTATE':
    assert cli=='claude' and 'amount' in msg['report']
    if msg['round']==1:
        reply('restate','我理解 19.90 元就传 19.90，库存不足时显示提示。这样对吗？')
    else:
        assert msg['history'][-1]['kind']=='correct' and '1990' in msg['history'][-1]['text']
        reply('restate','明白了，19.90 元传整数 1990。收到 409 时提示库存不足，不再提交订单。')
elif phase=='HANDOFF_CHECK':
    assert cli=='codex' and msg['history'][-1]['kind']=='restate'
    if msg['round']==1:
        reply('correct','金额要用分。19.90 元应传 1990，不能传小数。库存不足返回 409。')
    else:
        for i in range(300):
            if os.path.exists('allow'): break
            time.sleep(.1)
        assert os.path.exists('allow')
        reply('confirm','这次理解一致。请按 v1.3 联调，也检查 0.01 元的边界。')
elif phase=='HANDOFF_REVIEW':
    assert cli=='gemini'
    if msg['agreed']: reply('approve','单位、异常码和边界值都对齐了。可以开始联调。')
    else: reply('dispute','金额单位尚未达成一致，先暂停。请负责人核对接口版本后重试。')
elif phase=='TEAM_TASK':
    if cli=='codex':
        assert '订单接口 v1.3' in json.dumps(msg,ensure_ascii=False)
        print('订单接口 v1.3 已就绪。请核对 amount 的单位和库存不足时的处理。')
    elif cli=='claude':
        assert sys.argv[-1]=='acceptEdits' and '可以开始联调' in sys.stdin.read()
        print('已按分提交金额，覆盖 1 分与 1990 分两个样例。库存不足时会显示提示。')
    else:
        assert '1990' in msg['dependencyReports'][0]['Report']
        print('已核对两个金额样例和库存不足时的 409 响应。')
        print('[PASS]')
else: raise Exception(phase)
`, { mode: 0o700 })

  let saved
  const events = () => fs.existsSync(home + '/events') ? fs.readFileSync(home + '/events', 'utf8') : ''
  for (const phone of [false, true]) {
    await rpc('TreeService.SetSetting', 'theme', phone ? 'macos-dark' : 'macos-light')
    const page = await browser.newPage({viewport: phone ? {width:402,height:900} : {width:1440,height:1010},
      deviceScaleFactor: phone ? 2 : 1.25, isMobile: phone, hasTouch: phone, serviceWorkers:'block'})
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const $ = s => page.locator(s)
    const press = loc => phone ? loc.tap() : loc.click()
    const shot = async suffix => {
      if (!process.env.SHOTS) return
      await page.mouse.move(2, 2)
      await page.waitForTimeout(320)
      await page.screenshot({ animations:'disabled', path:process.env.SHOTS + '/' +
        (phone ? 'phone-' : 'desktop-') + 'handoff-' + suffix + '.png' })
    }
    const rule = $('.wc-rule-badge[data-kind=handoff][data-from="1"][data-to="2"]')
    const turns = $('.rw-dialogue')
    const incoming = $('.rw-inbox-row[data-state=confirmed]')
    const inspect = async n => {
      await press($('.wc-node[data-number="' + n + '"]'))
      await $('.wf-who').selectOption(hires[n - 1].id)
      if (n === 2) await $('.wf-permission').selectOption('write')
      await press($('.wc-inspector-close'))
    }
    const before = events()
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v),token)
      await page.goto(origin)
      if (phone) await $('.rw-channel').filter({ hasText: '全员工作群' }).click()
      await press($('.rw-workflow'))
      await $('.wf-template select').selectOption(phone ? saved.id : 'confirmation')
      if (!phone) {
        for (const n of [1,2,3]) await inspect(n)
      }
      await $('.wf-goal').fill(phone ? '再核对一次支付金额，有分歧先暂停。' : '检查下单金额和库存不足的处理。双方确认后，请星野复核。')
      await press(rule)
      await $('.wc-edge-editor').waitFor()
      if (!phone) {
        await press($('.wc-rule-mode[data-mode=review]'))
        await $('.wc-rule-reviewer').selectOption(hires[2].id)
        await $('.wc-rule-rounds').selectOption('2')
        await $('.wc-rule-criteria').fill('订单接口 v1.3 · 核对 amount 单位、库存不足的错误码和边界值。')
      } else {
        assert.equal(await $('.wc-rule-reviewer').inputValue(),hires[2].id)
        assert.equal(await $('.wc-rule-rounds').inputValue(),'2')
        await $('.wc-rule-rounds').selectOption('1')
      }
      await shot('rule')
      await press($('.wc-panel-close'))
      if (!phone) {
        await press($('.wf-save'))
        await $('.wc-feedback [role=status]').waitFor()
        saved = (await rpc('OrchService.WorkflowCatalog')).templates[0]
        assert.equal(saved.roomId, 'all')
        assert.equal(saved.steps[1].handoffs[0].reviewerId, hires[2].id)
        assert.equal(saved.steps[1].handoffs[0].rounds, 2)
      }
      await press($('.wf-next'))
      await $('.wc-rule-summary').waitFor()
      assert.match(await $('.wc-rule-summary').innerText(), /星野/)
      await shot('approval')
      assert.equal(events(),before)
      await press($('.wf-start'))
      if (!phone) {
        await $('.rw-dialogue[data-kind=restate][data-round="2"]').waitFor()
        assert.equal(await turns.count(),3)
        assert.ok(!events().includes('TEAM_TASK claude'))
        await shot('live')
        fs.writeFileSync(home + '/allow', 'yes')
        await $('.rw-reply-message[data-status=done] .rw-stage[data-stage="3"]').waitFor()
        assert.deepEqual(await turns.evaluateAll(rows => rows.map(row => [row.dataset.kind,row.dataset.from,row.dataset.to])),[
          ['restate','2','1'],['correct','1','2'],['restate','2','1'],['confirm','1','2'],['approve','3','2'],
        ])
        assert.ok(events().indexOf('HANDOFF_REVIEW gemini') < events().indexOf('TEAM_TASK claude'))
        await page.reload()
        await $('.rw-dialogue[data-kind=approve]').waitFor()
        assert.equal(await turns.count(),5)
        await turns.nth(2).evaluate(el => el.scrollIntoView({block:'center'}))
        await shot('conversation')
      } else {
        await $('.rw-dialogue[data-kind=dispute]').waitFor()
        await $('.rw-reply-message[data-status=failed]').waitFor()
        assert.ok(!events().slice(before.length).includes('TEAM_TASK claude'))
        await shot('dispute')
        await $('.rw-dialogue[data-kind=dispute]').evaluate(el => el.scrollIntoView({block:'center'}))
        await shot('conversation')
      }
      await press($('.rw-tabs button').nth(1))
      await $('.rw-inbox').waitFor()
      await shot('inbox')
      await $('.rw-inbox-person').selectOption(hires[1].id)
      await $('.rw-inbox-filter').selectOption(phone ? 'attention' : 'confirmed')
      await press(phone ? $('.rw-inbox-row[data-state=attention]').first() : incoming.first())
      await $('.rw-dialogue:focus').waitFor()
      assert.equal(await $('.rw-dialogue:focus').getAttribute('data-kind'), phone ? 'dispute' : 'approve')
      const beforeChange = events()
      const entry = $('.rw-entry textarea')
      const change = '@全体成员 新版本订单改为整分提交，请确认影响。'
      await entry.fill(change)
      await press($('.rw-send-group .rw-primary'))
      await $('.rca-speaker').selectOption(hires[0].id)
      assert.equal(await $('.rca-receiver:checked').count(),2)
      await shot('audience')
      await press($('.rca-confirm'))
      assert.equal(await $('.wf-goal').inputValue(),change.split(' ')[1])
      assert.equal(await $('.wf-save').count(),0)
      await press($('.wf-next'))
      await $('.wc-rule-summary').waitFor()
      assert.equal(await $('.wc-rule-row').count(),2)
      assert.equal(await $('.wf-item').count(),3)
      assert.equal(events(),beforeChange)
      await shot('change')
      if (phone) {
        await press($('.wf-back'))
        await press($('.wc-exit'))
        await $('.wc-workspace').waitFor({state:'hidden'})
        assert.equal(await entry.inputValue(),change)
        assert.equal(events(),beforeChange)
      } else {
        await press($('.wf-start'))
        await page.waitForFunction(() => document.querySelectorAll('.rw-dialogue[data-kind=confirm]').length === 3)
        await page.waitForFunction(() => document.querySelectorAll('.rw-reply-message[data-status=done] .rw-stage[data-stage="3"]').length === 2)
        assert.equal(await entry.inputValue(),'')
        const produced = events().slice(beforeChange.length).trim().split('\n')
        assert.equal(produced.length,7)
        assert.equal(produced.filter(s => s === 'HANDOFF_CHECK codex').length,2)
        assert.ok(produced.includes('HANDOFF_RESTATE gemini') && produced.includes('HANDOFF_RESTATE claude'))
        await shot('broadcast')
      }
      assert.deepEqual(errors,[])
      console.log('PASS',phone ? 'phone rule reload, dispute, blocked write, inbox, cancel change' : 'desktop rule, live exchange, supervised execution, history, inbox, two separate change acknowledgements')
    } catch(e) {
      await shot('failed')
      console.error(errors,(await $('body').innerText()).slice(-720),events())
      throw e
    } finally { await page.close() }
  }
}).catch(e => {console.error(e);process.exitCode=1})
