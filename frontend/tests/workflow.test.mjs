import assert from 'node:assert/strict'
import test from 'node:test'
import {
  emptyStep, handoffAssignment, invalidRoute, invalidStep, normalizeTemplate, presetTemplate,
  questionLimit, repairOptions, sameWorkflow, shiftStep, workflowSpec,
} from '../src/lib/workflow.ts'
import { possibleReturns, retryNumbers } from '../src/lib/team.ts'

test('delivery routes contracts, peer review, tests and acceptance, defaulting to read-only in each language', () => {
  for (const locale of ['zh', 'zh-Hant', 'ja', 'en']) {
    const workflow = presetTemplate('delivery', locale)
    assert.ok(workflow.name && workflow.rules)
    assert.equal(invalidStep(workflow.steps), -1)
    assert.deepEqual(workflow.steps.map(s => s.dependsOn), [[], [1], [1, 2], [3], [2, 3, 4], [5]])
    assert.deepEqual(workflow.steps.map(s => s.gate), [false, false, false, true, false, true])
    assert.ok(workflow.steps.every(s => s.readOnly && !s.agentId))
    assert.equal(normalizeTemplate(workflow).clarify, false)
    const compact = presetTemplate('compact', locale)
    assert.equal(invalidStep(compact.steps), -1)
    assert.deepEqual(compact.steps.map(s => s.dependsOn), [[], [], [1, 2]])
    assert.ok(compact.steps[2].gate)
    assert.equal(invalidStep(presetTemplate('blank', locale).steps), 0)
  }
})

test('suggest only unambiguous owners in this group and allow separate assignments to the same employee', () => {
  const people = ['后端工程师', '后端', '测试员', 'Leader'].map((title, i) => ({ id: String(i), profile: { title } }))
  const steps = presetTemplate('delivery', 'zh', people).steps
  assert.deepEqual(steps.map(s => s.agentId), ['', '', '2', '', '2', '3'])
  assert.notEqual(steps[2].instruction, steps[4].instruction)
  assert.deepEqual(handoffAssignment(steps[4]), { instruction: steps[4].instruction, readOnly: true, dependsOn: [2, 3, 4] })
})

test('reordering preserves the intended sources and refuses forward edges, even for repeated owners', () => {
  const steps = [[], [], [1], [2, 3]].map((dependsOn, i) => ({
    ...emptyStep(i), agentId: 'same', name: 's' + i, dependsOn, instruction: 'check',
  }))
  assert.equal(invalidStep(steps), -1)
  const next = shiftStep(steps, 0, 1)
  assert.deepEqual(next.map(s => s.name), ['s1', 's0', 's2', 's3'])
  assert.deepEqual(next.map(s => s.dependsOn), [[], [], [2], [1, 3]])
  assert.equal(shiftStep(next, 1, 1), null)
  assert.equal(shiftStep(next, 3, -1), null)
  assert.equal(shiftStep(next, 0, -1), null)
  assert.deepEqual(shiftStep(next, 1, 0).map(s => s.dependsOn), [[], [], [1, 2]])
  assert.deepEqual(steps[2].dependsOn, [1])
  assert.equal(shiftStep([steps[0]], 0, 0), null)
})

test('invalid or duplicate handoffs and blank instructions cannot pass review', () => {
  const steps = presetTemplate('compact', 'en').steps
  for (const dependsOn of [[1, 1], [0], [1.5], [3], [4]]) {
    assert.equal(invalidStep([...steps.slice(0, 2), { ...steps[2], dependsOn }]), 2)
  }
  assert.equal(invalidStep([{ ...steps[0], instruction: '  ' }]), 0)
  assert.equal(invalidStep([{ ...steps[0], name: '  ' }]), 0)
})

test('template persistence retains opt-in, permissions and owner but excludes run-specific goal and Git', () => {
  const flow = presetTemplate('compact', 'zh')
  const base = { ...flow, clarify: true, goal: 'private request', git: true }
  base.steps[1] = { ...base.steps[1], instruction: '  接口联调  ', agentId: 'member-id', readOnly: false }
  const normalized = normalizeTemplate(base)
  assert.equal(normalized.clarify, true)
  assert.equal('goal' in normalized || 'git' in normalized, false)
  assert.equal(normalized.steps[1].agentId, 'member-id')
  assert.equal(normalized.steps[1].instruction, '接口联调')
  assert.equal(normalized.steps[1].readOnly, false)
  assert.equal(presetTemplate('compact', 'zh').steps[1].readOnly, true)
})

test('regression template routes defects to the correct developers and preserves approval on reload', () => {
  for (const locale of ['zh', 'zh-Hant', 'ja', 'en']) {
    const template = presetTemplate('regression', locale)
    const { steps } = template
    assert.equal(invalidRoute(steps), -1)
    assert.equal(invalidStep(steps), -1)
    assert.ok(steps.every(s => s.readOnly))
    assert.deepEqual(steps.map(s => s.repairTo ?? []), [[], [], [], [3], [1, 2], [5]])
    assert.deepEqual(repairOptions(steps, 4), [1, 2, 3, 4])
    assert.deepEqual(retryNumbers(steps, 2), [2, 3, 4, 5, 6])
    const spec = workflowSpec(template)
    assert.equal(questionLimit(spec), 3)
    assert.equal(spec.maxRepairs, 3)
    assert.ok(sameWorkflow(spec, workflowSpec(normalizeTemplate(template))))
    assert.ok(!sameWorkflow(spec, { ...spec, maxQuestions: 1 }))
    assert.ok(!sameWorkflow(spec, { ...spec, maxRepairs: 2 }))
    assert.ok(!sameWorkflow(spec, { ...spec, steps: spec.steps.map(({ name, gate }) => ({ name, gate })) }))
    assert.ok(!sameWorkflow(spec, { ...spec, steps: spec.steps.map(s => ({ ...s, gate: true })) }))
  }
})

test('legacy opt-in stays at one question, controls without routes or questions send zero budget', () => {
  const base = presetTemplate('delivery', 'zh')
  assert.equal(questionLimit(normalizeTemplate({ ...base, clarify: true })), 1)
  assert.equal(questionLimit(normalizeTemplate({ ...base, clarify: true, maxQuestions: 0 })), 1)
  assert.equal(questionLimit(normalizeTemplate({ ...base, clarify: true, maxQuestions: 10 })), 10)
  const limits = workflowSpec({ ...base, clarify: false, maxQuestions: 3, maxRepairs: 2 })
  assert.equal(limits.maxQuestions, 0)
  assert.equal(limits.maxRepairs, 0)
  assert.ok(sameWorkflow(limits, base))
})

test('return links must be unique, from a gate to upstream ancestors, and follow reordered steps', () => {
  const steps = [[], [], [1], [2, 3]].map((dependsOn, i) => ({
    ...emptyStep(i), name: 's' + i, instruction: 'inspect', dependsOn,
  }))
  for (const repairTo of [[1, 1], [0], [2], [3], [4], [1.5]]) {
    assert.equal(invalidRoute([...steps.slice(0, 2), { ...steps[2], gate: true, repairTo }]), 2)
  }
  assert.equal(invalidRoute([...steps.slice(0, 2), { ...steps[2], repairTo: [1] }]), 2)
  steps[3] = { ...steps[3], gate: true, repairTo: [1] }
  assert.equal(invalidRoute(steps), -1)
  const next = shiftStep(steps, 0, 1)
  assert.deepEqual(next[3].repairTo, [2])
  assert.deepEqual(shiftStep(next, 2, 0)[2].repairTo, [])
  assert.deepEqual(shiftStep(next, 0, 0)[2].repairTo, [1])
  assert.deepEqual(steps[3].repairTo, [1])
})

test('retry approval warns about every possible additional writer within remaining round budget', () => {
  const workflow = presetTemplate('regression', 'en')
  const run = { workflow, tasks: workflow.steps }
  assert.deepEqual(possibleReturns(run, [6], 0), [])
  assert.deepEqual(possibleReturns(run, [6], 1), [5])
  assert.deepEqual(possibleReturns(run, [6], 2), [1, 2, 3, 4, 5])
  assert.deepEqual(possibleReturns(run, [4, 5, 6], 10), [1, 2, 3])
})
