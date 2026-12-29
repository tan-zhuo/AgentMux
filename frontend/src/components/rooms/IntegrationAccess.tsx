import { ExternalLink } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { callWithSignal } from '../../lib/api'
import { collectTasks } from '../../lib/overview'
import { createConnection, type PluginState } from '../../lib/plugins'
import { roomRead } from '../../lib/roomRefresh'
import { participants, type RoomGroup } from '../../lib/rooms'
import { useAppStore } from '../../store/useAppStore'
import { useT } from '../../store/useI18n'
import { PluginEditor } from './Plugins'
import { useIntegrationText } from './integrationText'
import { usePluginText } from './pluginText'
import type { Channels } from './useChannels'

type Props = { platform:string; channels:Channels; busy:boolean; wait:(busy:boolean)=>void }

function GroupConnections({group,channels,platform,busy,wait}:Props & {group:RoomGroup}) {
  const t = useT(), tx = usePluginText(), it = useIntegrationText()
  const snapshot = useAppStore(s=>s.snapshot)
  const connections = useAppStore(s=>s.connections)
  const people = useMemo(()=>participants(collectTasks(snapshot,connections),channels.directory,group.id),
    [channels.directory,group.id,snapshot,connections])
  const [data,set] = useState<PluginState|null>()
  const [selected,select] = useState<string>()
  const [notice,notify] = useState<'saved'|'deleted'>()
  const [attempt,retry] = useState(0)
  useEffect(()=>{
    const owner = new AbortController()
    void roomRead(signal=>callWithSignal<PluginState>(signal,'OrchService','RoomPlugins',group.id),owner.signal)
      .then(result=>{ if(!owner.signal.aborted) set(result) })
      .catch(()=>{ if(!owner.signal.aborted) set(null) })
    return ()=>owner.abort()
  },[group.id,attempt])
  if(data===undefined) return <p role="status">{t('common.loading')}</p>
  if(!data) return <button type="button" className="am-button" onClick={()=>{set(undefined);retry(n=>n+1)}}>{t('common.retry')}</button>
  const kind = platform==='github-mcp' ? 'github' : platform
  const preset = data.presets?.find(p=>p.kind===kind)
  if(!preset) return <p role="alert">{it('unsupported')}</p>
  const items = data.connections.filter(c=>c.kind===kind)
  const id = selected ?? items[0]?.id ?? ''
  const connection = items.find(c=>c.id===id) ?? createConnection(preset)
  const full = data.connections.length >= 24
  return <div className="pl-root">
    <div className="pl-bar">
      {!!items.length && <select aria-label={tx('connected')} className="am-input aa-plugin-connection" disabled={busy}
        value={id} onChange={e=>{select(e.target.value);notify(undefined)}}>
        {items.map(c=><option value={c.id} key={c.id}>{c.name} · {tx(c.enabled?'enabled':'disabled')}</option>)}
        {!full && <option value="">{tx('add')}</option>}
      </select>}
      {preset.docs?.startsWith('https://') && <a className="rw-link" href={preset.docs} target="_blank" rel="noopener noreferrer">
        {tx('docs')} <ExternalLink size={14}/></a>}
    </div>
    {notice && <p role="status">{tx(notice)}</p>}
    {full && !connection.id ? <p role="alert">{tx('connected')} · 24 / 24</p> :
      <fieldset disabled={busy} aria-busy={busy} onChange={()=>notify(undefined)}>
        <PluginEditor key={data.revision+'/'+id} group={group} people={people} mode="edit" preset={preset}
          connection={connection} busy={busy} wait={wait} revision={data.revision}
          done={(next,action)=>{
            const added = next.connections.find(c=>c.kind===kind&&!items.some(prev=>prev.id===c.id))
            select(action==='deleted' ? undefined : added?.id ?? id)
            notify(action)
            set(next)
          }}/>
      </fieldset>}
  </div>
}

export function IntegrationAccess(props:Props) {
  const it = useIntegrationText(), t = useT()
  const {channels,busy} = props
  const groups = channels.directory.groups
  const [id,pick] = useState(()=>groups.find(g=>g.id===channels.id)?.id ?? '')
  const group = groups.find(g=>g.id===id)
  const projects = useAppStore(s=>s.snapshot.projects)
  return <div className="aa-form aa-plugin">
    <p className="rw-note">{it('scope')}</p>
    {!channels.loaded || channels.error ? <p role="alert">{channels.error||t('common.loading')}</p> :
      !groups.length ? <p>{it('empty')}</p> : <>
        <label>{it('choose')}
          <select className="am-input aa-plugin-group" value={group?.id ?? ''} disabled={busy} onChange={e=>pick(e.target.value)}>
            <option value="">{it('choose')}</option>
            {groups.map(g=><option key={g.id} value={g.id}>{[g.name,projects.find(p=>p.id===g.projectId)?.name].filter(Boolean).join(' · ')}</option>)}
          </select>
        </label>
        {group && <GroupConnections {...props} group={group} key={JSON.stringify([group.id,group.projectId,channels.directory.revision])}/>}
      </>}
  </div>
}
