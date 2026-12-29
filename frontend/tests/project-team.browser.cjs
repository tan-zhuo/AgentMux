// Real room and project bindings, one disposable CLI, no vendor credentials.
// Both viewports use the same employees but save to distinct rooms.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { setTimeout: wait } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, origin, token, home }) => {
  const server = await rpc('ServerService.AddLocal', '研发机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const bin = home + '/.local/bin'
  const workspace = await rpc('TreeService.SaveWorkspace', {
    name: '商城应用', projectId: project.id, serverId: server.id, remotePath: home, env: { PATH: bin },
  })
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  const directory = () => rpc('OrchService.RoomDirectory')
  const titles = {
    pm: '项目经理', product: '产品经理', tech: '技术经理', frontend: '前端工程师',
    backend: '后端工程师', qa: '测试工程师', security: '安全工程师', ops: '运维工程师',
  }
  const skills = Object.fromEntries((await rpc('OrchService.RoomRoleSkills')).map(p => [p.role, p]))
  const stages = ['product', 'pm', 'tech', 'backend', 'frontend', 'qa', 'tech', 'qa', 'security', 'ops', 'product', 'pm']

  const openApp = async (page) => {
    await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
    await page.goto(origin)
  }
  const setup = await browser.newPage({ serviceWorkers: 'block' })
  try {
    await openApp(setup)
    await setup.locator('.rw-staff').click()
    await setup.locator('.st-bulk').click()
    await setup.locator('.st-it-roster').click()
    assert.equal(await setup.locator('.st-row-title').count(), 8)
    assert.equal((await directory()).profiles.length, 0, 'prefill must not hire')
    await setup.locator('.st-submit').click()
    await setup.locator('.st-footer [role=status]').waitFor()
  } finally { await setup.close() }
  const initial = await directory()
  assert.equal(initial.profiles.length, 8)
  const employee = Object.fromEntries(Object.entries(titles).map(([role, title]) => {
    const matches = initial.profiles.filter(p => p.title === title)
    assert.equal(matches.length, 1, title)
    return [role, matches[0]]
  }))
  const groups = ['星图商城 · 研发群', '订单体验优化', '方案讨论'].map(name => ({
    id: randomUUID(), name, topic: '库存校验与下单体验', memberIds: initial.profiles.map(p => p.agentId),
    leaderId: employee.pm.agentId,
  }))
  await rpc('OrchService.SaveRoomDirectory', { ...initial, groups })

  fs.writeFileSync(bin + '/codex', `#!/usr/bin/python3
import json, sys
assert sys.argv[1:] == ['exec', '-s', 'read-only', '-']
assert sys.stdin.readline().strip() == 'ROOM_CHAT'
context = json.loads(sys.stdin.read().splitlines()[-1])
with open('member-context.json', 'w') as log:
    json.dump(context, log)
print('已核对接口范围。')
`, { mode: 0o700 })
  async function techContext(group) {
    const run = await rpc('OrchService.RoomChat', {
      roomId: group.id, directoryRevision: (await directory()).revision, goal: '请核对接口范围。',
      hostName: server.name, path: home, cli: 'codex',
      member: { agentId: employee.tech.agentId, projectId: project.id, workspaceId: workspace.id, serverId: server.id },
    })
    for (let i = 0; i < 150; i++) {
      await wait(80)
      const result = await rpc('OrchService.TeamGet', run.id)
      if (result.status === 'running') continue
      assert.equal(result.status, 'accepted', result.tasks[0].error)
      return JSON.parse(fs.readFileSync(home + '/member-context.json', 'utf8'))
    }
    assert.fail('Timed out waiting for the isolated CLI')
  }

  for (const phone of [false, true]) {
    const group = groups[Number(phone)]
    const page = await browser.newPage({ viewport: phone ? { width: 402, height: 900 } : { width: 1440, height: 1000 },
      deviceScaleFactor: phone ? 2 : 1.25, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(15000)
    const $ = selector => page.locator(selector)
    const shot = async label => {
      if (!process.env.SHOTS) return
      await page.mouse.move(1, 1)
      await page.evaluate(() => document.fonts.ready)
      await wait(460)
      await page.screenshot({ animations: 'disabled', path: process.env.SHOTS + '/' +
        (phone ? 'phone-' : 'desktop-') + 'pt-' + label + '.png' })
    }
    const config = async () => (await directory()).groups.find(g => g.id === group.id)
    const projectSelect = $('.pt-project select')
    const techSkill = $('.pt-skill[data-role=tech]')
    async function openTeam() {
      await $('.rw-channel').filter({ hasText: group.name }).click()
      await $('.rw-name h1').filter({ hasText: group.name }).waitFor()
      if (phone) await $('.ba-tools').click()
      await $('.rw-project-team').click()
      await techSkill.waitFor()
    }
    async function save() {
      await $('.pt-save').click()
      await $('.rw-actions [role=status]').waitFor()
      return config()
    }
    try {
      await openApp(page)
      await openTeam()
      await projectSelect.selectOption(project.id)
      await $('.pt-match').click()
      assert(await techSkill.isChecked())
      assert(await $('.pt-delivery').isDisabled(), 'unsaved bindings cannot be dispatched')
      await shot('roster')
      const pm = $('.pt-role[data-role=pm]')
      const source = pm.locator('.pt-source').first()
      await pm.locator('.pt-detail summary').click()
      await source.waitFor()
      const reference = await source.getAttribute('href')
      assert.equal(reference, skills.pm.sources[0])
      assert.match(reference, /^https:\/\/github\.com\//)
      await pm.locator('.pt-detail summary').evaluate(el => el.scrollIntoView({ block: 'start' }))
      await shot('source')
      assert.equal((await config()).projectId, undefined, 'matching is a preview')
      const saved = await save()
      assert.equal(saved.projectId, project.id)
      for (const role of Object.keys(titles)) {
        assert.deepEqual(saved.roles[role], [employee[role].agentId])
        assert.equal(saved.roleSkills[role], skills[role].id)
      }
      await page.reload()
      await openTeam()
      assert.equal(await projectSelect.inputValue(), project.id)
      assert(await techSkill.isChecked())
      await $('.pt-tabs button').nth(1).click()
      await $('.pt-load').nth(7).waitFor()
      assert.equal(await $('.pt-load').count(), 8)
      await shot('capacity')
      await $('.pt-delivery').click()
      await $('.wc-node[data-number="12"]').waitFor()
      assert.equal(await $('.wf-template select').inputValue(), 'enterprise')
      assert.equal(await $('.wc-node').count(), stages.length)
      for (const [i, role] of stages.entries()) {
        const node = $('.wc-node[data-number="' + (i + 1) + '"]')
        assert.equal(await node.locator('.wc-node-who > span:not(.rw-avatar)').textContent(), employee[role].nickname)
        assert.equal(await node.locator('[data-write=false]').count(), 1)
      }
      await $('.wf-goal').fill('核对库存不足时的下单体验，提交接口联调和回归验收计划。')
      await shot('delivery')
      assert.equal((await rpc('OrchService.TeamRuns') ?? []).length, 0)
      const active = await techContext(group)
      assert.equal(active.projectRole, 'tech')
      assert.deepEqual(active.skills.map(s => s.name), [skills.tech.name])
      const other = await techContext(groups[2])
      assert.equal(other.projectRole, undefined)
      assert.deepEqual(other.skills ?? [], [])
      await page.reload()
      await openTeam()
      await techSkill.uncheck()
      const changed = await save()
      assert.equal(changed.roleSkills.tech, undefined)
      assert.equal(changed.roleSkills.pm, skills.pm.id)
      assert.deepEqual(changed.roles, saved.roles)
      const disabled = await techContext(group)
      assert.equal(disabled.projectRole, 'tech')
      assert.deepEqual(disabled.skills ?? [], [])
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone' : 'desktop', 'project roles, skill source, persistence, delivery, cross-room scope and disabling')
    } catch (error) {
      console.error(errors, (await $('body').innerText()).slice(-1200))
      throw error
    } finally { await page.close() }
  }
}).catch(error => { console.error(error); process.exitCode = 1 })
