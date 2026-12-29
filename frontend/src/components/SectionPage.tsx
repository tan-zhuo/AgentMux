import { ArrowLeft, ChevronLeft, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { usePanelWidth } from '../lib/usePanelWidth'
import { Splitter } from './Splitter'
import { useT } from '../store/useI18n'

type Group<K> = { title?: string; entries: { id: K; label: string; icon: LucideIcon }[] }

export function SectionPage<K extends string>({ title, heading, back, phone, selected, groups, choose, children }: {
  title: string
  heading?: ReactNode
  back: () => void
  phone?: boolean
  selected?: K
  groups?: Group<K>[]
  choose?: (id: K) => void
  children: ReactNode
}) {
  const t = useT()
  const panel = usePanelWidth('sections', 176, 300, 206)
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected])
  return (
    <section className={phone ? 'ph-page' : 'd-page'}>
      {phone ? <header className="ph-bar">
        <button aria-label={t('team.back')} className="ph-icon" onClick={back}><ChevronLeft size={24} /></button>
        <strong>{title}</strong>
        {groups && <select className="am-category" aria-label={title} value={selected}
          onChange={e => choose?.(e.target.value as K)}>
          {groups.flatMap(group => group.entries).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>}
      </header> : <header className="d-header">
        {heading ?? <h1>{title}</h1>}
        <button className="d-btn" aria-label={t('team.back')} onClick={back}><ArrowLeft size={16} /><span>{t('team.back')}</span></button>
      </header>}
      <div className="am-section-layout">
        {groups && !phone && <div className="am-section-menu" style={{flexBasis: panel.value}}>
          <nav className="am-section-nav" ref={nav} aria-label={title}>
            {groups.map(({ title: group, entries }) => <div key={group ?? title}>
              {group && <h2>{group}</h2>}
              {entries.map(({ id, label, icon: Icon }) => <button key={id} aria-current={id === selected ? 'page' : undefined}
                onClick={() => choose?.(id)}><Icon size={17} />{label}</button>)}
            </div>)}
          </nav>
          <Splitter {...panel} overlay label={title} />
        </div>}
        <div className="am-section-main">{children}</div>
      </div>
    </section>
  )
}
