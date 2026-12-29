import { useSearchText } from '../searchText'
import { SelfProfileRow } from '../rooms/SelfProfile'
import { ChevronLeft, ChevronRight, Search, Settings, ShieldCheck } from 'lucide-react'
import { useAppStore, type RightPanel } from '../../store/useAppStore'
import { useT } from '../../store/useI18n'
import { useTools } from '../useTools'
import { useAccountText } from '../rooms/accountText'

export function PhoneMore({ onSettings, onAccess, open }: { open: (tool: RightPanel) => void; onSettings: () => void; onAccess: () => void }) {
  const t = useT()
  const st = useSearchText()
  const access = useAccountText()
  const personal = useTools()[0].entries.filter(tool => tool.id === 'memory' || tool.id === 'skills')
  return (
    <main className="ph-page ph-scroll ph-directory ph-more">
      <header className="ph-header"><h1>{t('common.more')}</h1></header>
      <SelfProfileRow />
      <div className="ph-list">
        <button className="ph-row ph-pick" data-tool="access" onClick={onAccess}>
          <span className="ph-glyph"><ShieldCheck size={20} /></span>{access('title')}<ChevronRight className="ml-auto" size={18} />
        </button>
        {personal.map(({id, icon:Icon, label}) =>
          <button key={id} className="ph-row ph-pick" data-shortcut={id} onClick={() => open(id)}>
            <span className="ph-glyph"><Icon size={20} /></span>{label}<ChevronRight className="ml-auto" size={18} />
          </button>)}
      </div>
      <div className="ph-list">
        <button className="ph-row ph-pick" data-tool="settings" onClick={onSettings}>
          <span className="ph-glyph"><Settings size={20} /></span>{t('settings.title')}<ChevronRight className="ml-auto" size={18} />
        </button>
        <button className="ph-row ph-pick" data-global-search onClick={() => useAppStore.getState().setPaletteOpen(true)}>
          <span className="ph-glyph"><Search size={20} /></span>{st('search')}<ChevronRight className="ml-auto" size={18} />
        </button>
      </div>
    </main>
  )
}

export function PhoneTools({ open, back }: { open: (tool: RightPanel) => void; back: () => void }) {
  const t = useT()
  const groups = useTools('hosts')
  return (
    <main className="ph-page ph-scroll ph-directory ph-tools">
      <header className="ph-header pd-backbar">
        <button className="ph-icon" aria-label={t('team.back')} onClick={back}><ChevronLeft size={24} /></button>
        <h1>{t('tools.title')}</h1>
      </header>
      {groups.map(({ title, entries }) => (
        <section key={title}>
          <h2 className="ph-sub">{title}</h2>
          <div className="ph-list">
            {entries.map(({ id, icon: Icon, label }) => {
              return <button className="ph-row ph-pick" key={id} data-shortcut={id} onClick={() => open(id)}>
                <span className="ph-glyph"><Icon size={20} /></span>{label}<ChevronRight className="ml-auto" size={18} />
              </button>
            })}
          </div>
        </section>
      ))}
    </main>
  )
}
