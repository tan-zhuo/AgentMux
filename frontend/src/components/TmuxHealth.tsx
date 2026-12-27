import { CircleCheck, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { tmux, errText } from '../lib/api'
import { runtimeLabel } from '../lib/tmuxHealth'
import type { TmuxInfo } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import { Button } from './ui'
import { hostTool } from './desktop/navigation'

export function TmuxHealth({ info, serverId, retry, toolkit }: {
  info: TmuxInfo
  serverId: string
  retry?: () => void
  toolkit?: boolean
}) {
  const t = useT()
  const kind = useAppStore(s => s.snapshot.servers.find(host => host.id === serverId)?.kind)
  const native = kind === 'localwin' || kind === 'sshwin'
  const Icon = info.available ? CircleCheck : TriangleAlert
  return <section className="am-runtime" data-ready={info.available} role="status">
    <strong><Icon size={16} />{t(native && info.available ? 'control.builtin' : runtimeLabel(info))}</strong>
    {(info.version || info.path) && <code>{[info.version, info.path].filter(Boolean).join(' · ')}</code>}
    {!info.available && <>
      {!native && <p>{t(info.reason === 'missing' ? 'control.runtimeFix' : 'control.runtimeCheck')}</p>}
      {info.error && <code>{info.error}</code>}
      <div className="flex flex-wrap gap-2">
        {retry && <Button size="sm" onClick={retry}>{t('common.retry')}</Button>}
        {!toolkit && !native && <Button size="sm" onClick={() => hostTool(serverId, 'toolkit')}>{t('tools.toolkit')}</Button>}
      </div>
    </>}
  </section>
}

// Only probe the inspected, connected host. Recheck after returning from an installation.
export function HostRuntime({ serverId }: { serverId: string }) {
  const t = useT()
  const [info, setInfo] = useState<TmuxInfo>()
  const [revision, check] = useState(0)
  useEffect(() => {
    let active = true
    setInfo(undefined)
    void tmux.info(serverId).then(
      value => { if (active) setInfo(value) },
      error => { if (active) setInfo({ available: false, error: errText(error), version: '' }) },
    )
    const checked = (event: Event) => {
      const { id, info } = (event as CustomEvent<{ id: string; info: TmuxInfo }>).detail
      if (id !== serverId) return
      active = false
      setInfo(info)
    }
    window.addEventListener('agentmux:tmux-check', checked)
    return () => {
      active = false
      window.removeEventListener('agentmux:tmux-check', checked)
    }
  }, [serverId, revision])
  if (!info) return <p role="status" className="text-sm text-ink-300">tmux · {t('common.loading')}</p>
  return <TmuxHealth info={info} serverId={serverId} retry={() => check(n => n + 1)} />
}
