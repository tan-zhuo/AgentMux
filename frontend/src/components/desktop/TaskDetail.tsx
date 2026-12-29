import { ArrowLeft, ArrowUp, ArrowUpRight, LoaderCircle, MessageCircleMore } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { agents, errText } from '../../lib/api'
import { statusLabel } from '../../lib/agentStatus'
import { cliName, type Task } from '../../lib/overview'
import type { Agent } from '../../lib/types'
import { useAppStore } from '../../store/useAppStore'
import { useFmt, useT } from '../../store/useI18n'
import { CliMark } from './CliMark'
import { TaskContext, TaskControls } from './TaskControls'
import { Splitter } from '../Splitter'
import type { usePanelWidth } from '../../lib/usePanelWidth'
import { openTask } from './navigation'

// A draft follows the target between the inspector and the terminal, never
// the list position. Do not persist potentially sensitive text to disk.
type Draft = { text: string; sending: boolean }
const useDrafts = create<Record<string, Draft | undefined>>(() => ({}))

function targetKey(agent: Agent, hostId: string) {
  return JSON.stringify([agent.id, agent.workspaceId, hostId, agent.tmuxSession, agent.tmuxPaneId])
}

function Composer({ agent, hostId, hostName, terminal, waiting }: {
  agent: Agent; hostId: string; hostName: string; terminal?: boolean; waiting?: boolean
}) {
  const t = useT()
  const key = targetKey(agent, hostId)
  const draft = useDrafts(s => s[key])
  const input = useRef<HTMLTextAreaElement>(null)
  const text = draft?.text ?? ''
  const busy = !!draft?.sending
  const label = t('desk.reply', { name: terminal ? agent.name : cliName(agent.command) || agent.name })
  // Let multiline replies grow up to the CSS cap. Older webviews do not
  // support field-sizing:content, so remeasure on edits and width changes.
  useLayoutEffect(() => {
    const el = input.current
    if (!el || CSS.supports('field-sizing', 'content')) return
    function fit(field: HTMLTextAreaElement) {
      field.style.height = 'auto'
      if (field.value) field.style.height = field.scrollHeight + 'px'
    }
    fit(el)
    let width = el.clientWidth
    const resize = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      fit(el)
    })
    resize.observe(el)
    return () => resize.disconnect()
  }, [text])

  function edit(value: string) {
    useDrafts.setState({ [key]: { text: value, sending: false } })
  }

  async function send() {
    const store = useAppStore.getState()
    const current = useDrafts.getState()[key]
    if (!current || current.sending || !current.text.trim()) return
    const target = store.snapshot.agents.find(a => a.id === agent.id)
    const host = store.snapshot.workspaces.find(w => w.id === target?.workspaceId)?.serverId
    const active = store.tabs.find(tab => tab.id === store.activeTabId)
    if (!host || !target || targetKey(target, host) !== key || target.status !== 'running'
      || !store.connections[host]?.connected || (terminal && active?.agentId !== agent.id)) {
      store.toast('warn', t('desk.targetChanged'))
      return
    }
    useDrafts.setState({ [key]: { ...current, sending: true } })
    try {
      const receipt = await agents.send(agent.id, current.text, true)
      if (!receipt.ok) throw new Error(receipt.error)
      useDrafts.setState({ [key]: undefined })
      store.toast('ok', t('agentDetail.delivered', { target: agent.name + ' · ' + hostName }))
    } catch (error) {
      useDrafts.setState({ [key]: current })
      store.toast('error', t('agentDetail.sendFailed', { error: errText(error) }))
    }
  }

  return (
    <div className={terminal ? 'd-term-reply' : 'd-reply'}>
      {waiting && !text && <div className="d-suggestions">
        {(['desk.proceed', 'desk.pause'] as const).map(k => (
          <button key={k} className="d-btn" title={t('desk.draft')} onClick={() => {
            edit(t(k))
            input.current?.focus()
          }}>{t(k)}</button>
        ))}
      </div>}
      <div className="d-composer">
        <textarea ref={input} rows={terminal ? 1 : 2} aria-label={label} placeholder={label}
          value={text} readOnly={busy} onChange={e => edit(e.target.value)}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.ctrlKey || e.metaKey) || e.shiftKey) return
            e.preventDefault()
            void send()
          }} />
        <div>
          {terminal && <span className="d-send-target"><i className="d-dot" />{hostName} · {agent.name}</span>}
          <small>{t('desk.sendHint')}</small>
          <button className="d-btn d-primary" title={t('desk.send')} aria-label={t('desk.send')}
            disabled={busy || !text.trim()} onClick={() => void send()}>
            {busy ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
          </button>
        </div>
      </div>
    </div>
  )
}

export function TerminalComposer() {
  const tab = useAppStore(s => s.tabs.find(item => item.id === s.activeTabId))
  const many = useAppStore(s => !s.paneZoom && s.paneIds.length >= 4)
  const agent = useAppStore(s => s.snapshot.agents.find(a => a.id === tab?.agentId))
  const host = useAppStore(s => s.snapshot.servers.find(h => h.id === tab?.serverId))
  const connected = useAppStore(s => tab && s.connections[tab.serverId]?.connected)
  if (many || tab?.kind !== 'agent' || tab.status !== 'open' || agent?.status !== 'running'
    || !host || !connected || agent.tmuxSession !== tab.tmuxSession) return null
  return <Composer key={agent.id} agent={agent} hostId={host.id} hostName={host.name} terminal />
}

function Output({ task }: { task: Task }) {
  const t = useT()
  const fmt = useFmt()
  const { agent, state, disconnected } = task
  const [tail, setTail] = useState('')
  const [error, setError] = useState('')
  const live = !disconnected && agent.status === 'running'
  const output = useRef<HTMLPreElement>(null)
  const follow = useRef(true)

  // Capture only the inspected pane. Keep the PTY detached, do not mark
  // prompts read, and let an in-flight capture finish before polling again.
  useEffect(() => {
    if (!live) return
    let stopped = false
    let timer = 0
    async function read() {
      if (!document.hidden) {
        try {
          const logs = await agents.logs(agent.id, 18)
          if (stopped) return
          setTail(logs.trimEnd().split('\n').slice(-12).join('\n').slice(-4000))
          setError('')
        } catch (e) {
          if (stopped) return
          setError(errText(e))
        }
      }
      if (!stopped) timer = window.setTimeout(read, 5000)
    }
    timer = window.setTimeout(read, 120)
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [agent.id, live, state])

  useEffect(() => {
    if (output.current && follow.current) output.current.scrollTop = output.current.scrollHeight
  }, [tail])

  const waiting = state === 'waiting'
  const text = (live ? tail : '') || agent.progressText
  return (
    <section className="d-output">
      <div className="d-between">
        <strong>{t('desk.output')}</strong>
        {agent.lastSeen && <small>{t('agentDetail.seen', { time: fmt.time(agent.lastSeen) })}</small>}
      </div>
      <div className={waiting ? 'd-prompt' : undefined}>
        {waiting && <strong><MessageCircleMore size={16} />{t('desk.prompt')}</strong>}
        <pre ref={output} onScroll={({ currentTarget: el }) => {
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 4
        }}>{text || t(waiting ? 'agent.activity.input' : 'agentDetail.noOutput')}</pre>
      </div>
      {live && error && <p className="text-danger">{error}</p>}
    </section>
  )
}

export function TaskDetail({ task, back, onInspect, onTeam, phone, panel }: {
  panel?: ReturnType<typeof usePanelWidth>
  task: Task
  back: () => void
  onInspect?: () => void
  onTeam?: () => void
  phone?: boolean
}) {
  const t = useT()
  const { agent, host, cli, state } = task
  return (
    <section className="d-detail" onFocus={onInspect} aria-label={t('desk.detail')}
      style={panel ? { flexBasis: panel.value } : undefined}>
      {panel && <Splitter {...panel} overlay invert label={t('desk.detail')} />}
      <div className="d-detail-top d-between">
        <button className="d-icon d-back" onClick={back} aria-label={t('team.back')}><ArrowLeft /></button>
        <strong>{t('control.agent')}</strong>
        <button className="d-text" onClick={() => openTask(task)}>{t('overview.open')} <ArrowUpRight size={16} /></button>
      </div>
      <div className="d-detail-body" key={'detail-' + agent.id}>
        <div className="d-detail-type">
          <CliMark cli={cli} /><span className="truncate">{cli || t('overview.other')}</span>
          <span className="d-badge" data-state={state}><i className="d-dot" />{statusLabel(task, t)}</span>
        </div>
        <h2>{agent.name}</h2>
        <TaskContext task={task} phone={phone} />
        <TaskControls task={task} onTeam={onTeam} />
        <Output key={targetKey(agent, host.id)} task={task} />
      </div>
      {!task.disconnected && agent.status === 'running' &&
        <Composer key={'reply-' + agent.id} agent={agent} hostId={host.id} hostName={host.name} waiting={state === 'waiting'} />}
    </section>
  )
}
