import assert from 'node:assert/strict'
import test from 'node:test'
import {
  dialogueCalls, emptyStep, invalidRule, normalizeTemplate, presetTemplate, reviewerIDs, sameWorkflow, shiftStep, workflowSpec,
} from '../src/lib/workflow.ts'
import {
  expandGraph, hydrateGraph, linkId, linkSteps, sameCanvas, selectedLink, unlinkSteps,
} from '../src/lib/workflowGraph.ts'

function nodes(...deps) {
  return deps.map((dependsOn, i) => ({
    ...emptyStep(0), name: 'stage ' + i, instruction: 'check', nodeId: 'id' + (i + 1), agentId: 'a' + (i + 1), dependsOn,
  }))
}

test('mutual confirmation is opt-in and inherited questions still share the original per-step budget', () => {
  for (const lang of ['zh', 'zh-Hant', 'ja', 'en']) {
    const flow = presetTemplate('confirmation', lang)
    assert.equal(invalidRule(flow.steps), undefined)
    assert.equal(flow.steps[1].handoffs[0].mode, 'confirm')
    assert.equal(dialogueCalls(flow), 6)
    assert.equal(dialogueCalls(presetTemplate('delivery', lang)), 0)
  }
  const steps = nodes([], [], [], [1, 2, 3])
  const flow = { steps, clarify: true, maxQuestions: 2 }
  steps[3].handoffs = [{ from: 1, mode: 'clarify', rounds: 3 }]
  assert.equal(dialogueCalls(flow), 10)
  steps[3].handoffs.push({ from: 2, mode: 'direct' }, { from: 3, mode: 'review', rounds: 2, reviewerId: 'a2' })
  assert.equal(dialogueCalls(flow), 11)
  assert.equal(invalidRule(steps), undefined)
})

test('only valid connected pairs, distinct approvers and bounded modes can be approved', () => {
  const steps = nodes([], [], [1], [3])
  const rule = { from: 1, mode: 'confirm', rounds: 1 }
  for (const edit of [{ from: 0 }, { from: 2 }, { mode: 'unk' }, { mode: 'direct' }, { reviewerId: 'a2' },
    { rounds: -1 }, { rounds: 11 }, { rounds: 1.5 }, { criteria: '额'.repeat(1001) }]) {
    steps[2].handoffs = [{ ...rule, ...edit }]
    assert.equal(invalidRule(steps).error, 'invalid')
  }
  steps[2].handoffs = [rule, rule]
  assert.equal(invalidRule(steps).error, 'invalid')
  assert.deepEqual([...reviewerIDs(steps, 1, 3)], ['a2', 'a4'])
  for (const reviewerId of [undefined, 'a1', 'a3', 'former']) {
    steps[2].handoffs = [{ ...rule, mode: 'review', reviewerId }]
    assert.equal(invalidRule(steps).error, 'reviewer')
  }
  steps[2].handoffs = [rule]
  Object.assign(steps[2], { departmentId: 'eng', memberIds: ['a1', 'a3'], agentId: '' })
  assert.equal(invalidRule(steps).error, 'sameOwner')
  steps[2].handoffs = [{ ...rule, mode: 'clarify' }]
  assert.equal(invalidRule(steps), undefined)
  Object.assign(steps[3], { gate: true, repairTo: [1], returnRules: [{ to: 3, limit: 1 }] })
  assert.equal(invalidRule(steps).error, 'invalid')
  steps[3].returnRules = [{ to: 1, limit: 11 }]
  assert.equal(invalidRule(steps).error, 'invalid')
  steps[3].returnRules = [{ to: 1, limit: 2 }]
  assert.equal(invalidRule(steps), undefined)
})

test('both directions keep their rules across topological reorders and remove only orphaned settings', () => {
  const steps = nodes([], [], [1], [2], [3, 4])
  steps[2].handoffs = [{ from: 1, mode: 'confirm', rounds: 2 }]
  Object.assign(steps[4], {
    gate: true, repairTo: [1], returnRules: [{ to: 1, limit: 2, criteria: 'case' }],
    handoffs: [{ from: 3, mode: 'review', rounds: 2, reviewerId: 'a1' }, { from: 4, mode: 'direct' }],
  })
  const handoff = linkId(steps, { kind: 'handoff', from: 1, to: 3 })
  const repair = linkId(steps, { kind: 'repair', from: 5, to: 1 })
  const linked = linkSteps(steps, 'id4', 'id1', 'handoff')
  assert.deepEqual(selectedLink(linked, handoff), { kind: 'handoff', from: 3, to: 4 })
  assert.deepEqual(selectedLink(linked, repair), { kind: 'repair', from: 5, to: 3 })
  assert.equal(linked[3].handoffs[0].from, 3)
  assert.deepEqual(linked[4].handoffs, [{ from: 2, mode: 'direct' }, { from: 4, mode: 'review', rounds: 2, reviewerId: 'a1' }])
  assert.deepEqual(linked[4].returnRules, [{ to: 3, limit: 2, criteria: 'case' }])
  assert.equal(invalidRule(linked), undefined)
  const detached = unlinkSteps(linked, 'id1', 'id3', 'handoff')
  assert.equal(selectedLink(detached, handoff), undefined)
  assert.equal(selectedLink(detached, repair), undefined)
  assert.deepEqual(detached[3].handoffs, [])
  assert.deepEqual(detached[4].returnRules, [])
  const deleted = shiftStep(steps, 2, 0)
  assert.deepEqual(deleted[3].handoffs, [{ from: 3, mode: 'direct' }])
  assert.deepEqual(deleted[3].returnRules, [])
  assert.equal(steps[4].handoffs.length, 2)
})

test('department links expand per pair, approval detects dropped rules and changed reviewer identities', () => {
  const people = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, profile: { departmentId: 'team' },
    agent: { command: 'codex' }, workspace: { remotePath: '/repos/shop' }, host: { kind: 'ssh' } }))
  const steps = nodes([], [1], [2])
  Object.assign(steps[0], { departmentId: 'team', agentId: '', memberIds: ['a', 'b'] })
  Object.assign(steps[1], { departmentId: 'team', agentId: '', memberIds: ['c', 'd'], gate: true,
    handoffs: [{ from: 1, mode: 'review', rounds: 3, reviewerId: 'e', criteria: ' use 409 ' }],
    repairTo: [1], returnRules: [{ to: 1, limit: 1, criteria: 'check response' }] })
  steps[2].agentId = 'e'
  const template = normalizeTemplate(hydrateGraph({ id: 'x', name: 'Delivery', rules: '', steps, maxRepairs: 2 }))
  const saved = structuredClone(template)
  assert.ok(sameCanvas(template, saved))
  delete saved.steps[1].handoffs
  assert.ok(!sameCanvas(template, saved))
  const { flow } = expandGraph(template, people)
  assert.equal(dialogueCalls(flow), 28)
  assert.equal(invalidRule(flow.steps), undefined)
  for (const s of flow.steps.slice(2, 4)) {
    assert.deepEqual(s.handoffs.map(r => r.from), [1, 2])
    assert.ok(s.handoffs.every(r => r.reviewerId === 'e' && r.criteria === 'use 409'))
    assert.deepEqual(s.returnRules.map(r => r.to), [1, 2])
  }
  const spec = workflowSpec(flow)
  const json = JSON.parse(JSON.stringify(spec))
  assert.ok(sameWorkflow(spec, json))
  for (const edit of [s => delete s.handoffs, s => delete s.returnRules, s => { s.handoffs[1].rounds++ },
    s => { s.handoffs[1].reviewerId = 'd' }, s => { s.returnRules[1].limit++ }, s => { s.handoffs[0].criteria = 'other' }]) {
    const copy = structuredClone(json)
    edit(copy.steps[2])
    assert.ok(!sameWorkflow(spec, copy))
  }
})
