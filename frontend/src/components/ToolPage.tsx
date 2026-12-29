import { ChevronRight, Server, ServerPlus } from 'lucide-react'
import { hostTools, useTools } from './useTools'
import { isDesktopKind } from '../lib/types'
import { selectedServerId, useAppStore, type RightPanel } from '../store/useAppStore'
import { useDialogs } from '../store/useDialogs'
import { useT } from '../store/useI18n'
import { PanelContent } from './RightPanel'
import { SectionPage } from './SectionPage'
import { ToolEmpty } from './panels/PanelParts'
import { closeTools, openTools } from './desktop/navigation'
import { HostViews } from './desktop/HostViews'
import { Button } from './ui'

export function DesktopTools({ tool }: { tool: RightPanel }) {
  return <ToolPage panel={tool} back={closeTools} />
}

export function ToolPage({ panel, back, phone }: { panel: RightPanel; back: () => void; phone?: boolean }) {
  const t = useT()
  const groups = useTools('hosts')
  const snapshot = useAppStore(s => s.snapshot)
  const selected = useAppStore(s => s.selection)
  const hosts = snapshot.servers.filter(h => panel === 'detail' || !isDesktopKind(h.kind))
  const host = selectedServerId({ selection: selected, snapshot })
  const scoped = hostTools.includes(panel) && (panel !== 'detail' || selected.kind === 'server' || selected.kind === 'none')
  const value = hosts.find(s => s.id === host)?.id ?? ''
  const title = t(`tools.${panel}`)
  const addHost = () => useDialogs.getState().open({ kind: 'server' })
  const select = (id: string) => useAppStore.getState().select({ kind: 'server', id })
  return (
    <SectionPage title={phone ? title : t('tools.title')} back={back} phone={phone}
      heading={<HostViews view="tools" serverId={host} />}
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
      {panel === 'toolkit' && !hosts.length ? (
        <div className="am-pane">
          <ToolEmpty icon={ServerPlus} title={t('toolkit.noHost')} hint={t('toolkit.noHostHint')}>
            <Button variant="primary" onClick={addHost}>{t('server.addHost')}</Button>
          </ToolEmpty>
        </div>
      ) : scoped && !value ? (
        <div className="am-host-choice">
          <h3>{t('phone.chooseHost')}</h3>
          {hosts.map(h => <button key={h.id} onClick={() => select(h.id)}>
            <Server size={19}/><span>{h.name}</span><ChevronRight size={18}/>
          </button>)}
          {!hosts.length && <Button variant="primary" onClick={addHost}>{t('server.addHost')}</Button>}
        </div>
      ) : <div className="d-tool-content"><PanelContent key={panel + (scoped ? value : '')} panel={panel} /></div>}
    </SectionPage>
  )
}
