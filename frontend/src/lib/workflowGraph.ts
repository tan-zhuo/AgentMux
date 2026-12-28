import { newRoomId, type Person } from './rooms.ts'
import { eligible } from './team.ts'
import {
  canvasPosition, mapRules, normalizeTemplate, repairOptions, sameWorkflow,
  type WorkflowStep, type WorkflowTemplate,
} from './workflow.ts'

export type LinkKind = 'handoff' | 'repair'
export type SelectedLink = { from: number; to: number; kind: LinkKind }
export function linkId(steps: WorkflowStep[], { kind, from, to }: SelectedLink) {
  return [kind, steps[from - 1]?.nodeId, steps[to - 1]?.nodeId].join('/')
}

// Panel IDs use stable IDs. A reordered graph still opens the original link.
export function selectedLink(steps: WorkflowStep[], id: string): SelectedLink | undefined {
  const [kind, source, target] = id.split('/')
  if (kind !== 'handoff' && kind !== 'repair') return
  const from = steps.findIndex(s => s.nodeId === source) + 1
  const to = steps.findIndex(s => s.nodeId === target) + 1
  if (!from || !to) return
  const present = kind === 'handoff' ? steps[to - 1].dependsOn.includes(from) : steps[from - 1].repairTo?.includes(to)
  if (present) return { from, to, kind }
}

export type LinkIssue = 'self' | 'cycle' | 'duplicate' | 'gate' | 'ancestor' | 'missing'

const pitchX = 336
const pitchY = 264

// Use dependency depth for columns. Parallel branches are ordered by their
// parents' lanes. Fold long pipelines so a six-step review stays readable.
function landscapeLayout(steps: WorkflowStep[]): WorkflowStep[] {
  const depth: number[] = []
  const layers: number[][] = []
  for (const [i, step] of steps.entries()) {
    const rank = Math.max(0, ...step.dependsOn.map(n => depth[n - 1] + 1))
    depth.push(rank)
    layers[rank] ??= []
    layers[rank].push(i)
  }
  if (layers.length === 1) {
    // Independent modules can occupy a compact grid without implying a chain.
    const width = Math.ceil(Math.sqrt(steps.length))
    return steps.map((s, i) => ({ ...s, position: { x: (i % width) * pitchX, y: Math.floor(i / width) * pitchY } }))
  }
  const columns = layers.length === 4 ? 2 : layers.length > 9 ? 4 : 3
  const positions: { x: number; y: number }[] = []
  for (let start = 0, top = 0; start < layers.length; start += columns) {
    const band = layers.slice(start, start + columns)
    const rows = Math.max(...band.map(layer => layer.length))
    const reversed = (start / columns) % 2 === 1
    for (const [col, layer] of band.entries()) {
      const center = (i: number) => {
        const sources = steps[i].dependsOn
        return sources.reduce((y, n) => y + positions[n - 1].y, 0) / (sources.length || 1)
      }
      layer.sort((a, b) => center(a) - center(b))
      const x = pitchX * (reversed ? columns - 1 - col : col)
      layer.forEach((i, lane) => {
        positions[i] = { x, y: pitchY * (top + lane + (rows - layer.length) / 2) }
      })
    }
    top += rows
  }
  return steps.map((s, i) => ({ ...s, position: positions[i] }))
}

// Follow the same route in portrait, with the first stage at the top.
export function autoLayout(steps: WorkflowStep[], portrait = false): WorkflowStep[] {
  const plan = landscapeLayout(steps)
  if (!portrait || Math.max(...plan.map(s => s.position!.x)) / pitchX <=
      Math.max(...plan.map(s => s.position!.y)) / pitchY) return plan
  return plan.map(s => ({ ...s, position: {
    x: Math.round(s.position!.y / pitchY * 316), y: Math.round(s.position!.x / pitchX * 238),
  } }))
}

// Upgrade legacy templates in memory. The user's explicit save is the only
// operation that persists these generated IDs or positions on the server.
export function hydrateGraph(flow: WorkflowTemplate, portrait = false): WorkflowTemplate {
  const occupied = new Set<string>()
  const layout = autoLayout(flow.steps, portrait)
  // Adapt only a fully automatic layout. One hand-placed card locks the
  // whole arrangement across devices, including the lanes between cards.
  const alternate = autoLayout(flow.steps, !portrait)
  const adapt = flow.steps.every((s, i) =>
    s.position?.x === alternate[i].position!.x && s.position?.y === alternate[i].position!.y)
  const placed = flow.steps.flatMap(step => canvasPosition(step.position) ?? [])

  const steps = flow.steps.map((step, index) => {
    const nodeId = step.nodeId && !occupied.has(step.nodeId) ? step.nodeId : newRoomId()
    occupied.add(nodeId)
    let position = adapt ? layout[index].position : canvasPosition(step.position)
    if (!position) {
      // A partially upgraded template can already have a manually positioned
      // card on this slot. Shift only generated positions to avoid covering it.
      const { x, y } = layout[index].position!
      let row = y
      while (placed.some(p => Math.abs(x - p.x) < 236 && Math.abs(row - p.y) < 136)) row += pitchY
      position = { x, y: row }
      placed.push(position)
    }
    return { ...step, nodeId, position }
  })
  return { ...flow, steps }
}

// Graph ordinals refer to modules, never employee IDs. Reordering cannot rely
// on an owner being unique since one employee can hold several assignments.
export function linkSteps(
  steps: WorkflowStep[], fromId: string, toId: string, kind: LinkKind,
): WorkflowStep[] | LinkIssue {
  const from = steps.findIndex(step => step.nodeId === fromId)
  const to = steps.findIndex(step => step.nodeId === toId)
  if (!fromId || !toId || from < 0 || to < 0) return 'missing'
  if (from === to) return 'self'
  const next = steps.slice()
  if (kind === 'repair') {
    const source = steps[from]
    if (!source.gate) return 'gate'
    if (source.repairTo?.includes(to + 1)) return 'duplicate'
    if (!repairOptions(steps, from).includes(to + 1)) return 'ancestor'
    next[from] = { ...source, repairTo: [...(source.repairTo ?? []), to + 1].sort((a, b) => a - b) }
    return next
  }
  const dest = steps[to]
  if (dest.dependsOn.includes(from + 1)) return 'duplicate'
  next[to] = { ...dest, dependsOn: [...dest.dependsOn, from + 1].sort((a, b) => a - b) }
  if (from < to) return next

  // Choose the first ready module in current order. A failed sort rejects the
  // edge before touching either the handoffs or previously approved returns.
  const order = new Map<number, number>()
  while (order.size < next.length) {
    const ready = next.findIndex((step, i) => !order.has(i + 1) && step.dependsOn.every(n => order.has(n)))
    if (ready < 0) return 'cycle'
    order.set(ready + 1, order.size + 1)
  }
  const remap = (refs: number[]) => refs.map(n => order.get(n)!).sort((a, b) => a - b)
  return [...order.keys()].map(n => {
    const step = next[n - 1]
    return { ...step, ...mapRules(step, remap), dependsOn: remap(step.dependsOn), repairTo: remap(step.repairTo ?? []) }
  })
}

export function unlinkSteps(steps: WorkflowStep[], fromId: string, toId: string, kind: LinkKind): WorkflowStep[] {
  const from = steps.findIndex(step => step.nodeId === fromId)
  const to = steps.findIndex(step => step.nodeId === toId)
  if (!fromId || !toId || from < 0 || to < 0 || from === to) return steps
  const next = steps.slice()
  if (kind === 'repair') {
    next[from] = { ...steps[from], repairTo: steps[from].repairTo?.filter(n => n !== to + 1),
      returnRules: steps[from].returnRules?.filter(r => r.to !== to + 1) }
    return next
  }
  next[to] = { ...steps[to], dependsOn: steps[to].dependsOn.filter(n => n !== from + 1),
    handoffs: steps[to].handoffs?.filter(h => h.from !== from + 1) }
  // A return can remain valid through a different branch of a diamond.
  return next.map((step, i) => {
    if (!step.repairTo?.length) return step
    const allowed = repairOptions(next, i)
    return { ...step, repairTo: step.repairTo.filter(n => allowed.includes(n)),
      returnRules: step.returnRules?.filter(r => allowed.includes(r.to)) }
  })
}

export type ExpandedGraph = { flow: WorkflowTemplate; owners: Person[] } |
  { error: 'owner' | 'department' | 'limit'; index: number }

// Resolve only the explicit roster from the current room. A department
// gaining a member must never confer a new execution permission silently.
export function expandGraph(flow: WorkflowTemplate, people: Person[]): ExpandedGraph {
  const available = new Map(people.map(p => [p.id, p]))
  const owners: Person[] = []
  const steps: WorkflowStep[] = []
  const assigned: number[][] = []
  for (const [index, node] of flow.steps.entries()) {
    const { departmentId, name, role, gate, readOnly, instruction } = node
    const ids = departmentId ? node.memberIds ?? [] : [node.agentId]
    if ((departmentId && (node.agentId || !ids.length || new Set(ids).size !== ids.length)) ||
      (!departmentId && node.memberIds?.length)) return { error: 'department', index }
    if (steps.length + ids.length > 12) return { error: 'limit', index }
    // Each output task consumes all inputs of its department module. The
    // scheduler may parallelize siblings, subject to its worktree locks.
    const remap = (refs: number[]) => refs.flatMap(n => assigned[n - 1] ?? [0])
    const ordinals: number[] = []
    for (const id of ids) {
      const person = available.get(id)
      if (departmentId && person?.profile?.departmentId !== departmentId) return { error: 'department', index }
      if (!person || person.agent.archived || !eligible(person)) return { error: 'owner', index }
      owners.push(person)
      steps.push({
        name, role, gate, readOnly, instruction, agentId: id, ...(departmentId && { departmentId }),
        ...mapRules(node, remap), dependsOn: remap(node.dependsOn), repairTo: remap(node.repairTo ?? []),
      })
      ordinals.push(steps.length)
    }
    assigned.push(ordinals)
  }
  return { flow: { ...flow, steps }, owners }
}

// Execution snapshots omit graph metadata. Template saves additionally need
// to detect an older service dropping layout, ownership or routing details.
export function sameCanvas(left: WorkflowTemplate, right?: WorkflowTemplate) {
  if (!right || left.id !== right.id || !sameWorkflow(left, right)) return false
  return normalizeTemplate(left).steps.every((step, i) => {
    const other = right.steps[i]
    return step.nodeId === other.nodeId && step.position?.x === other.position?.x && step.position?.y === other.position?.y &&
      step.agentId === other.agentId && step.instruction === other.instruction && step.role === other.role &&
      step.readOnly === other.readOnly && JSON.stringify(step.dependsOn) === JSON.stringify(other.dependsOn) &&
      JSON.stringify(step.memberIds ?? []) === JSON.stringify(other.memberIds ?? [])
  })
}
