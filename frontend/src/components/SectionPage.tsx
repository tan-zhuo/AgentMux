import { ArrowLeft, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useT } from '../store/useI18n'

type Group<K> = { title?: string; entries: { id: K; label: string; icon: LucideIcon }[] }

export function SectionPage<K extends string>({ title, back, phone, selected, groups, choose, children }: {
  title: string
  back: () => void
  phone?: boolean
  selected?: K
  groups?: Group<K>[]
  choose?: (id: K) => void
  children: ReactNode
}) {
  const t = useT()
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected])
  return (
    <section className={phone ? 'ph-page' : 'd-page'}>
      {phone ? <header className="ph-bar">
        <button aria-label={t('team.back')} className="ph-icon" onClick={back}><ArrowLeft size={22} /></button>
        <strong>{title}</strong>
        {groups && <select className="am-category" aria-label={title} value={selected}
          onChange={e => choose?.(e.target.value as K)}>
          {groups.flatMap(group => group.entries).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>}
      </header> : <header className="d-header">
        <h1>{title}</h1>
        <button className="d-btn" onClick={back}><ArrowLeft size={16} />{t('team.back')}</button>
      </header>}
      <div className="am-section-layout">
        {groups && !phone && <nav className="am-section-nav" ref={nav} aria-label={title}>
          {groups.map(({ title: group, entries }) => <div key={group ?? title}>
            {group && <h2>{group}</h2>}
            {entries.map(({ id, label, icon: Icon }) => <button key={id} aria-current={id === selected ? 'page' : undefined}
              onClick={() => choose?.(id)}><Icon size={17} />{label}</button>)}
          </div>)}
        </nav>}
        <div className="am-section-main">{children}</div>
      </div>
    </section>
  )
}
