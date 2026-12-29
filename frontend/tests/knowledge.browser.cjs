// Linux headless UI test. Inspect exactly what each isolated CLI receives on stdin.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, home, rpc, origin, token }) => {
  const host = await rpc('ServerService.AddLocal', '测试机')
  const project = await rpc('TreeService.SaveProject', { name: '商城' })
  const other = await rpc('TreeService.SaveProject', { name: '商城' })
  const bin = home + '/.local/bin'
  fs.writeFileSync(bin + '/codex', `#!/usr/bin/python3
import os, sys
assert sys.argv[1:] == ["exec", "-s", "read-only", "-"]
question = sys.stdin.read()
assert question.startswith("ROOM_CHAT")
open("prompt", "x").write(question)
print(os.path.basename(os.getcwd()) + "已收到")
`, { mode: 0o700 })
  await rpc('LLMService.SaveConfig', { baseUrl: origin, embedModel: 'offline' })
  const skill = await rpc('SkillService.Create', {
    name: '架构检查', trigger: '评审平台架构和接口设计时核对兼容性。', scope: 'project', projectIds: [project.id],
    steps: [{ description: '列出旧版本回滚路径' }],
  })
  const departments = ['平台研发', '订单组'].map(name => ({ id: randomUUID(), name }))
  departments[1].parentId = departments[0].id
  const profiles = []
  for (const [i, nickname] of ['小禾', '阿岚'].entries()) {
    const remotePath = home + '/' + nickname
    fs.mkdirSync(remotePath)
    const ws = await rpc('TreeService.SaveWorkspace', {
      name: departments[i].name, serverId: host.id, projectId: project.id, remotePath, env: { PATH: bin },
    })
    const agent = await rpc('AgentService.Save', { name: '成员' + i, workspaceId: ws.id, command: 'codex' })
    profiles.push({ agentId: agent.id, nickname, title: i ? 'Leader' : '工程师',
      departmentId: departments[i].id, skillIds: i ? [] : [skill.id] })
  }
  // Same project name and host, distinct project ID. This otherwise eligible
  // member must never appear in the audience for the first project's document.
  const outside = await rpc('TreeService.SaveWorkspace', {
    name: '分店', serverId: host.id, projectId: other.id, remotePath: home, env: { PATH: bin },
  })
  const outsider = await rpc('AgentService.Save', { name: '小满', workspaceId: outside.id, command: 'codex' })
  await rpc('OrchService.SaveRoomDirectory', { revision: 0, groups: [], departments, profiles })
  await rpc('OrchService.SaveConfig', { enabled: true, patrolMinutes: 0 })
  const documents = [
    { title: '公司准则', body: '项目周报每周三提交', departmentId: '', enabled: true },
    { title: '未发布草稿', body: '保密草稿只留在资料库', departmentId: '', enabled: false },
    { title: '平台规范', body: '网关日志按服务名索引', departmentId: departments[0].id, enabled: true },
    { title: '订单规范', body: '订单回执按流水号核验', departmentId: departments[1].id, enabled: true },
  ]
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const $ = selector => page.locator(selector)
  const scope = name => $('.rk-switch button[data-scope="' + name + '"]').click()
  const title = doc => $('.rw-main').getByText(doc.title, { exact: true })
  async function select(doc) {
    await scope(doc.departmentId ? 'department' : 'company')
    if (doc.departmentId) await $('.rk-department select').selectOption(doc.departmentId)
  }
  try {
    await page.addInitScript(value => localStorage.setItem('agentmux.token', value), token)
    await page.goto(origin)
    await $('.rw-tabs button').nth(2).click()
    for (const doc of documents) {
      await select(doc)
      await $('.rk-new').click()
      await $('.rk-title input').fill(doc.title)
      await $('textarea.rk-body').fill(doc.body)
      assert.equal(await $('input.rk-enable').isChecked(), false)
      if (doc.enabled) await $('input.rk-enable').check()
      await $('.rk-save').click()
      await title(doc).waitFor()
    }
    await page.reload()
    await $('.rw-tabs button').nth(2).click()
    const saved = await rpc('OrchService.RoomDirectory')
    assert.equal(saved.knowledge.length, documents.length)
    for (const doc of documents) {
      await select(doc)
      await title(doc).waitFor()
      assert(saved.knowledge.some(item => Object.keys(doc).every(key => item[key] === doc[key])))
    }
    await scope('project')
    await $('.rk-project select').selectOption(project.id)
    await $('.rk-new').click()
    await $('.rk-title input').fill('订单接口约定')
    await $('textarea.rk-body').fill('金额使用整数，单位为分。')
    await $('.rk-enable').check()
    await $('.rk-save').click()
    const version = n => $('.rk-version').filter({ hasText: 'v' + n }).waitFor()
    await version(1)
    await $('.rk-project select').selectOption(other.id)
    assert.equal(await $('.rk-document').count(), 0)
    await $('.rk-project select').selectOption(project.id)
    const edit = () => $('.rk-document button.rw-icon').click()
    await edit()
    await $('textarea.rk-body').fill('旧版单位，禁止发送')
    await $('.rk-save').click()
    await version(2)
    await page.reload()
    await $('.rw-tabs button').nth(2).click()
    await scope('project')
    await $('.rk-project select').selectOption(project.id)
    await version(2)
    await edit()
    await $('.rk-history > summary').click()
    await $('.rk-revision > summary').first().click()
    await $('.rk-restore').click()
    assert.equal(await $('textarea.rk-body').inputValue(), '金额使用整数，单位为分。')
    assert.equal(await $('.rk-enable').isChecked(), false)
    await $('.rk-enable').check()
    await $('.rk-save').click()
    await version(3)
    const latest = await rpc('OrchService.RoomDirectory')
    assert.equal(latest.knowledge.length, documents.length)
    assert.equal(latest.projectKnowledge[0].projectId, project.id)
    assert.deepEqual(latest.projectKnowledge[0].history.map(doc => doc.version), [2, 1])
    const calls = []
    page.on('request', request => {
      if (request.url() === origin + '/api/call') calls.push(request.postDataJSON().name)
    })
    await $('.rk-align').click()
    const speaker = $('.rca-speaker'), receiver = $('.rca-receiver')
    const [target, lead] = profiles
    assert.equal(await speaker.inputValue(), lead.agentId)
    assert.equal(await speaker.locator('option[value="' + outsider.id + '"]').count(), 0)
    assert.equal(await receiver.count(), 1)
    assert.equal(await receiver.inputValue(), target.agentId)
    assert.equal(await receiver.isChecked(), true)
    assert.match(await $('.rca-doc').innerText(), /订单接口约定 · v3/)
    assert.doesNotMatch(await $('.rca-body').innerText(), /金额使用整数|旧版单位|小满/)
    await receiver.uncheck()
    assert.equal(await $('.rca-confirm').isDisabled(), true)
    await receiver.check()
    await $('.rca-confirm').click()

    assert.match(await $('.wf-goal').inputValue(), /订单接口约定.*v3/)
    await $('.wc-rule-badge[data-kind=handoff][data-from="1"][data-to="2"]').click()
    assert.equal(await $('.wc-rule-mode[data-mode=confirm]').getAttribute('aria-pressed'), 'true')
    assert.equal(await $('.wc-rule-rounds').inputValue(), '2')
    assert.deepEqual(await $('.wc-rule-node small').allTextContents(), [lead.nickname, target.nickname])
    await $('.wc-panel-close').click()
    await $('.wf-next').click()
    await $('.wf-start').waitFor()
    assert.equal(await $('.wf-start').isEnabled(), true)
    assert.deepEqual(await $('.wf-item .wf-selected strong').allTextContents(), [lead.nickname, target.nickname])
    assert.equal(await $('.wc-rule-row strong').innerText(), '#1 ' + lead.nickname + ' → #2 ' + target.nickname)
    const checks = await $('.wf-item .wf-check').allInnerTexts()
    assert.equal(checks.length, 2)
    for (const text of checks) {
      assert.match(text, /只读/)
      assert.match(text, /订单接口约定 · v3/)
    }
    assert.doesNotMatch(await $('.wf-preview').innerText(), /金额使用整数|旧版单位|小满/)
    assert(!calls.some(name => /\.(RoomChat|TeamPlan|TeamStart|TeamSubmit|TeamRetry|Launch|Send)$/.test(name)))
    assert.deepEqual(await rpc('OrchService.TeamRuns') || [], [])
    assert.deepEqual(await rpc('OrchService.RoomMessages', 'all', 0) || [], [])
    await page.reload()
    await $('.rw-tabs button').nth(2).click()
    await scope('personal')
    for (const { nickname } of profiles) await $('.rk-section .rw-resource').filter({ hasText: nickname }).waitFor()
    await $('.rw-tabs button').first().click()
    for (const [i, { nickname }] of profiles.entries()) {
      const allowed = documents.filter(doc => doc.enabled && (!doc.departmentId || doc.departmentId === departments[i].id))
      await $('.rw-top .rw-expand').click()
      await $('.mx-room-details .rw-roster .rw-person-name').filter({ hasText: nickname }).click()
      await $('.rw-dialog').filter({ hasText: '公司知识' }).waitFor()
      assert.equal(await $('.emp-identity h2').innerText(), nickname)
      for (const doc of allowed) {
        const key = doc.departmentId ? 'department' : 'company'
        await $('button.emp-row:has([data-resource="' + key + '"])').click()
        assert.deepEqual(await $('.emp-titles li').allTextContents(), [doc.title])
      }
      await $('button.emp-row:has([data-resource="project"])').click()
      assert.deepEqual(await $('.emp-titles li').allTextContents(), ['订单接口约定 · v3'])
      if (i === 0) {
        await $('button.emp-row:has([data-resource="skills"])').click()
        await $('.emp-titles').getByText(skill.name, { exact: true }).waitFor()
        await page.keyboard.press('Escape')
      } else {
        await $('.emp-chat').click()
      }
      await $('.rw-dialog').waitFor({ state: 'hidden' })
      await $('.rw-box textarea').fill((i === 0 ? '@' + nickname + ' ' : '') + '今天要注意什么？')
      await $('.rw-compose-bar .rw-primary').click()
      assert.match(await $('.am-confirm').innerText(), /订单接口约定 · v3/)
      await $('.am-confirm button').last().click()
      await $('.rw-reply-message[data-status=done]').filter({ hasText: nickname + '已收到' }).waitFor()
      const prompt = fs.readFileSync(home + '/' + nickname + '/prompt', 'utf8')
      for (const doc of documents) {
        assert.equal(prompt.includes(doc.body), allowed.includes(doc), nickname + ' · ' + doc.title)
      }
      assert(prompt.includes('金额使用整数，单位为分。'))
      assert(prompt.includes('"version":3'))
      assert.equal(prompt.includes('旧版单位，禁止发送'), false)
      assert.equal(prompt.includes('列出旧版本回滚路径'), i === 0)
      await $('.rw-clear-reply').click()
    }
    assert.deepEqual(errors, [])
    console.log('PASS employee card, company, direct department and versioned project knowledge, restore, scoped handoff approval without dispatch, draft exclusion, individual skill and reload')
  } catch (e) {
    console.error(errors, (await $('body').innerText()).slice(-650))
    throw e
  } finally { await page.close() }
}).catch(error => { console.error(error); process.exitCode = 1 })
