// Real React Flow gestures and a private Linux core. No vendor model or
// external host is used. The CLI doubles reject the wrong fan-out or join.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token }) => {
  fs.writeFileSync(home + '/.profile', 'export PATH="$HOME/.local/bin:/usr/bin:/bin"\n')
  const bin = home + '/.local/bin'
  const host = await rpc('ServerService.AddLocal', '研发机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const workspace = await rpc('TreeService.SaveWorkspace', { name: '订单服务', projectId: project.id,
    serverId: host.id, remotePath: home, env: { PATH: bin } })
  const departments = ['产品研发', '质量保障', '项目管理'].map(name => ({ id: randomUUID(), name }))
  const dir = await rpc('OrchService.SaveRoomDirectory', { revision: 0, profiles: [], departments, groups: [] })
  const rows = [
    ['阿岚', '后端工程师', 0, 'codex'], ['青柠', '前端工程师', 0, 'claude'],
    ['星野', '测试工程师', 1, 'gemini'], ['小满', '测试评审', 1, 'codex'], ['小禾', 'Leader', 2, 'claude'],
  ].map(([nickname, title, department, command]) => ({
    nickname, title, departmentId: departments[department].id, command, workspaceId: workspace.id,
    revision: dir.revision, roomId: 'all',
  }))
  const staff = await rpc('OrchService.RoomHireBatch', rows)
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  for (const cli of ['codex', 'claude', 'gemini']) {
    fs.writeFileSync(bin + '/' + cli, `#!/usr/bin/python3
import json, sys
message=next(json.loads(s) for s in sys.stdin if s.startswith('{'))
n=message['task']
reports=message['dependencyReports'] or []
assert message['readOnly']
assert [r['Number'] for r in reports]==[[],[1],[1],[2,3],[2,3],[4,5]][n-1]
assert [r['Report'].splitlines()[0] for r in reports]==['report '+str(r['Number']) for r in reports]
assert [r['step'] for r in message['workflow']['repairTo']]==([2,3] if n in [4,5] else [])
with open('steps.log','a') as log: print(n,file=log)
print('report '+str(n))
if n>=4: print('[PASS]')
`, { mode: 0o700 })
  }

  let saved
  for (const phone of [false, true]) {
    await rpc('TreeService.SetSetting', 'theme', phone ? 'macos-light' : 'macos-dark')
    const page = await browser.newPage({ viewport: phone ? { width: 402, height: 900 } : { width: 1440, height: 960 },
      deviceScaleFactor: phone ? 2 : 1.25, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' })
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', err => errors.push(err.message))
    const $ = selector => page.locator(selector)
    const node = n => $('.wc-node[data-number="' + n + '"]')
    const press = async locator => phone ? locator.tap() : locator.click()
    const shot = async name => {
      await page.mouse.move(1, 1)
      await page.waitForTimeout(260)
      if (process.env.SHOTS) await page.screenshot({ animations: 'disabled', path: process.env.SHOTS + '/' +
        (phone ? 'phone-' : 'desktop-') + 'canvas-' + name + '.png' })
    }
    const drag = async (locator, dx, dy) => {
      const rect = await locator.boundingBox()
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + dx, y + dy, { steps: 16 })
      await page.mouse.up()
      await page.waitForTimeout(130)
    }
    const close = async () => { await press($('.wc-inspector-close')); await $('.wc-inspector').waitFor({ state: 'hidden' }) }
    const link = async (from, to, kind) => {
      await press($('.wc-mode-' + kind))
      await press(node(from))
      await press(node(to))
      await press($('.wc-mode-move'))
    }
    try {
      await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
      await page.goto(origin)
      if (phone) await $('.rw-channel').filter({ hasText: '全员工作群' }).click()
      await press($('.rw-workflow'))
      await node(6).waitFor()
      if (!phone) {
        await $('.wf-blank').click()
        await $('.wc-empty').waitFor()
        const build = async (pick, name, details, gate, drop) => {
          if (drop) await pick.dragTo($('.react-flow__pane'), { targetPosition: {x: 742, y: 350} })
          else await pick.click()
          await $('.wf-stage').fill(name)
          await $('.wf-instruction').fill(details)
          if (gate) await $('.wf-gate').check()
          await close()
        }
        const lead = $('.wc-pick[data-item="' + staff[4].id + '"]')
        const department = n => $('.wc-pick[data-item="' + departments[n].id + '"]')
        await build(lead, '需求梳理', '小禾，明确下单场景和接口约束。', false)
        await build(department(0), '前后端联调', '各自核对页面交互和接口约束，列出待修复问题。', false, true)
        await build(department(1), '用例评审与测试', '核对两份研发报告，分别评审并回归测试。', true)
        await build(lead, '交付验收', '核对两位测试人员的结论并给出验收依据。', true)
        await $('.wc-layout').click()
        await page.waitForTimeout(350)
        await node(1).hover()
        const from = $('.react-flow__node').nth(0).locator('.react-flow__handle-right')
        const into = $('.react-flow__node').nth(1).locator('.react-flow__handle-left')
        const a = await from.boundingBox(), b = await into.boundingBox()
        await drag(from, b.x - a.x, b.y - a.y)
        assert.equal(await $('.wc-wire').count(), 1)
        await link(2, 3, 'handoff')
        await link(3, 4, 'handoff')
        await link(3, 2, 'repair')
        assert.equal(await $('.wc-wire').count(), 4)
        assert.equal(await $('.wc-wire-return').count(), 1)
        await link(4, 1, 'handoff')
        await $('.wc-feedback [role=alert]').filter({ hasText: '循环' }).waitFor()
        await $('.wc-feedback button').click()
        assert.equal(await $('.wc-wire').count(), 4)
        await $('.wc-layout').click()
        await page.waitForTimeout(340)
        const initial = await node(1).boundingBox()
        await drag(node(1), -58, 37)
        const moved = await node(1).boundingBox()
        assert.ok(moved.x < initial.x - 24, 'dragging a card must change its world coordinates')
        await $('.wc-undo').click()
        assert.ok(Math.abs((await node(1).boundingBox()).x - initial.x) < 1)
        await $('.wc-redo').click()
        assert.ok(Math.abs((await node(1).boundingBox()).x - moved.x) < 1)
        await $('.react-flow__node').nth(1).press('Enter')
        await $('.wc-inspector').waitFor()
        assert.equal(await $('.wf-stage').inputValue(), '前后端联调')
        await close()
        await $('.wc-settings').click()
        await $('.wf-name').fill('商城交付与质量验证')
        await $('.wf-rules').fill('用验收标准核对用户路径，每次交接注明测试依据。')
        await $('.wc-panel-close').click()
        await $('.wf-goal').fill('检查下单流程，研发和测试分别汇报，最后由小禾验收。')
        await $('.wf-save').click()
        await $('.wc-feedback [role=status]').waitFor()
        saved = (await rpc('OrchService.WorkflowCatalog')).templates[0]
        assert.equal(saved.roomId, 'all', 'all hands is one group, not the shared library')
        assert.ok(saved.steps[0].position.x < 0)
        assert.equal(saved.steps[1].memberIds.length, 2)
        assert.deepEqual(saved.steps[2].repairTo, [2])
        assert.equal(fs.existsSync(home + '/steps.log'), false)
        await page.waitForTimeout(2460)
      } else {
        await $('.wf-template select').selectOption(saved.id)
        await $('.wc-node[data-kind=department]').first().waitFor()
        const library = await rpc('OrchService.WorkflowCatalog')
        assert.deepEqual(library.templates[0], saved)
        await $('.wf-goal').fill('检查下单流程，研发和测试分别汇报，最后由小禾验收。')
      }
      // React Flow measures the new nodes before rendering their SVG edges.
      // Seeing the department card alone does not mean the template has settled.
      await $('.wc-wire').nth(3).waitFor({ state: 'attached' })
      assert.equal(await $('.wc-wire').count(), 4)
      await shot('overview')
      await press(node(2))
      assert.equal(await $('.wc-member input:checked').count(), 2)
      await shot('department')
      await close()
      if (phone) {
        await press($('.wc-mode-handoff'))
        await press(node(1))
        await press(node(4))
        assert.equal(await $('.wc-wire').count(), 5)
        await press($('.wc-undo'))
        assert.equal(await $('.wc-wire').count(), 4)
      }
      await press($('.wf-next'))
      await $('.wf-preview').waitFor()
      assert.equal(await $('.wf-preview .wf-item').count(), 6)
      assert.match(await $('.wf-preview').innerText(), /#4.*#5/)
      await shot('preview')
      if (!phone) {
        assert.equal(await node(3).locator('.wc-node-head small').innerText(), '#4–5')
        await press(node(3))
        assert.deepEqual(await $('.wf-item[data-highlight=true]').evaluateAll(rows => rows.map(row => row.dataset.task)), ['4', '5'])
        assert.ok(await $('.wc-preview-body').evaluate(el => el.scrollTop > 0))
        await shot('assignments')
        assert.equal(fs.existsSync(home + '/steps.log'), false)
        await $('.wf-start').click()
        await $('.rw-reply-message[data-status=done] .rw-stage[data-stage="6"]').waitFor()
        assert.equal(fs.readFileSync(home + '/steps.log', 'utf8').trim(), '1\n2\n3\n4\n5\n6')
      }
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone' : 'desktop', 'canvas layout, department roster, wiring and expanded approval')
    } catch (e) {
      await shot('failed')
      console.error(errors, (await $('body').innerText()).slice(-640))
      throw e
    } finally { await page.close() }
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
