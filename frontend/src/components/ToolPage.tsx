import { ChevronRight, Server } from 'lucide-react'
import { tools, useTools } from './useTools'
import { isDesktopKind } from '../lib/types'
import { useAppStore, type RightPanel } from '../store/useAppStore'
import { useDialogs } from '../store/useDialogs'
import { useT } from '../store/useI18n'
import { PanelContent } from './RightPanel'
import { SectionPage } from './SectionPage'
import { closeTools, openTools } from './desktop/navigation'
import { Button } from './ui'

export function DesktopTools({ tool }: { tool: RightPanel }) {
  return <ToolPage panel={tool} back={closeTools} />
}

export function ToolPage({ panel, back, phone }: { panel: RightPanel; back: () => void; phone?: boolean }) {
  const t = useT()
  const groups = useTools()
  const snapshot = useAppStore(s => s.snapshot)
  const selected = useAppStore(s => s.selection)
  const hosts = snapshot.servers.filter(h => panel === 'detail' || !isDesktopKind(h.kind))
  const workspace = selected.kind === 'agent' ? snapshot.agents.find(a => a.id === selected.id)?.workspaceId
    : selected.kind === 'workspace' ? selected.id : null
  const host = selected.kind === 'server' ? selected.id : snapshot.workspaces.find(w => w.id === workspace)?.serverId
  const scoped = tools[1].includes(panel) && (panel !== 'detail' || selected.kind === 'server' || selected.kind === 'none')
  const value = hosts.find(s => s.id === host)?.id ?? ''
  const title = t(`tools.${panel}`)
  const select = (id: string) => useAppStore.getState().select({ kind: 'server', id })
  return (
    <SectionPage title={phone ? title : t('tools.title')} back={back} phone={phone}
      groups={phone ? undefined : groups} selected={panel} choose={openTools}>
      {(!phone || (scoped && hosts.length > 0)) && <div className="am-tool-header">
        {!phone && <h2>{title}</h2>}
        {scoped && hosts.length > 0 && <label className="ph-picker am-picker">
          <Server size={17} />
          <select aria-label={t('phone.chooseHost')} value={value} onChange={e => select(e.target.value)}>
            <option disabled value="">{t('phone.chooseHost')}</option>
            {hosts.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </label>}
      </div>}
      {scoped && !value ? (
        <div className="am-host-choice">
          <h3>{t('phone.chooseHost')}</h3>
          {hosts.map(h => <button key={h.id} onClick={() => select(h.id)}>
            <Server size={19}/><span>{h.name}</span><ChevronRight size={18}/>
          </button>)}
          {!hosts.length && <Button variant="primary" onClick={() => useDialogs.getState().open({ kind: 'server' })}>{t('server.addHost')}</Button>}
        </div>
      ) : <div className="d-tool-content"><PanelContent key={panel + (scoped ? value : '')} panel={panel} /></div>}
    </SectionPage>
  )
}
