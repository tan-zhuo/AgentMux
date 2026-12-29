import { AtSign, Settings2, Sparkles, X } from 'lucide-react'
import type { CloudAccount } from '../../lib/cloudAccounts'
import { rolePreset } from '../../lib/itRoles'
import type { Person } from '../../lib/rooms'
import { useI18n, useT } from '../../store/useI18n'
import { BrandIcon } from '../BrandIcon'
import { Avatar } from './RoomParts'
import type { MemberRef } from './memberContext'
import type { BossControl } from './useBoss'
import { useBossText } from './bossText'
import { cloudStatus, useCloudText } from './cloudText'
import { useDeliveryText } from './deliveryText'
import { useLaunchText } from './launchText'
import './employee.css'

const missing = {
  zh: '本群当前没有可用的成员资料。此处只显示历史消息中的身份。',
  'zh-Hant': '本群組目前沒有可用的成員資料。此處僅顯示歷史訊息中的身分。',
  ja: 'このグループで現在のメンバー情報を確認できません。過去のメッセージの名前のみ表示します。',
  en: 'No current profile is available in this group. Only the identity from the original message is shown.',
}

export function ContactCard({ target, boss, accounts, people, close, chat, manageCloud, deliver, profile }: {
  target: MemberRef; boss: BossControl; accounts: CloudAccount[]; people: Person[]
  close: () => void; chat: (name: string, id: string) => void; manageCloud: () => void
  deliver: (id: string) => void; profile: (p: Person) => void
}) {
  const lang = useI18n(s => s.lang)
  const t = useT(), bt = useBossText(), cloud = useCloudText(), dl = useDeliveryText(), launch = useLaunchText()
  const lead = target.kind === 'assistant'
  const peer = target.kind === 'chat' && target.id ? boss.people.find(p => p.id === target.id) : undefined
  const account = target.kind === 'cloud' && target.id ? accounts.find(a => a.id === target.id && !a.projectMismatch) : undefined
  const linked = account?.agentId ? people.find(p => p.id === account.agentId && !p.agent.archived) : undefined
  const name = lead ? bt('title') : peer?.name || account?.name || target.name
  const available = lead || !!peer || !!account
  const title = peer ? rolePreset(peer.role, lang).title : account ? dl('title') : lead ? bt('title') : cloud('unavailable')
  return <article className="emp-card" data-kind={available ? target.kind : 'history'}>
    <header className="emp-head" data-presence={available ? 'member' : 'offline'}>
      <span className="emp-photo">
        {lead ? <span className="ba-symbol"><Sparkles size={26}/></span> :
          <Avatar person={peer || linked || {id: target.id, name}} size={64}/>}
      </span>
      <div className="emp-identity">
        <h2 title={name}>{name}</h2>
        {available && <span className="emp-status">{account ? launch('cloud') : peer ? launch('chat') : 'AI'}</span>}
        {!lead && <p title={title}>{title}</p>}
      </div>
      <button type="button" className="emp-close" aria-label={t('common.close')} onClick={close}><X size={18}/></button>
    </header>
    <div className="emp-scroll">
      {!available ? <p className="emp-muted emp-unavailable">{missing[lang]}</p> :
        account ? <dl className="emp-fields">
          <dt>{cloud('tab')}</dt><dd><BrandIcon brand={account.provider} size={16} className="mr-1.5"/>{account.provider}</dd>
          <dt>{t('toolkit.status')}</dt><dd>{cloudStatus(account.status, cloud)}</dd>
          {account.repository && <><dt>{launch('repo')}</dt><dd>{account.repository}</dd></>}
          {account.branch && <><dt>{cloud('branch')}</dt><dd>{account.branch}</dd></>}
          {account.agentId && <><dt>{cloud('member')}</dt><dd>{linked ?
            <button type="button" className="rw-link" onClick={() => profile(linked)}>{linked.name}</button> : cloud('gone')}</dd></>}
        </dl> : <>
          {peer?.duty && <p className="emp-duty emp-contact-note">{peer.duty}</p>}
          {boss.state?.enabled && <dl className="emp-fields">
            <dt>{bt('model')}</dt><dd><BrandIcon brand={boss.source?.provider} fallback={null} size={16} className="mr-1.5"/>
              {boss.state.model || boss.source?.provider || '—'}</dd>
          </dl>}
          <p className="emp-muted emp-contact-note">{bt('scope')}</p>
        </>}
    </div>
    {available && <footer className="emp-actions">
      {peer && <button type="button" className="emp-chat" disabled={!!boss.pending} onClick={() => { close(); chat(peer.name, peer.id) }}>
        <AtSign size={17}/>{t('room.mention')}</button>}
      {account && <button type="button" className="emp-chat" onClick={() => { close(); deliver(account.id) }}>
        <AtSign size={17}/>{dl('title')}</button>}
      <button type="button" onClick={() => { close(); if (account) manageCloud(); else boss.show(true) }}>
        <Settings2 size={17}/>{account ? cloud('tab') : bt('tools')}</button>
    </footer>}
  </article>
}
