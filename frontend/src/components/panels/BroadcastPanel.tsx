import { ToolEmpty, ToolSearch } from './PanelParts'
import clsx from 'clsx'
import { Bot, CheckCircle2, Layers, Radio, XCircle } from 'lucide-react'
import { useState } from 'react'
import { agents as agentApi, errText } from '../../lib/api'
import type { BroadcastTarget, Receipt } from '../../lib/types'
import { targetKey, useAppStore } from '../../store/useAppStore'
import { useT } from '../../store/useI18n'
import { Button, StatusDot, textareaClass } from '../ui'

/** Sends one instruction to many recipients and shows a receipt for each, so a
 *  fan-out is verifiable instead of hopeful. */
export function BroadcastPanel() {
  const snapshot = useAppStore((s) => s.snapshot)
  const targets = useAppStore((s) => s.broadcastTargets)
  const setTargets = useAppStore((s) => s.setBroadcastTargets)
  const toggleTarget = useAppStore((s) => s.toggleBroadcastTarget)
  const toast = useAppStore((s) => s.toast)
  const t = useT()

  const [query, setQuery] = useState('')
  const [message, setMessage] = useState('')
  const [execute, setExecute] = useState(true)
  const [sending, setSending] = useState(false)
  const [receipts, setReceipts] = useState<Receipt[]>([])

  const agentById = new Map(snapshot.agents.map((a) => [a.id, a]))
  const serverById = new Map(snapshot.servers.map((s) => [s.id, s]))
  const okCount = receipts.filter((r) => r.ok).length

  /**
   * How a target reads in the list, whichever kind it is.
   *
   * The server is shown for both kinds, because a broadcast can span machines —
   * each target carries its own server — and without it a list of sessions from
   * two hosts is indistinguishable from a list from one.
   */
  function describe(target: BroadcastTarget) {
    if (target.agentId) {
      const a = agentById.get(target.agentId)
      const ws = a ? snapshot.workspaces.find((w) => w.id === a.workspaceId) : undefined
      return {
        name: a?.name ?? target.agentId,
        server: (ws ? serverById.get(ws.serverId)?.name : '') ?? '',
        session: a?.tmuxSession ?? '',
        status: a?.status,
        isAgent: true,
      }
    }
    return {
      name: target.session,
      server: serverById.get(target.serverId)?.name ?? target.serverId,
      session: target.session,
      status: undefined,
      isAgent: false,
    }
  }

  // How many machines this broadcast would reach, which is the thing worth
  // knowing before sending to a mixed list.
  const serverCount = new Set(
    targets.map((target) => {
      if (!target.agentId) return target.serverId
      const a = agentById.get(target.agentId)
      const ws = a ? snapshot.workspaces.find((w) => w.id === a.workspaceId) : undefined
      return ws?.serverId ?? ''
    }),
  ).size

  async function send() {
    const text = message.trim()
    if (sending || !text || !targets.length) return
    setSending(true)
    setReceipts([])
    try {
      const rs = await agentApi.broadcastTo(targets, text, execute)
      setReceipts(rs)
      const failed = rs.filter((r) => !r.ok).length
      if (failed)
        toast('warn', t('broadcast.someReceived', { n: rs.length - failed, total: rs.length }))
      else toast('ok', t('broadcast.allReceived', { n: rs.length }))
      if (failed < rs.length) setMessage('')
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setSending(false)
    }
  }

  const agents = snapshot.agents.map((a) => ({ agentId: a.id, serverId: '', session: '' }))
  const selected = new Set(targets.map(targetKey))
  const choices = [
    ...targets.filter((target) => !target.agentId || !agentById.has(target.agentId)),
    ...agents,
  ]
  const matches = choices
    .map((target) => ({ target, ...describe(target) }))
    .filter((d) =>
      [d.name, d.session, d.server].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
    )

  return (
    <div className="am-columns">
      <section className="am-surface am-stack">
        <div className="am-toolbar">
          <h3 className="am-heading">
            <Bot size={18} />
            {t('broadcast.recipients')}
          </h3>
          <span className="am-note text-accent tabular-nums">
            {t('broadcast.selected', { n: targets.length })}
          </span>
        </div>
        <div className="am-actions">
          <Button disabled={sending || !agents.length} onClick={() => setTargets(agents)}>
            {t('broadcast.allAgents')}
          </Button>
          <Button
            variant="subtle"
            disabled={sending || !targets.length}
            onClick={() => setTargets([])}
          >
            {t('broadcast.none')}
          </Button>
        </div>
        {(query || choices.length > 5) && (
          <ToolSearch value={query} change={setQuery} placeholder={t('files.search')} />
        )}
        <div className="am-select">
          {matches.map(({ target, name, server, isAgent, status, session }) => (
            <label key={targetKey(target)} className="am-link" title={`${server} · ${session}`}>
              <input
                type="checkbox"
                disabled={sending}
                checked={selected.has(targetKey(target))}
                onChange={() => toggleTarget(target)}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{name}</span>
                <span className="am-note am-faint block truncate">
                  {[server, isAgent && session].filter(Boolean).join(' · ')}
                </span>
              </span>
              {isAgent ? <StatusDot status={status ?? 'unknown'} /> : <Layers size={16} />}
            </label>
          ))}
          {!matches.length && (
            <p className="am-faint">
              {query ? t('files.search.noMatch', { q: query }) : t('broadcast.empty')}
            </p>
          )}
        </div>
        <p className="am-note am-faint">{t('broadcast.sessionsHint')}</p>
      </section>

      <div className="am-stack">
        <section className="am-surface am-stack">
          <h3 className="am-heading">
            <Radio size={18} />
            {t('broadcast.instruction')}
          </h3>
          <textarea
            aria-label={t('broadcast.instruction')}
            value={message}
            disabled={sending}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void send()
              }
            }}
            rows={5}
            placeholder={t('broadcast.placeholder')}
            className={textareaClass}
          />
          <div className="am-toolbar">
            <label className="am-option">
              <input
                type="checkbox"
                checked={execute}
                disabled={sending}
                onChange={(e) => setExecute(e.target.checked)}
              />
              {t('broadcast.pressEnter')}
            </label>
            <Button
              variant="primary"
              disabled={sending || !targets.length || !message.trim()}
              onClick={() => void send()}
            >
              <Radio size={16} />
              {sending
                ? t('broadcast.sending')
                : serverCount > 1
                  ? t('broadcast.sendAcross', { n: targets.length, servers: serverCount })
                  : t('broadcast.send', { n: targets.length })}
            </Button>
          </div>
        </section>
        <section className="am-surface" aria-live="polite">
          {receipts.length === 0 ? (
            <ToolEmpty
              icon={CheckCircle2}
              title={sending ? t('broadcast.sending') : t('broadcast.noReceipts')}
              hint={sending ? undefined : t('broadcast.noReceipts.hint')}
            />
          ) : (
            <>
              <h3 className="am-heading mb-3">
                {t('broadcast.receipts', { ok: okCount, total: receipts.length })}
              </h3>
              {receipts.map((r, i) => (
                <div
                  key={`${r.agentId}-${r.agentName}-${i}`}
                  className="am-record flex items-start gap-2"
                >
                  {r.ok ? (
                    <CheckCircle2 size={16} className="mt-0.5 text-ok" />
                  ) : (
                    <XCircle size={16} className="mt-0.5 text-danger" />
                  )}
                  <div>
                    <p>{r.agentName || r.agentId}</p>
                    <p className={clsx('am-note', r.ok ? 'am-faint' : 'text-danger')}>
                      {r.ok ? r.target : r.error}
                    </p>
                  </div>
                </div>
              ))}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
