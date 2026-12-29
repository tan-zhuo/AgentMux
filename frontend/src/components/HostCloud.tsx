import { useLocationRequest, located } from './useSearchNavigation'
import { useSearchText } from './searchText'
import { useAppStore } from '../store/useAppStore'
import { ArrowUpRight, Cloud, GitBranch, MessagesSquare, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { on } from '../lib/api'
import { loadHostCloud, type HostCloudEnvironment, type HostCloudGroup } from '../lib/hostCloud'
import { useFmt, useT } from '../store/useI18n'
import { BrandIcon } from './BrandIcon'
import { useHostCloudText } from './hostCloudText'
import { useAccountText } from './rooms/accountText'
import { cloudStatus, useCloudText } from './rooms/cloudText'
import { useTeamRead } from './rooms/useTeamRead'
import './hostCloud.css'

interface Props {
  active: boolean
  onAccounts: () => void
  onGroup: (id: string) => void
}

const platforms = {
  openai: 'OpenAI Agents',
  anthropic: 'Anthropic Managed Agents',
  codex: 'Codex Cloud',
}
const batch = 36

function LinkRow({ link, group, desktop, onGroup }: {
  link: HostCloudEnvironment
  group: HostCloudGroup
  desktop: boolean
  onGroup: Props['onGroup']
}) {
  const fmt = useFmt(), tx = useHostCloudText(), cloud = useCloudText()
  const {provider, status, setupStatus, repo, repositoryNote, branchNote} = link
  const personal = provider === 'codex'
  const mismatch = !!repo && ((personal && repo.provider !== 'github') ||
    !!repositoryNote && repo.repository.toLowerCase() !== repositoryNote.toLowerCase())
  const warning = !['ready', 'connected', 'configured', 'linked', 'pending'].includes(status)
  const note = [repositoryNote, branchNote].filter(Boolean).join(' · ')
  return <article className="hc-link" data-provider={provider}>
    <div className="hc-identity">
      <BrandIcon brand={provider} fallback={Cloud} size={28}/>
      <div><h3>{link.name}</h3><small>{platforms[provider]}</small></div>
      <span className="hc-status" data-warning={warning}>{cloudStatus(status, cloud)}</span>
    </div>
    <dl>
      <div><dt>{cloud('envId')}</dt><dd className="hc-env">{link.environmentId}</dd></div>
      {link.member && <div><dt>{cloud('member')}</dt><dd>{link.member}</dd></div>}
      <div><dt>{tx('repo')}</dt><dd>{repo ? <>
        <BrandIcon brand={repo.provider} size={14}/>{repo.repository} <GitBranch size={13}/>{repo.base}
      </> : tx('missing')}</dd></div>
      {note && <div><dt>{tx('note')}</dt><dd>{note}</dd></div>}
      {setupStatus && <div><dt>{cloud('task')}</dt><dd data-warning={['unknown','task-error'].includes(setupStatus)}>
        {cloudStatus(setupStatus, cloud)}</dd></div>}
      <div><dt>{tx('check')}</dt><dd>{link.checkedAt > 0 ? fmt.dateTime(link.checkedAt) : '—'}</dd></div>
    </dl>
    {mismatch && <small data-warning="true">{tx('mismatch')}</small>}
    {personal && <small>{desktop ? tx('verify') : tx('limited')}</small>}
    {status === 'configured' && <small>{tx('config')}</small>}
    <button className="hc-room" onClick={() => onGroup(group.id)}>
      <MessagesSquare size={16}/>
      <span>{group.name}<small>{group.projectName || tx('project')}</small></span>
      <ArrowUpRight size={16}/>
    </button>
  </article>
}

// Unmount the read when leaving this view. A reconnect or a change to the
// room directory must not carry a previous service's links into a new visit.
export function HostCloud({ active, ...actions }: Props) {
  return active ? <CloudInventory {...actions}/> : null
}

function CloudInventory({onAccounts, onGroup}: Omit<Props, 'active'>) {
  const tx = useHostCloudText(), account = useAccountText(), t = useT()
  const {data, error, refresh} = useTeamRead(loadHostCloud)
  const [search, query] = useState('')
  const [provider, choose] = useState('')
  const [room, select] = useState('')
  const [limit, show] = useState(batch)
  const targetLink=useLocationRequest(s=>s.pending?.kind==='cloud'?s.pending:undefined)
  const message=useSearchText()('changed')
  useEffect(()=>{
    if(!targetLink || (!data && !error))return
    located()
    const link=data?.environments.find(item=>item.roomId===targetLink.roomId && item.id===targetLink.id)
    if(!link){useAppStore.getState().toast('warn',message);return}
    select(link.roomId)
    query(link.environmentId)
    choose(link.provider)
    show(batch)
  },[targetLink,data,error,message])
  useEffect(() => on('tree:changed', refresh), [refresh])

  const groups = new Map(data?.groups.map(g => [g.id, g.id === 'all' ? {...g, name: t('room.all')} : g]))
  const needle = search.trim().toLowerCase()
  const rows = data?.environments.filter(link => {
    const g = groups.get(link.roomId)
    return g && (!room || link.roomId === room) && (!provider || link.provider === provider) &&
      (!needle || [link.name, platforms[link.provider], g.name, g.projectName, link.member,
        link.environmentId, link.repo?.repository, link.repo?.base, link.repositoryNote, link.branchNote]
        .some(field => field?.toLowerCase().includes(needle)))
  }) ?? []
  const target = groups.get(room || 'all')
  return <section className="hc-inventory" aria-label={tx('links')}>
    <header>
      <h2>{tx('links')} {data && <small>{rows.length === data.count ? data.count : rows.length+' / '+data.count}</small>}</h2>
      <button className="am-icon-btn hc-refresh" aria-label={tx('refresh')} title={tx('refresh')} onClick={refresh}>
        <RefreshCw size={16}/>
      </button>
      <button className="am-button hc-accounts" onClick={onAccounts}><ShieldCheck size={16}/>{account('title')}</button>
    </header>
    <p>{tx('hint')}</p>
    {error ? <p role="alert">{tx('failed')} <button className="am-button" onClick={refresh}>{t('common.retry')}</button></p>
      : !data ? <p role="status">{t('common.loading')}</p>
        : <>
          <div className="hc-filters">
            {data.count > 0 && <>
              <label className="hc-search"><Search size={15}/><input type="search" className="am-input" aria-label={tx('search')}
                placeholder={tx('search')} value={search} onChange={e => {query(e.target.value); show(batch)}}/></label>
              <select className="am-input hc-provider" aria-label={tx('provider')} value={provider}
                onChange={e => {choose(e.target.value); show(batch)}}>
                <option value="">{tx('provider')}</option>
                {Object.entries(platforms).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </>}
            <select className="am-input hc-group" aria-label={tx('all')} value={room} onChange={e => {select(e.target.value); show(batch)}}>
              <option value="">{tx('all')}</option>
              {Array.from(groups.values()).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          <div className="hc-guide">
            <span>{tx('setup')}</span>
            {target && <button onClick={() => onGroup(target.id)}>{tx('open')} · {target.name}<ArrowUpRight size={14}/></button>}
          </div>
          {rows.length ? <div className="hc-grid">{rows.slice(0, limit).map(link =>
            <LinkRow key={link.roomId + '/' + link.id} link={link} group={groups.get(link.roomId)!}
              desktop={data.desktop} onGroup={onGroup}/>
          )}</div> : <div className="hc-empty">
            <Cloud size={32}/>
            <h3>{data.count ? tx('none') : tx('empty')}</h3>
            {data.count ? <button className="am-button" onClick={() => {query(''); choose(''); select(''); show(batch)}}>
              {t('overview.clear')}</button> : <p>{tx('supported')}</p>}
          </div>}
          {limit < rows.length && <button className="am-button hc-more" onClick={() => show(n => n + batch)}>
            {tx('more')} · {limit} / {rows.length}</button>}
        </>}
  </section>
}
