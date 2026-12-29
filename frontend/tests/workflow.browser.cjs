// Run on an isolated headless Linux core with temporary CLI doubles. No vendor credentials.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

const scenario = regression => withCore(async ({ browser, home, rpc, origin, token }) => {
  fs.writeFileSync(home + '/.profile', 'export PATH="$HOME/.local/bin:/usr/bin:/bin"\n')
  const bin = home + '/.local/bin'
  await rpc('TreeService.SetSetting', 'theme', 'macos-light')
  const host = await rpc('ServerService.AddLocal', '研发机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const departments = ['产品研发', '质量保障', '项目管理'].map(name => ({ name, id: randomUUID() }))
  const group = { id: randomUUID(), name: '下单体验优化', topic: '库存校验与下单联调', memberIds: [] }
  const profiles = []
  const log = home + '/calls.log'
  fs.writeFileSync(log, '')
  for (const [nickname, title, department, avatar, command, path] of [
    ['阿岚', '后端工程师', 0, '🐼', 'codex', 'orders'],
    ['青柠', '前端工程师', 0, '🐳', 'claude', 'checkout'],
    ['星野', '测试工程师', 1, '🐧', 'gemini', 'tests'],
    ['小满', '测试评审', 1, '🐰', 'codex', 'review'],
    ['小禾', 'Leader', 2, '🦊', 'claude', 'delivery'],
  ]) {
    fs.mkdirSync(home + '/' + path)
    const ws = await rpc('TreeService.SaveWorkspace', { name: title, projectId: project.id, serverId: host.id,
      remotePath: home + '/' + path, env: { PATH: bin } })
    const member = await rpc('AgentService.Save', { name: nickname, command, workspaceId: ws.id })
    group.memberIds.push(member.id)
    profiles.push({ agentId: member.id, nickname, title, departmentId: departments[department].id, avatar })
  }
  const lead = profiles[4]
  group.leaderId = lead.agentId
  await rpc('OrchService.SaveRoomDirectory', { revision: 0, profiles, departments, groups: [group] })
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  for (const cli of ['codex', 'claude', 'gemini']) {
    fs.writeFileSync(bin + '/' + cli, `#!/usr/bin/python3
import sys,json,os
lines=sys.stdin.read().splitlines()
payload=[json.loads(s) for s in lines if s.startswith('{')]
data=payload[0]
regression=${regression ? 'True' : 'False'}
if lines[0]=='HANDOFF_REPLY':
    assert os.path.basename(os.getcwd())=='orders' and data["step"]==1
    assert sys.argv[1:]==["exec","-s","read-only","-"]
    event="reply"
    if data["history"]:
        assert "409" in data["history"][0]["answer"] and "地址" in data["question"]
        print("保留用户已经填好的收货地址，只更新可买数量。")
    else:
        assert "409" in data["question"]
        print("是的。返回 409，同时附上可买数量。")
else:
    assert lines[0]=='TEAM_TASK'
    step=data["task"]
    sources=[a['Number'] for a in (data["dependencyReports"] or [])]
    assert data["workflow"]["standards"]=="每次交接写清接口、证据和待验证风险。"
    assert data["readOnly"] == (not regression or step!=2) and sources==[[],[1],[1,2],[3],[2,3,4],[5]][step-1]
    event=str(step)
    if step==1: print("青柠，订单接口已核对。库存不足时，请用 available 展示可买数量。")
    if step==2:
        if regression: assert sys.argv[1:]==["-p","--permission-mode","acceptEdits"]
        if 'repairRequest' in data:
            assert regression and data["repairRequest"]["step"]==5 and "地址被清空" in data["repairRequest"]["report"]
            assert open('checkout.txt').read()=='reset'
            with open('checkout.txt','w') as f: f.write('preserve')
            event="fixed"
            print("星野，已修复。现在只更新购买数量，地址不再重置。请再跑一次 TC-03。")
        elif regression and payload[-1].get("answer","").startswith("是的"):
            event="again"
            print('HANDOFF_ASK {"step":1,"question":"那修改数量时，已填写的地址怎么处理？"}')
        elif not any(s.get("answer") for s in payload):
            print('HANDOFF_ASK {"step":1,"question":"库存不足时返回 409 吗？需要保留地址吗？"}')
        else:
            event="resume"
            if regression:
                assert payload[-1]["history"][0]["answer"].startswith("是的") and "保留" in payload[-1]["answer"]
                with open('checkout.txt','w') as f: f.write('reset')
            print("收到，我按 409 联调。星野，请覆盖数量调整和地址保留。")
    if step==3: print("小满，已整理三条用例。正常下单、库存不足、修改数量后重试。")
    if step==4: print("三条用例覆盖了主路径和异常恢复，可以执行。\\n[PASS]")
    if step==5:
        if regression and "地址不再重置" not in data['dependencyReports'][0]['Report']:
            print("青柠，TC-03 没通过。库存不足后将数量改为 2，收货地址被清空了。请保留地址，修好后交给我回归。\\n[REVISE #2]")
        elif regression:
            assert "TC-03" in data["previousReport"]
            print("TC-03 回归通过。修改数量后收货地址保持不变，其余 2 条用例也已通过。\\n[PASS]")
        else: print("已验证 3 条用例，库存不足时地址未丢失。小禾，请复核验收清单。")
    if step==6: print("用例、评审与验证结果已核对，可以提交验收。\\n[PASS]")
with open("../calls.log","a") as log:
    print(event,file=log)
`, { mode: 0o700 })
  }
  for (const phone of [false, true]) {
    const page = await browser.newPage({ viewport: phone ? { width: 402, height: 900 } : { width: 1440, height: 1000 },
      deviceScaleFactor: phone ? 2 : 1.25, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const $ = selector => page.locator(selector)
    const calls = () => fs.readFileSync(log, 'utf8').trim()
    const goal = '请完成下单流程的接口联调、用例评审和验收。'
    const owners = [0, 1, 2, 3, 2, 4]
    async function shot(name) {
      await page.mouse.move(1, 1)
      await page.waitForTimeout(250)
      const bad = await $('.wc-node, .wc-workspace, .wc-inspector, .rw-dialog, .wf-actions, .rw-main, .rw-tabs, .rw-balloon-row, .rw-exchange')
        .evaluateAll(nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 2).map(el => [el.className, el.scrollWidth, el.clientWidth]))
      assert.deepEqual(bad, [])
      if (process.env.SHOTS) await page.screenshot({ animations: 'disabled',
        path: process.env.SHOTS + '/' + (phone ? 'phone-' : 'desktop-') + (regression ? 'regression-' : '') + name + '.png' })
    }
    page.setDefaultTimeout(12500)
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
      await page.goto(origin)
      if (!phone) await $('.rw-name').click()
      await $(phone ? '.rw-links .rw-channel' : '.rw-dialog .rw-channel').filter({ hasText: group.name }).click()
      await $('.rw-name h1').filter({ hasText: group.name }).waitFor()
      await $('.rw-workflow').click()
      const node = n => $('.wc-node[data-number="' + n + '"]')
      const inspect = async n => {
        await node(n).click()
        await $('.wc-inspector').waitFor()
      }
      const closeInspector = async () => {
        await $('.wc-inspector-close').click()
        await $('.wc-inspector').waitFor({ state: 'hidden' })
      }
      await node(6).waitFor()
      if (!phone) {
        if (regression) await $('.wf-template select').selectOption('regression')
        for (const [n, i] of owners.entries()) {
          await inspect(n + 1)
          await $('.wf-who').selectOption(profiles[i].agentId)
          if (regression && n === 1) await $('.wf-permission').selectOption('write')
          await closeInspector()
        }
        await $('.wc-settings').click()
        assert.equal(await $('.wf-scope').inputValue(), 'room')
        assert.equal(await $('.wf-default option[value="blank"]').count(), 0)
        if (regression) await $('.wf-scope').selectOption('shared')
        assert.equal(await $('.wf-clarify').isChecked(), regression)
        if (regression) {
          await $('.wf-max-questions').selectOption('2')
          await $('.wf-max-repairs').selectOption('4')
          await shot('limits')
        }
        await $('.wf-name').fill(regression ? '下单缺陷修复与回归' : '订单联调与验收')
        await $('.wf-rules').fill('每次交接写清接口、证据和待验证风险。')
        await $('.wf-clarify').check()
        await $('.wc-panel-close').click()
        await $('.wf-save').click()
        await $('.wc-feedback [role=status]').waitFor()
        const { templates } = await rpc('OrchService.WorkflowCatalog')
        assert.equal(templates[0].roomId || '', regression ? '' : group.id)
        assert.deepEqual(templates[0].steps.map(s => s.agentId), owners.map(i => profiles[i].agentId))
        assert.ok(templates[0].steps.every(s => s.nodeId && s.position))
        if (regression) assert.deepEqual(templates[0].steps[4].repairTo, [1, 2])
        await $('.wc-settings').click()
        await $('.wf-default').selectOption(templates[0].id)
        await $('.wc-feedback [role=status]').filter({ hasText: '默认流程已更新' }).waitFor()
        assert.deepEqual((await rpc('OrchService.WorkflowCatalog')).defaults, { [group.id]: templates[0].id })
        await $('.wc-panel-close').click()
      } else {
        const lib = await rpc('OrchService.WorkflowCatalog')
        const opt = $('.wf-template select')
        await opt.locator('option[value="' + lib.templates[0].id + '"]').waitFor({ state: 'attached' })
        assert.equal(await opt.inputValue(), lib.templates[0].id, 'group must reopen on the chosen default')
        await inspect(5)
        assert.equal(await $('.wf-who').inputValue(), profiles[2].agentId)
        await closeInspector()
        await $('.wc-settings').click()
        await $('.wf-default').selectOption('')
        await $('.wc-feedback [role=status]').filter({ hasText: '已取消本群默认' }).waitFor()
        assert.deepEqual((await rpc('OrchService.WorkflowCatalog')).defaults, {})
        assert.equal(await opt.inputValue(), lib.templates[0].id, 'clearing a default must keep the open canvas')
        assert.ok(await $('.wf-clarify').isChecked())
        if (regression) {
          assert.equal(await $('.wf-max-questions').inputValue(), '2')
          assert.equal(await $('.wf-max-repairs').inputValue(), '4')
        }
        await $('.wc-panel-close').click()
      }
      await $('.wf-goal').fill(goal)
      await $('.wc-feedback [role=status]').waitFor({ state: 'hidden' })
      await shot('workflow')
      if (phone) {
        const first = await node(1).boundingBox(), third = await node(3).boundingBox()
        assert.ok(first.width > 120 && Math.abs(first.x - third.x) < 2 && first.y < third.y)
      }
      await inspect(regression ? 5 : 4)
      await $('.wf-instruction').waitFor()
      assert.ok(await $('.wf-gate').isChecked())
      if (regression) assert.ok(await $('.wc-inspector [data-link=repair]').count() >= 2)
      await shot('workflow-edit')
      await closeInspector()
      await $('.wf-next').click()
      await $('.wf-start').waitFor()
      if (regression) await $('.wf-preview .wf-repair-plan').waitFor()
      await shot('workflow-check')
      if (!phone) {
        assert.equal(calls(), '')
        await $('.wf-start').click()
        await $('.wc-workspace').waitFor({ state: 'hidden' })
      } else {
        await $('.wf-back').click()
        await node(6).waitFor()
        await $('.wc-exit').click()
        await $('.am-confirm button').last().click()
        await $('.wc-workspace').waitFor({ state: 'hidden' })
      }
      await $('.wc-workspace').waitFor({ state: 'hidden' })
      await $('.rw-stage[data-stage="6"]').waitFor()
      await $('.rw-reply-message[data-status=done] .rw-stage[data-stage="6"]').waitFor()
      await $('.rw-route summary').first().waitFor()
      if (regression) {
        assert.equal(calls(), '1\n2\nreply\nagain\nreply\nresume\n3\n4\n5\nfixed\n3\n4\n5\n6')
        assert.equal(fs.readFileSync(home + '/checkout/checkout.txt', 'utf8'), 'preserve')
        assert.equal(await $('.rw-exchange').count(), 2)
        assert.equal(await $('.rw-stage').count(), 10)
        assert.equal(await $('.rw-repair').count(), 1)
        assert.equal(await $('.rw-fix-source').count(), 1)
        assert.equal(await $('.rw-stage [data-returned=true]').count(), 1)
        assert.match(await $('.rw-stage[data-stage="5"]').last().innerText(), /复验通过/)
        await shot('verified')
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await $('.rw-repair button').click()
        assert.ok(await $('.rw-fix-source').evaluate(el => el.closest('article') === document.activeElement))
        await shot('return')
        await $('.rw-fix-source').click()
        assert.ok(await $('.rw-repair').evaluate(el => el.closest('article') === document.activeElement))
        await $('.rw-exchange').last().evaluate(el => el.scrollIntoView({ block: 'center' }))
        await shot('questions')
        await $('.rw-run-top .rw-link').click()
        await $('.rw-main').waitFor({ state: 'hidden' })
        if (phone) await $('button.ptm-row').filter({ hasText: '#2青柠' }).first().click()
        const report = phone ? $('.ptm-report .tm-report') : $('.dt-task').nth(1).locator('.tm-report')
        await report.locator('summary').first().click()
        assert.equal(await report.locator('.tm-questions').count(), 2)
        assert.match(await report.innerText(), /保留用户已经填好的收货地址/)
        if (!phone) {
          const qa = $('.dt-task').nth(4).locator('.tm-report')
          await qa.locator('summary').first().click()
          assert.match(await qa.innerText(), /退回给 #2 青柠/)
        }
        assert.deepEqual(errors, [])
        console.log('PASS', phone ? 'phone' : 'desktop', 'two questions, automated return to developer, file edit, QA regression and verification')
        continue
      }
      assert.equal(calls(), '1\n2\nreply\nresume\n3\n4\n5\n6')
      assert.equal(await $('.rw-stage').count(), 6)
      assert.equal(await $('.rw-exchange').count(), 1)
      assert.equal(await $('.rw-handoff').count(), 5)
      assert.match(await $('.rw-exchange').innerText(), /409.*可买数量/)
      const replies = $('.rw-reply-message')
      const keys = await replies.evaluateAll(items => items.map(item => item.id))
      assert.equal(new Set(keys).size, 6)
      await shot('verification')
      await $('.rw-exchange').evaluate(el => el.scrollIntoView({ block: 'center' }))
      await shot('handoff')
      assert.equal(await $('.rw-stage [data-passed=true]').count(), 2)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await replies.nth(0).locator('.rw-handoff button').first().click()
      assert.ok(await replies.nth(1).evaluate(el => el === document.activeElement))
      if (!phone) {
        await replies.nth(4).hover()
        await replies.nth(4).locator('.rw-react-toggle').click()
        await $('.rw-react-menu [data-reaction="👍"]').click()
      }
      await replies.nth(4).locator('.rw-reaction-chip').waitFor()
      assert.equal(await replies.nth(2).locator('.rw-reaction-chip').count(), 0)
      // The management surface must open the actual saved run, not start a
      // second run or inherit the unrelated chat's active project selection.
      const beforeHistory = calls()
      if (phone) await $('.mx-back').click()
      await $(phone ? '.ph-nav button' : '.mx-strip nav button').filter({hasText:'协作'}).click()
      await $('.wl-tab[data-view=history]').click()
      const record = $('.wl-run').filter({hasText:goal})
      await record.waitFor()
      await $('.wl-history select').selectOption('all')
      assert.equal(await record.count(), 0)
      await $('.wl-history select').selectOption(group.id)
      await record.waitFor()
      await shot('workflow-history')
      await record.click()
      await $('.wl-tab[data-view=advanced][aria-pressed=true]').waitFor()
      await $(phone ? 'button.ptm-row:visible' : '.dt-task:visible').first().waitFor()
      assert.equal(calls(), beforeHistory)
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone' : 'desktop', 'saved six stages, repeated owner, exchange, evidence gates and step reactions')
    } catch (error) {
      console.error(errors, calls(), (await $('body').innerText()).slice(-1024))
      if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/workflow-failed.png' })
      throw error
    } finally { await page.close() }
  }
})

scenario(false).then(() => scenario(true)).catch(error => { console.error(error); process.exitCode = 1 })
