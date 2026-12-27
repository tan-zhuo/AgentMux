import { RefreshCw, ServerCrash } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import { Button } from './ui'

/** The onboarding flow is only appropriate after a successful, empty snapshot. */
export function LoadFailure({ error }: { error: string }) {
  const t = useT()
  const retry = useAppStore(s => s.loadAll)
  return (
    <div className="am-load-failure" role="alert">
      <div>
        <ServerCrash size={28} className="mb-4 text-accent" />
        <h2 className="text-lg font-semibold">{t('common.loadFailed')}</h2>
        <p className="my-2 text-sm text-ink-300">{t('common.loadHint')}</p>
        <code className="mb-5 block max-h-32 select-text overflow-y-auto rounded-lg bg-ink-900 p-3 text-xs text-ink-200">{error}</code>
        <Button variant="primary" onClick={() => void retry()}><RefreshCw size={16} />{t('common.retry')}</Button>
      </div>
    </div>
  )
}
