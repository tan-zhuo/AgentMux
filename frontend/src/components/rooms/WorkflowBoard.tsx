import { BrandIcon } from '../BrandIcon'
import {
  Background, BaseEdge, ConnectionMode, EdgeLabelRenderer, Handle, MarkerType, MiniMap, Position, ReactFlow,
  ReactFlowProvider, getBezierPath, getSmoothStepPath, useReactFlow, useViewport,
  type Edge, type EdgeProps, type Node, type NodeProps, type XYPosition,
} from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { ArrowRight, Building2, ClipboardList, CodeXml, FlaskConical, LayoutGrid, LockKeyhole, Maximize,
  Handshake, MessageCircleQuestion, Minus, Monitor, MousePointer2, Pencil, Plus, Redo2, RotateCcw,
  Server, Settings2, ShieldCheck, Undo2, UserRound, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Person, RoomDepartment } from '../../lib/rooms'
import { eligible, type HandoffRule } from '../../lib/team'
import { canvasPosition, type WorkflowStep } from '../../lib/workflow'
import { linkId, type LinkKind, type SelectedLink } from '../../lib/workflowGraph'
import { useI18n, useT } from '../../store/useI18n'
import { Avatar } from './RoomParts'
import { canvasText } from './canvasText'
import { edgeText } from './edgeText'

export type Addition = { type: 'person' | 'review' | 'department'; id?: string }
export type TaskRange = { first: number; last: number }
type Mode = LinkKind | 'move'
type ModuleData = {
  step: WorkflowStep; index: number; ordinal: string; people: Person[]; departments: RoomDepartment[]
  start: boolean; highlighted: boolean; ports: Position[]
}
type ModuleNode = Node<ModuleData, 'module'>
type Wire = Edge<SelectedLink & {
  rule?: HandoffRule['mode'] | 'repair'; open?: () => void; remove: () => void; active: boolean
}, 'wire'>
const moduleWidth = 236, moduleHeight = 136
const { Left, Right, Top, Bottom } = Position
const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200

function iconFor(step: WorkflowStep) {
  const label = step.role + ' ' + step.name
  if (step.gate) return [ShieldCheck, 'purple'] as const
  if (step.departmentId) return [Building2, 'teal'] as const
  if (/后端|後端|api|backend|バックエンド/i.test(label)) return [Server, 'blue'] as const
  if (/前端|client|frontend|フロント/i.test(label)) return [CodeXml, 'teal'] as const
  if (/用例|cases|ケース/i.test(label)) return [ClipboardList, 'gold'] as const
  if (/测试|測試|test|テスト/i.test(label)) return [FlaskConical, 'rose'] as const
  return [UserRound, 'blue'] as const
}

function ModuleCard({ data, selected }: NodeProps<ModuleNode>) {
  const { step, index, ordinal, people, departments, highlighted, start, ports } = data
  const t = useT(), ct = canvasText(useI18n(s => s.lang))
  const [Icon, tone] = iconFor(step)
  const { zoom } = useViewport()
  const compact = zoom < .79
  const dept = departments.find(d => d.id === step.departmentId)
  const ids = step.departmentId ? step.memberIds || [] : [step.agentId]
  const members = people.filter(p => ids.includes(p.id) && eligible(p) &&
    (!step.departmentId || p.profile?.departmentId === step.departmentId))
  const first = members[0]
  const stale = members.length !== ids.length && !!(step.departmentId || step.agentId)
  const detail = dept ? ct('count', members.length) : first && [first.cli, first.host.name].join(' · ')
  return <><div className="wc-node" data-number={index + 1} data-tone={tone} data-selected={selected || highlighted}
    data-compact={compact} data-start={start} data-kind={step.departmentId ? 'department' : 'person'}>
    <div className="wc-node-head">
      <i><Icon size={compact ? 24 : 18}/></i><strong title={step.name}>{step.name || ct('edit')}</strong>{compact && !step.readOnly ? <Pencil size={21} className="wc-editable" aria-label={t('team.write')}/> : <small>{ordinal}</small>}
    </div>
    <div className="wc-node-who" data-invalid={stale || !members.length}>
      {dept ? <Building2 size={15}/> : first ? <Avatar person={first} size={compact ? 36 : 22}/> : <UserRound size={16}/>}
      <span>{stale ? ct('absent') : dept?.name || first?.name || ct('unassigned')}</span>
      {dept && compact ? <small>{ct('count', members.length)}</small> : dept ? <div className="wc-stack">{members.slice(0, 3).map(p => <Avatar key={p.id} person={p} size={20}/>)}</div>
        : first?.department && <small>{first.department}</small>}
    </div>
    <div className="wc-node-foot">
      {dept ? <Building2 size={13}/> : <BrandIcon brand={first?.cli} size={13} fallback={Monitor}/>}
      <span>{detail || (dept ? ct('noTeam') : step.role || ct('owner'))}</span>
      <b data-write={!step.readOnly}>{step.readOnly ? <LockKeyhole size={12}/> : <Pencil size={12}/>}
        {t(step.readOnly ? 'team.readOnly' : 'team.write')}</b>
    </div>
  </div>
    {[Left, Right, Top, Bottom].map(pos => <Handle key={pos} type="source" id={pos} position={pos}
      className="wc-port" title={ct('port')} data-used={ports.includes(pos)}/>)}
  </>
}

// Route long skips around intervening cards. A return takes the outside
// track, leaving the corresponding handoff visible in the opposite direction.
function portsFor(from: XYPosition, to: XYPosition, kind: LinkKind, all: XYPosition[]): [Position, Position] {
  const dx = to.x - from.x, dy = to.y - from.y
  const vertical = Math.abs(dx) < moduleWidth
  if (Math.abs(dy) < moduleHeight && !vertical) {
    if (kind === 'repair') return [Bottom, Bottom]
    const blocked = all.some(p => p.x > Math.min(from.x, to.x) && p.x < Math.max(from.x, to.x) &&
      Math.abs(p.y - (from.y + to.y) / 2) < moduleHeight)
    if (blocked) return [Top, Top]
    return dx > 0 ? [Right, Left] : [Left, Right]
  }
  if (kind === 'repair') {
    if (vertical) return [Right, Right]
    return dx > 0 ? [Right, Left] : [Left, Right]
  }
  if (vertical && all.some(p => p.y > Math.min(from.y, to.y) && p.y < Math.max(from.y, to.y) &&
    Math.abs(p.x - from.x) < moduleWidth)) return [Left, Left]
  return dy < 0 ? [Top, Bottom] : [Bottom, Top]
}

function WirePath(props: EdgeProps<Wire>) {
  const et = edgeText(useI18n(s => s.lang))
  const { zoom } = useViewport()
  const { data, sourcePosition, targetPosition } = props
  const repair = data?.kind === 'repair'
  const rule = data?.rule
  const Icon = rule ? { direct: ArrowRight, clarify: MessageCircleQuestion, confirm: Handshake, review: ShieldCheck, repair: RotateCcw }[rule] : Settings2
  const outside = sourcePosition === targetPosition
  // Separate the return terminals from handoffs on the same side, so the
  // dashed segment and arrow never disappear into a forward wire.
  const dx = repair && sourcePosition === Bottom ? 52 * Math.sign(props.targetX - props.sourceX) : 0
  const dy = repair && (sourcePosition === Right || sourcePosition === Left) ? 33 * Math.sign(props.targetY - props.sourceY) : 0
  const gap = 6
  const end = { ...props, sourceX: props.sourceX + dx, sourceY: props.sourceY + dy,
    targetX: props.targetX - dx + (targetPosition === Left ? -gap : targetPosition === Right ? gap : 0),
    targetY: props.targetY - dy + (targetPosition === Top ? -gap : targetPosition === Bottom ? gap : 0),
  }
  const [path, x, y] = outside
    ? getSmoothStepPath({ ...end, borderRadius: 20, offset: repair ? 42 : 36 })
    : getBezierPath(end)
  return <>
    <BaseEdge path={path} markerEnd={props.markerEnd} interactionWidth={22}
      className={'wc-wire ' + (repair ? 'wc-wire-return' : '') + (data?.active ? ' wc-wire-active' : '')}/>
    {repair && <g className="wc-return-dots" pointerEvents="none">
      <circle cx={end.sourceX} cy={end.sourceY} r="4"/>
      <circle cx={props.targetX - dx} cy={props.targetY - dy} r="4"/>
    </g>}
    {data && (data.open || rule) && <EdgeLabelRenderer>
      <button className="wc-rule-badge nodrag nopan" data-kind={data.kind} data-from={data.from} data-to={data.to}
        data-mode={rule || 'inherit'} data-compact={zoom < .78} aria-pressed={data.active} disabled={!data.open}
        style={{ transform: 'translate(-50%, -50%) translate(' + x + 'px,' + y + 'px)' }}
        title={et('settings') + ' · ' + et(rule ?? 'inherit')}
        aria-label={'#' + data.from + ' → #' + data.to + ' · ' + et(rule ?? 'inherit') + ' · ' + et('settings')}
        onClick={data.open}><Icon size={14}/>{rule && <span>{et(`${rule}Badge`)}</span>}</button>
    </EdgeLabelRenderer>}
  </>
}
const nodeTypes = { module: ModuleCard }
const edgeTypes = { wire: WirePath }

type BoardProps = {
  steps: WorkflowStep[]; people: Person[]; departments: RoomDepartment[]
  ranges?: TaskRange[]
  selected: string; select: (id: string) => void; fitKey: number
  add: (module: Addition, position?: XYPosition) => void
  remove: (id: string) => void
  move: (id: string, position: XYPosition) => void
  link: (from: string, to: string, kind: LinkKind) => void
  unlink: (from: string, to: string, kind: LinkKind) => void
  undo?: () => void; redo?: () => void; arrange: () => void
  showPalette: () => void
}

function ZoomTools({ fit, arrange }: { fit: () => void; arrange: () => void }) {
  const { zoom } = useViewport()
  const { zoomIn, zoomOut, zoomTo } = useReactFlow()
  const ct = canvasText(useI18n(s => s.lang))
  return <div className="wc-tools wc-zoom">
    <button title={ct('zoomOut')} aria-label={ct('zoomOut')} onClick={() => void zoomOut({ duration: motion() })}><Minus/></button>
    <button className="wc-ratio" onClick={() => void zoomTo(1, { duration: motion() })}>{Math.round(zoom * 100)}%</button>
    <button title={ct('zoomIn')} aria-label={ct('zoomIn')} onClick={() => void zoomIn({ duration: motion() })}><Plus/></button>
    <i/><button className="wc-fit" aria-label={ct('fit')} title={ct('fit')} onClick={fit}><Maximize/></button>
    <button className="wc-layout" aria-label={ct('layout')} title={ct('layout')} onClick={arrange}><LayoutGrid/><span>{ct('layout')}</span></button>
  </div>
}

function Board({ steps, people, departments, selected, ranges, select, add, move, remove, link, unlink, undo, redo, arrange, showPalette, fitKey }: BoardProps) {
  const ct = canvasText(useI18n(s => s.lang))
  const flow = useReactFlow<ModuleNode, Wire>()
  const container = useRef<HTMLDivElement>(null)
  const [mode, changeMode] = useState<Mode>('move')
  const [source, start] = useState('')
  const [drag, update] = useState<{id: string; position: XYPosition}>()
  const coords = steps.map(s => drag?.id === s.nodeId && drag ? drag.position : s.position!)
  const labels = steps.map((_, i) => {
    const range = ranges?.[i]
    return '#' + (range ? range.first === range.last ? range.first : range.first + '–' + range.last : i + 1)
  })
  const nodes: ModuleNode[] = steps.map((step, i) => ({
    id: step.nodeId!, type: 'module', width: moduleWidth, height: moduleHeight,
    position: coords[i], selected: selected === step.nodeId,
    ariaLabel: labels[i] + ' ' + step.name,
    data: { step, index: i, ordinal: labels[i], people, departments, highlighted: !ranges && source === step.nodeId, start: !step.dependsOn.length, ports: [] },
  }))
  const edges: Wire[] = []
  function wire(from: number, to: number, kind: LinkKind) {
    const a = nodes[from], b = nodes[to]
    const [out, into] = portsFor(coords[from], coords[to], kind, coords)
    if (kind !== 'repair') {
      a.data.ports.push(out)
      b.data.ports.push(into)
    }
    const route = { kind, from: from + 1, to: to + 1 }
    const id = linkId(steps, route)
    const rule = kind === 'handoff' ? steps[to].handoffs?.find(h => h.from === from + 1)?.mode :
      steps[from].returnRules?.some(r => r.to === to + 1) ? 'repair' : undefined
    const color = kind === 'repair' ? '#d68a33' : '#6084ef'
    edges.push({ id, type: 'wire', source: a.id, target: b.id, sourceHandle: out, targetHandle: into,
      ariaLabel: ct(kind) + ' ' + labels[from] + ' → ' + labels[to],
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 10, height: 10 },
      data: { ...route, active: !ranges && id === selected, rule,
        open: !ranges && mode === 'move' ? () => select(id) : undefined, remove: () => unlink(a.id, b.id, kind) },
    })
  }
  steps.forEach((step, i) => {
    step.dependsOn.forEach(n => wire(n - 1, i, 'handoff'))
    step.repairTo?.forEach(n => wire(i, n - 1, 'repair'))
  })
  function chooseMode(next: Mode) {
    start(''); changeMode(next); select('')
  }
  function click(id: string) {
    if (ranges || mode === 'move') { select(id); return }
    if (!source) { start(id); return }
    link(source, id, mode)
    start('')
  }
  function fit() { void flow.fitView({ padding: .22, maxZoom: 1.18, duration: motion() }) }
  // Recenter only on explicit arrangement/template switches and size changes.
  // Panning and zooming should survive edits inside the inspector.
  useEffect(() => {
    const element = container.current
    if (!element) return
    let frame = 0
    const resize = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!element.clientWidth || !element.clientHeight) return
        void flow.fitView({ padding: .22, maxZoom: 1.16 })
      })
    })
    resize.observe(element)
    return () => { resize.disconnect(); cancelAnimationFrame(frame) }
  }, [flow, fitKey])
  const reviewing = !!ranges
  useEffect(() => {
    if (selected || reviewing) { changeMode('move'); start('') }
  }, [selected, reviewing])
  const active = edges.find(edge => edge.id === selected)
  return <div className="wc-board" ref={container} data-mode={mode}
    onKeyDownCapture={e => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const el = e.target as HTMLElement
      if (!el.matches('.react-flow__node, .react-flow__edge') || !el.dataset.id) return
      e.preventDefault()
      e.stopPropagation()
      if (el.matches('.react-flow__node')) click(el.dataset.id)
      else if (!ranges) select(el.dataset.id)
    }}
    onKeyDown={e => {
      if (ranges) return
      if (e.key === 'Escape' && (mode !== 'move' || active)) { e.stopPropagation(); e.preventDefault(); chooseMode('move') }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (active) active.data?.remove()
        else if (selected) remove(selected)
      }
    }}
    onDragOver={e => { if (e.dataTransfer.types.includes('application/agentmux-module')) {
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy'
    } }}
    onDrop={e => {
      if (ranges) return
      const text = e.dataTransfer.getData('application/agentmux-module')
      if (!text) return
      e.preventDefault()
      const module = parseAddition(text, people, departments)
      if (!module) return
      const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY })
      add(module, { x: p.x - moduleWidth / 2, y: p.y - moduleHeight / 2 })
    }}>
    <ReactFlow<ModuleNode, Wire> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      connectionMode={ConnectionMode.Loose} fitView fitViewOptions={{ padding: .22, maxZoom: 1.16 }}
      minZoom={.12} maxZoom={2.25} snapToGrid snapGrid={[8, 8]} nodeDragThreshold={4}
      deleteKeyCode={null} multiSelectionKeyCode={null} selectionKeyCode={null}
      edgesReconnectable={false} nodesDraggable={!ranges && mode === 'move'} nodesConnectable={!ranges} elevateNodesOnSelect
      onNodeClick={(_, node) => click(node.id)} onPaneClick={() => chooseMode('move')}
      onNodeDrag={(_, node) => update({ id: node.id, position: node.position })}
      onNodeDragStop={(_, node) => { update(undefined); move(node.id, canvasPosition(node.position)!) }}
      onNodesChange={changes => {
        for (const c of changes) if (c.type === 'position' && c.position && c.dragging === undefined) move(c.id, canvasPosition(c.position)!)
      }}
      onEdgeClick={(_, edge) => edge.data?.open?.()}
      onConnect={({source, target}) => { link(source, target, mode === 'repair' ? 'repair' : 'handoff'); start('') }}
      connectionRadius={32} connectionLineStyle={{ strokeWidth: 2, stroke: mode === 'repair' ? '#d68a33' : '#6084ef' }}
      onNodeDoubleClick={(_, node) => select(node.id)} zoomOnDoubleClick={false}
      attributionPosition="bottom-right">
      <Background gap={21} size={1.15} color="var(--wc-dot)"/>
      <MiniMap position="bottom-right" className="wc-map" pannable zoomable nodeBorderRadius={9}
        nodeColor={node => node.selected ? 'var(--am-accent)' : 'var(--wc-map-node)'}
        maskColor="var(--wc-mask)" />
    </ReactFlow>
    <div className="wc-tools wc-modes">
      <button className="wc-add" aria-label={ct('add')} onClick={showPalette}><Plus/></button>
      {(['move', 'handoff', 'repair'] as const).map(key =>
        <button key={key} className={'wc-mode-' + key} aria-pressed={mode === key} title={ct(key)} onClick={() => chooseMode(key)}>
          {key === 'move' ? <MousePointer2/> : key === 'handoff' ? <ArrowRight/> : <RotateCcw/>}
          <span>{ct(key)}</span>
        </button>)}
      <i/>
      <button disabled={!undo} aria-label={ct('undo')} title={ct('undo')} className="wc-undo" onClick={undo}><Undo2/></button>
      <button disabled={!redo} aria-label={ct('redo')} title={ct('redo')} className="wc-redo" onClick={redo}><Redo2/></button>
    </div>
    {mode !== 'move' && <div className="wc-guide">{ct(source ? 'end' : mode === 'repair' ? 'returnStart' : 'start')}
      <button onClick={() => chooseMode('move')} aria-label={ct('cancel')}><X size={15}/></button></div>}
    {!steps.length && <button className="wc-empty" onClick={() => add({type:'person'})}><Plus size={20}/>{ct('empty')}</button>}
    <ZoomTools fit={fit} arrange={arrange}/>
  </div>
}

// A drop can come from another window. Only accept items in this palette.
function parseAddition(raw: string, people: Person[], departments: RoomDepartment[]): Addition | undefined {
  try {
    const m = JSON.parse(raw)
    if (m.type === 'review') return { type: 'review' }
    if (m.type === 'person' && (!m.id || people.some(p => p.id === m.id && eligible(p)))) return { type: 'person', id: m.id }
    if (m.type === 'department' && departments.some(d => d.id === m.id)) return { type: 'department', id: m.id }
  } catch { /* Unknown data from an external drag. */ }
}

export function WorkflowBoard(props: BoardProps) {
  return <ReactFlowProvider><Board {...props}/></ReactFlowProvider>
}
