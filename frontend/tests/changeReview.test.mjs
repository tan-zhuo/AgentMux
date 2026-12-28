import assert from 'node:assert/strict'
import test from 'node:test'
import { changeRequest, changeReview, hasVersion, versionGoal } from '../src/lib/changeReview.ts'
import { dialogueCalls, invalidRule, invalidStep } from '../src/lib/workflow.ts'

const people = ['小唐', '阿雨', '小许'].map((name,i) => ({id: 'p'+i, name}))
test('a change request requires an unambiguous leading group address', () => {
  for (const token of ['＠全体成员，','@全體成員：','@全員 ', ' @EveryOne ', '@ALL ']) {
    assert.equal(changeRequest(token + ' v2 评审', people), 'v2 评审')
  }
  for (const text of ['a@all mail', '问 @全体成员 方案', '@allstars', '@小许 今天']) {
    assert.equal(changeRequest(text, people), undefined)
  }
  assert.equal(changeRequest('@all hello', [{name:'All'}]),undefined)
  assert.equal(changeRequest('@全体成员 你好', [{name:'全体成员'}]),undefined)
})

test('each receiver checks directly with the presenter and has an independent two-round limit', () => {
  for (const lang of ['zh','zh-Hant','ja','en']) {
    const template = changeReview(lang, people)
    assert.deepEqual(template.steps.map(s => s.agentId),people.map(p => p.id))
    assert.equal(invalidRule(template.steps),undefined)
    assert.equal(invalidStep(template.steps),-1)
    assert.ok(template.steps.every(s => s.readOnly))
    assert.deepEqual(template.steps.map(s => s.dependsOn), [[],[1],[1]])
    assert.equal(dialogueCalls(template),8)
    assert.deepEqual(template.steps.slice(1).map(s => s.handoffs[0].mode), ['confirm','confirm'])
  }
})

test('the public goal references only a project title and version, never the body or history', () => {
  const doc = {id:'d',title:'Price $&',projectId:'copy',version:3,enabled:true,body:'private',history:[{body:'older'}]}
  const p = {project:{id:'copy'}, knowledge:[doc]}
  const goal = versionGoal('zh',doc)
  assert.ok(goal.includes('Price $& · v3'))
  assert.doesNotMatch(JSON.stringify([goal, changeReview('en',people,doc)]),/private|older/)
  assert.equal(hasVersion(p,doc),true)
  for (const delta of [{version:4},{id:'other'},{enabled:false},{projectId:'other'}]) {
    assert.equal(hasVersion({...p,knowledge:[{...doc,...delta}]},doc),false)
  }
  assert.equal(hasVersion({...p,project:{id:'another'}},doc),false)
})
