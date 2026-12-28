import assert from 'node:assert/strict'
import test from 'node:test'
import {
  autoLayout, expandGraph, hydrateGraph, linkSteps, sameCanvas, unlinkSteps,
} from '../src/lib/workflowGraph.ts'
import {
  canvasPosition, emptyStep, invalidRoute, invalidStep, normalizeTemplate, presetTemplate, sameWorkflow, workflowSpec,
} from '../src/lib/workflow.ts'

function nodes(...dependencies) {
  return dependencies.map((dependsOn, i) => ({
    ...emptyStep(0), name: 'stage ' + i, nodeId: 'n' + (i + 1), dependsOn, instruction: 'Do the work', agentId: 'a',
  }))
}

function employee(id, departmentId = 'qa') {
  return {
    id, profile: { departmentId }, agent: { command: 'codex' },
    workspace: { remotePath: '/repos/shop' }, host: { kind: 'ssh' },
  }
}

test('legacy templates acquire unique stable IDs and snap a six-step chain to two rows', () => {
  const old = presetTemplate('regression', 'zh')
  const hydrated = hydrateGraph(old)
  assert.ok(old.steps.every(step => !step.nodeId && !step.position))
  assert.equal(new Set(hydrated.steps.map(step => step.nodeId)).size, 6)
  assert.ok(hydrated.steps.every(step => /^[0-9a-f-]{36}$/.test(step.nodeId)))
  const first = hydrated.steps.map(s => s.position)
  assert.equal(first[0].y, first[2].y)
  assert.equal(first[3].y, first[5].y)
  assert.ok(first[3].y > first[0].y && first[2].x === first[3].x)
  assert.ok(first[0].x < first[1].x && first[4].x > first[5].x)
  hydrated.steps[1].position = { x: -411, y: 97 }
  assert.deepEqual(hydrateGraph(hydrated), hydrated)
  assert.equal(invalidRoute(hydrated.steps), -1)
  assert.deepEqual(autoLayout(hydrated.steps).map(s => s.position), first)

  // Migrating one unpositioned node must not cover a hand-placed one.
  const partial = structuredClone(hydrated)
  partial.steps[1].position = partial.steps[0].position
  delete partial.steps[0].position
  const updated = hydrateGraph(partial)
  assert.deepEqual(updated.steps[1].position, first[0])
  assert.notDeepEqual(updated.steps[0].position, first[0])
})

test('narrow screens reflow automatic chains only, preserving all hand-placed positions', () => {
  const desktop = hydrateGraph(presetTemplate('regression', 'zh'))
  const mobile = hydrateGraph(desktop, true)
  assert.deepEqual(mobile.steps.map(s => s.position.x), [0, 0, 0, 316, 316, 316])
  assert.ok(mobile.steps[0].position.y < mobile.steps[1].position.y)
  assert.deepEqual(hydrateGraph(mobile), desktop)
  desktop.steps[5].position.y += 2
  assert.deepEqual(hydrateGraph(desktop, true), desktop)
  const parallel = autoLayout(nodes([], [], [1,2]), true)
  assert.equal(new Set(parallel.map(s => JSON.stringify(s.position))).size, 3)
})

test('auto layout separates branches and places siblings next to their own input lane', () => {
  const original = nodes([], [], [2], [1], [3, 4], [5], [6], [6], [6], [8], [9], [10, 11])
  const steps = autoLayout(original)
  const points = steps.map(s => s.position)
  assert.equal(points[0].y, points[3].y)
  assert.equal(points[1].y, points[2].y)
  assert.ok(points[0].x < points[3].x)
  assert.deepEqual(steps.map(s => s.dependsOn), original.map(s => s.dependsOn))
  for (const p of points) for (const q of points) {
    if (p !== q) assert.ok(Math.abs(p.x - q.x) >= 236 || Math.abs(p.y - q.y) >= 136)
  }
  const independent = autoLayout(nodes([], [], [], [], [], [], [], [], [], [], [], []))
  assert.equal(new Set(independent.map(s => JSON.stringify(s.position))).size, 12)
})

test('template round trips detect lost coordinates, IDs, selected rosters and routes', () => {
  const flow = hydrateGraph(presetTemplate('compact', 'en'))
  Object.assign(flow.steps[0], { departmentId: 'qa', memberIds: ['q1', 'q2'], position: { x: -53456, y: 71.76 } })
  const saved = JSON.parse(JSON.stringify(normalizeTemplate(flow)))
  assert.deepEqual(saved.steps[0].position, { x: -50000, y: 72 })
  assert.deepEqual(canvasPosition({ x: 123456, y: -0.3 }), { x: 50000, y: 0 })
  assert.equal(canvasPosition({ x: NaN, y: 53 }), undefined)
  assert.ok(sameCanvas(flow, saved))
  for (const field of ['position', 'nodeId', 'departmentId', 'memberIds', 'instruction']) {
    const copy = structuredClone(saved)
    delete copy.steps[0][field]
    assert.ok(!sameCanvas(flow, copy), field)
  }
  saved.steps[2].dependsOn.pop()
  assert.ok(!sameCanvas(flow, saved))
})

test('backwards handoff reorders without changing any existing links or positions', () => {
  const steps = autoLayout(nodes([], [], [1], [2], [3, 4]))
  Object.assign(steps[4], { gate: true, repairTo: [1, 4] })
  const linked = linkSteps(steps, 'n4', 'n1', 'handoff')
  assert.deepEqual(linked.map(s => s.nodeId), ['n2', 'n4', 'n1', 'n3', 'n5'])
  assert.deepEqual(linked.map(s => s.dependsOn), [[], [1], [2], [3], [2, 4]])
  assert.deepEqual(linked[4].repairTo, [2, 3])
  assert.deepEqual(linked[2].position, steps[0].position)
  assert.equal(invalidStep(linked), -1)
  assert.equal(invalidRoute(linked), -1)
  assert.deepEqual(steps[0].dependsOn, [])
  assert.deepEqual(steps[4].repairTo, [1, 4])
  assert.equal(linkSteps(linked, 'n5', 'n2', 'handoff'), 'cycle')
  assert.equal(linkSteps(linked, 'n5', 'n5', 'handoff'), 'self')
  assert.equal(linkSteps(linked, 'unknown', 'n5', 'handoff'), 'missing')
  assert.equal(linkSteps(linked, 'n3', 'n5', 'handoff'), 'duplicate')
})

test('a review can return only to an ancestor still reachable after disconnects', () => {
  const steps = nodes([], [], [1], [1], [3, 4])
  steps[4].gate = true
  assert.equal(linkSteps(steps, 'n3', 'n1', 'repair'), 'gate')
  assert.equal(linkSteps(steps, 'n5', 'n2', 'repair'), 'ancestor')
  const linked = linkSteps(steps, 'n5', 'n1', 'repair')
  assert.deepEqual(linked[4].repairTo, [1])
  assert.equal(linkSteps(linked, 'n5', 'n1', 'repair'), 'duplicate')
  assert.deepEqual(unlinkSteps(linked, 'n5', 'n1', 'repair')[4].repairTo, [])
  const diamond = unlinkSteps(linked, 'n1', 'n3', 'handoff')
  assert.deepEqual(diamond[4].repairTo, [1])
  const cut = unlinkSteps(diamond, 'n1', 'n4', 'handoff')
  assert.deepEqual(cut[4].repairTo, [])
  assert.deepEqual(linked[3].dependsOn, [1])
  assert.equal(invalidRoute(cut), -1)
})

test('department fan-out and fan-in preserve the approved people, permissions and repair destinations', () => {
  const steps = nodes([], [1], [1, 2], [3])
  const people = ['a', 'b', 'c', 'd', 'new'].map(id => employee(id))
  Object.assign(steps[1], { agentId: '', departmentId: 'qa', memberIds: ['c', 'b'], readOnly: false })
  Object.assign(steps[2], { agentId: '', departmentId: 'qa', memberIds: ['d', 'c'], gate: true, repairTo: [2] })
  Object.assign(steps[3], { gate: true, repairTo: [2, 3] })
  const template = { ...presetTemplate('regression', 'en'), steps }
  const { flow, owners } = expandGraph(template, people)
  assert.deepEqual(owners.map(p => p.id), ['a', 'c', 'b', 'd', 'c', 'a'])
  assert.deepEqual(flow.steps.map(s => s.agentId), owners.map(p => p.id))
  assert.deepEqual(flow.steps.map(s => s.readOnly), [true, false, false, true, true, true])
  assert.deepEqual(flow.steps.map(s => s.dependsOn), [[], [1], [1], [1, 2, 3], [1, 2, 3], [4, 5]])
  assert.deepEqual(flow.steps.map(s => s.repairTo), [[], [], [], [2, 3], [2, 3], [2, 3, 4, 5]])
  assert.equal(invalidStep(flow.steps), -1)
  assert.equal(invalidRoute(flow.steps), -1)
  assert.equal(steps.length, 4)
  const spec = workflowSpec(flow)
  assert.equal(spec.steps[1].departmentId, 'qa')
  assert.equal(spec.steps[1].memberIds, undefined)
  assert.ok(sameWorkflow(spec, flow))
  delete spec.steps[1].departmentId
  assert.ok(!sameWorkflow(spec, flow))
})

test('department selection never widens on staff changes or drops an unavailable owner', () => {
  const steps = nodes([], [1])
  const people = [employee('a'), employee('b'), employee('c', 'other')]
  Object.assign(steps[1], { agentId: '', departmentId: 'qa' })
  for (const memberIds of [[], ['b', 'b'], ['a', 'c'], ['missing'], undefined]) {
    steps[1].memberIds = memberIds
    assert.deepEqual(expandGraph({ steps }, people), { error: 'department', index: 1 })
  }
  steps[1].memberIds = ['b']
  assert.deepEqual(expandGraph({ steps }, people).owners.map(p => p.id), ['a', 'b'])
  people[1].agent.archived = true
  assert.deepEqual(expandGraph({ steps }, people), { error: 'owner', index: 1 })
  people[0].workspace.remotePath = 'relative'
  assert.deepEqual(expandGraph({ steps }, people), { error: 'owner', index: 0 })
})

test('the twelve-step cap applies to actual assignments including multiple members in one module', () => {
  const steps = nodes([], [1])
  const people = Array.from({ length: 12 }, (_, i) => employee('user' + i))
  Object.assign(steps[0], { agentId: '', departmentId: 'qa', memberIds: people.map(p => p.id) })
  steps[1].agentId = 'user0'
  assert.deepEqual(expandGraph({ steps }, people), { error: 'limit', index: 1 })
  steps[0].memberIds.pop()
  assert.equal(expandGraph({ steps }, people).owners.length, 12)
})
