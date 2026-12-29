import assert from 'node:assert/strict'
import test from 'node:test'
import { enterpriseRoles } from '../src/lib/itDelivery.ts'
import { itRoles, rolePreset } from '../src/lib/itRoles.ts'
import { retryNumbers } from '../src/lib/team.ts'
import {
  dialogueCalls, handoffAssignment, invalidRoute, invalidRule, invalidStep, normalizeTemplate,
  presets, presetTemplate, workflowSpec,
} from '../src/lib/workflow.ts'
import { expandGraph, hydrateGraph, sameCanvas } from '../src/lib/workflowGraph.ts'

const roles = ['product', 'pm', 'tech', 'backend', 'frontend', 'qa', 'tech', 'qa', 'security', 'ops', 'product', 'pm']
const roster = language => itRoles.map(role => ({
  id: role + '-id', profile: { title: rolePreset(role, language).title },
  agent: { command: 'codex' }, workspace: { remotePath: '/work/' + role }, host: { kind: 'ssh' },
}))

test('enterprise delivery is an additional localized preset with twelve read-only steps for eight employees', () => {
  assert.deepEqual(presets.slice(0, 5), ['delivery', 'confirmation', 'regression', 'compact', 'blank'])
  assert.equal(presets[5], 'enterprise')
  assert.deepEqual(enterpriseRoles, roles)
  for (const language of ['zh', 'zh-Hant', 'ja', 'en']) {
    const people = roster(language)
    const flow = presetTemplate('enterprise', language, people)
    assert.equal(flow.id, 'enterprise')
    assert.ok(flow.name.trim() && flow.rules.trim())
    assert.equal(invalidStep(flow.steps), -1)
    assert.equal(invalidRoute(flow.steps), -1)
    assert.equal(invalidRule(flow.steps), undefined)
    assert.equal(dialogueCalls(flow), 0)
    const expanded = expandGraph(flow, people)
    assert.deepEqual(expanded.owners.map(p => p.id), roles.map(role => role + '-id'))
    assert.equal(new Set(expanded.owners).size, 8)
    assert.deepEqual(expanded.flow.steps.map(s => s.role), roles.map(role => rolePreset(role, language).title))
    assert.equal(expanded.flow.steps.length, 12)
    assert.ok(expanded.flow.steps.map(handoffAssignment).every(a => a.readOnly && a.instruction.trim()))
    assert.match(expanded.flow.steps[9].instruction, /不得部署|デプロイ.*禁止|Do not deploy/)
    assert.match(expanded.flow.rules, /禁止部署|デプロイ.*禁止|Do not deploy/)
  }
})

test('require independent evidence from engineering, QA, security, operations and product before PM handover', () => {
  const flow = presetTemplate('enterprise', 'en')
  assert.deepEqual(flow.steps.map(s => s.dependsOn), [
    [], [1], [1, 2], [3], [3], [1, 3], [3, 4, 5, 6], [4, 5, 6, 7],
    [3, 4, 5, 7], [3, 4, 5, 7], [1, 8, 9, 10], [2, 7, 8, 9, 10, 11],
  ])
  const spec = workflowSpec(flow)
  assert.deepEqual(spec.steps.flatMap((s, i) => s.gate ? [i + 1] : []), [7, 8, 9, 10, 11, 12])
  assert.equal(spec.maxRepairs, 3)
  assert.deepEqual(spec.steps.filter(s => s.repairTo.length).map(s => s.repairTo), [[4, 5, 6], [4, 5], [4, 5]])
  for (const target of [4, 5, 6]) {
    assert.deepEqual(retryNumbers(flow.steps, target), [target, 7, 8, 9, 10, 11, 12])
  }
})

test('role suggestions are unambiguous and explicit room bindings never fall back to another employee', () => {
  const people = roster('zh')
  const second = { ...people.find(p => p.id === 'qa-id'), id: 'backup-qa' }
  const ambiguous = [...people, second]
  const owners = (members, bindings) => presetTemplate('enterprise', 'ja', members, bindings).steps.map(s => s.agentId)
  const auto = owners(ambiguous)
  assert.equal(auto[5], '')
  assert.equal(auto[7], '')
  assert.equal(auto[1], 'pm-id')
  assert.equal(auto[11], 'pm-id')
  const selected = owners(ambiguous, { qa: second.id, pm: 'not-in-group', security: '' })
  assert.equal(selected[5], second.id)
  assert.equal(selected[7], second.id)
  assert.equal(selected[1], '')
  assert.equal(selected[11], '')
  assert.equal(selected[8], '')
  assert.equal(owners(people, { tech: 'ops-id' })[9], '')
  const archived = people.map(p => p.id === 'pm-id' ? { ...p, agent: { ...p.agent, archived: true } } : p)
  assert.equal(owners(archived)[1], '')
  assert.equal(owners(archived, { pm: 'pm-id' })[1], '')
})

test('a missing owner blocks execution until manually set and edits never alter the next preset', () => {
  const people = roster('en')
  const flow = hydrateGraph(presetTemplate('enterprise', 'en', people, { backend: '' }))
  assert.equal(new Set(flow.steps.map(s => JSON.stringify(s.position))).size, 12)
  assert.deepEqual(expandGraph(flow, people), { error: 'owner', index: 3 })
  flow.steps[3].agentId = 'backend-id'
  flow.steps[3].readOnly = false
  const approved = normalizeTemplate(flow)
  assert.ok(sameCanvas(flow, approved))
  const run = expandGraph(approved, people)
  assert.deepEqual(run.flow.steps.flatMap((s, i) => !handoffAssignment(s).readOnly ? [i + 1] : []), [4])
  flow.steps[7].repairTo.pop()
  flow.steps[6].dependsOn.pop()
  const fresh = presetTemplate('enterprise', 'en')
  assert.deepEqual(fresh.steps[7].repairTo, [4, 5])
  assert.deepEqual(fresh.steps[6].dependsOn, [3, 4, 5, 6])
  assert.ok(fresh.steps.every(s => s.readOnly && !s.agentId))
})
