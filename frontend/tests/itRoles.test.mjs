import assert from 'node:assert/strict'
import { test } from 'node:test'
import { itRole, itRoles, itRoster, rolePreset } from '../src/lib/itRoles.ts'
import { batchHires, nameIssues, resizeBatch } from '../src/lib/staff.ts'

test('all eight roles have distinct, recognizable localized titles and editable duties', () => {
  assert.deepEqual([...itRoles].sort(), ['backend', 'frontend', 'ops', 'pm', 'product', 'qa', 'security', 'tech'])
  for (const lang of ['zh', 'zh-Hant', 'ja', 'en']) {
    const duties = new Set()
    for (const key of itRoles) {
      const preset = rolePreset(key, lang)
      assert.equal(itRole(preset.title), key)
      assert(preset.title.length <= 60)
      assert(preset.duty.length > 20 && preset.duty.length <= 2000)
      duties.add(preset.duty)
      preset.duty = 'custom instructions'
      assert.notEqual(rolePreset(key, lang).duty, preset.duty)
    }
    assert.equal(duties.size, itRoles.length)
  }
})

test('job titles match exactly and keep project management separate from product', () => {
  for (const [title, role] of [
    [' ＰＭ ', 'pm'], ['ProJect  Manager', 'pm'], ['项目经理（PM）', 'pm'], ['專案經理', 'pm'],
    ['产品经理', 'product'], ['产品经理（PM）', 'product'], ['Product Manager', 'product'], ['プロダクト責任者', 'product'],
    ['技術經理', 'tech'], ['前端开发工程师', 'frontend'], ['Back-end Developer', 'backend'],
    ['QA', 'qa'], ['SRE', 'ops'], ['安全工程师', 'security'],
  ]) assert.equal(itRole(title), role)
  for (const title of ['', ' ', 'VP', 'Leader', '项目经理助理', '前端 / 后端', 'Qatar', 'QA coordinator', 'PMO',
    'Product manager and PM', 'Engineering', 'Engineer', 'designer', '前端设计师', '安全运维', '__proto__']) {
    assert.equal(itRole(title), undefined)
  }
})

test('handoffs separate planning, acceptance, regression, defensive review and operations planning', () => {
  const duty = role => rolePreset(role, 'zh').duty
  assert.match(duty('pm'), /依赖.*排期.*阻塞/)
  assert.match(duty('product'), /需求.*验收标准/)
  assert.match(duty('tech'), /接口契约.*前后端/)
  assert.match(duty('backend'), /前端.*错误码.*测试/)
  assert.match(duty('frontend'), /后端.*联调.*测试/)
  assert.match(duty('qa'), /评审.*复现.*开发者.*回归/)
  assert.match(duty('security'), /仅做防御性审查.*最小权限.*不得包含密钥/)
  assert.match(duty('ops'), /仅编写发布、回滚和监控计划.*不发布、不部署/)
})

test('a generated roster uses ordinary nickname checks and keeps per-person and hidden edits', () => {
  const existing = ['ＮＯＶＡ', 'Luca']
  const names = ['Nova', 'Luca', 'Kai', 'Ava']
  const draft = resizeBatch(undefined, 4, existing, names)
  draft.rows[0] = { nickname: 'Lin', command: 'claude', departmentId: '', title: 'Old title', duty: 'Old duty' }
  const filled = itRoster(draft, 'zh', existing, names)
  assert.equal(draft.count, 4)
  assert.equal(draft.rows[0].title, 'Old title')
  assert.equal(filled.count, 8)
  assert.equal(filled.rows[0].nickname, 'Lin')
  assert.deepEqual(filled.rows.map(r => itRole(r.title)), itRoles)
  assert(!nameIssues(existing, filled.rows.map(r => r.nickname)).some(Boolean))
  filled.rows[1].title = 'Custom'
  const hires = batchHires(filled, { nickname: '', command: 'codex', departmentId: 'engineering', revision: 3, roomId: 'all' })
  assert.ok(hires.every(row=>!row.role))
  assert.deepEqual(batchHires(filled, {roomId:'project'}).map(row=>row.role),itRoles)
  assert.equal(hires[0].command, 'claude')
  assert.equal(hires[0].departmentId, '')
  assert.equal(hires[1].title, 'Custom')
  assert.equal(hires[1].command, 'codex')
  assert.equal(hires[1].departmentId, 'engineering')
  const larger = resizeBatch(filled, 10, existing, names)
  larger.rows[9].title = 'Keep this'
  const shortened = itRoster(larger, 'en', existing, names)
  assert.equal(batchHires(shortened, {}).length, 8)
  assert.equal(resizeBatch(shortened, 10, existing, names).rows[9].title, 'Keep this')
  shortened.rows[0].nickname = 'Nova'
  assert.equal(nameIssues(existing, shortened.rows.map(r => r.nickname))[0], 'taken')
})
