import { RefreshCw, Search, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useT } from '../../store/useI18n'
import { Button, inputClass } from '../ui'

export function LoadingButton({
  loading,
  load,
  title,
}: {
  loading: boolean
  load: () => void
  title?: string
}) {
  const t = useT()
  return (
    <Button variant="subtle" onClick={load} disabled={loading} title={title ?? t('common.refresh')}>
      <RefreshCw size={16} className={loading ? 'animate-spin' : undefined} />
    </Button>
  )
}

export function ToolSearch({
  value,
  change,
  placeholder,
  submit,
}: {
  value: string
  change: (value: string) => void
  placeholder: string
  submit?: () => void
}) {
  const t = useT()
  return (
    <div className="am-search">
      <Search size={16} aria-hidden />
      <input
        className={inputClass}
        type="search"
        value={value}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && value) {
            e.preventDefault()
            change('')
          }
          if (e.key === 'Enter' && submit) {
            e.preventDefault()
            submit()
          }
        }}
      />
      {submit && (
        <Button onClick={submit} disabled={!value.trim()}>
          {t('files.search')}
        </Button>
      )}
    </div>
  )
}

export function ToolEmpty({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: LucideIcon
  title: string
  hint?: string
  children?: ReactNode
}) {
  return (
    <section className="am-tool-empty">
      <span className="am-glyph">
        <Icon size={24} />
      </span>
      <p className="font-semibold">{title}</p>
      {hint && <p className="am-note am-faint">{hint}</p>}
      {children}
    </section>
  )
}
