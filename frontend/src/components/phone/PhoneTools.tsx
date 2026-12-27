import { ChevronRight, Command, Settings } from 'lucide-react'
import { useAppStore, type RightPanel } from '../../store/useAppStore'
import { useT } from '../../store/useI18n'
import { useTools } from '../useTools'

export function PhoneTools({ open, onSettings }: { open: (tool: RightPanel) => void; onSettings: () => void }) {
  const t = useT()
  const groups = useTools()
  return (
    <main className="ph-page ph-scroll">
      <header className="ph-header"><h1>{t('common.more')}</h1></header>
      <div className="ph-list">
        <button className="ph-row ph-pick" onClick={onSettings}>
          <span className="ph-glyph"><Settings size={20} /></span>{t('settings.title')}<ChevronRight className="ml-auto" size={18} />
        </button>
        <button className="ph-row ph-pick" onClick={() => useAppStore.getState().setPaletteOpen(true)}>
          <span className="ph-glyph"><Command size={20} /></span>{t('phone.commands')}<ChevronRight className="ml-auto" size={18} />
        </button>
      </div>
      {groups.map(({ title, entries }) => (
        <section key={title}>
          <h2 className="ph-sub">{title}</h2>
          <div className="ph-list">
            {entries.map(({ id, icon: Icon, label }) => {
              return <button className="ph-row ph-pick" key={id} onClick={() => open(id)}>
                <span className="ph-glyph"><Icon size={20} /></span>{label}<ChevronRight className="ml-auto" size={18} />
              </button>
            })}
          </div>
        </section>
      ))}
    </main>
  )
}
