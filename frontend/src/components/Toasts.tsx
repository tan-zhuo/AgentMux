import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { useMemo } from 'react'
import { usePresenceList } from '../lib/motion'
import { useKeyboardInset, usePhoneLayout } from '../lib/useCompact'
import { useAppStore } from '../store/useAppStore'
import { useDialogs } from '../store/useDialogs'
import { useT } from '../store/useI18n'
import './feedback.css'

const tones = {
  ok: { icon: CheckCircle2, label: 'toast.done' },
  error: { icon: XCircle, label: 'toast.failed' },
  warn: { icon: AlertTriangle, label: 'toast.warning' },
  info: { icon: Info, label: 'toast.note' },
} as const

export function Toasts() {
  const t = useT()
  const toasts = useAppStore(s => s.toasts)
  const dismiss = useAppStore(s => s.dismissToast)
  const phone = usePhoneLayout()
  const inset = useKeyboardInset()
  const editing = useDialogs(s => !!s.dialog)
  const messages = useMemo(() => {
    // A connection error stays visible above an open host editor. Routine
    // confirmations from the previous step should leave phone forms clear.
    const list = phone && editing ? toasts.filter(t => t.tone === 'error' || t.tone === 'warn') : toasts
    return list.slice(phone || editing ? -1 : -3)
  }, [phone, editing, toasts])
  const shown = usePresenceList(messages, toast => toast.id)

  if (!shown.length) return null
  return (
    <div className="am-notices" style={phone && inset ? { bottom: inset + 12 } : undefined}>
      {shown.map(({ item, exiting }) => {
        const { icon: Icon, label } = tones[item.tone]
        return (
          <div key={item.id} data-tone={item.tone} inert={exiting}
            className={'am-notice ' + (exiting ? 'animate-toast-out' : 'animate-toast-in')}>
            <Icon aria-hidden size={19} />
            <div role={item.tone === 'error' ? 'alert' : 'status'} aria-atomic="true">
              <strong>{t(label)}</strong>
              <p>{item.text}</p>
            </div>
            <button type="button" aria-label={t('toast.dismiss')}
              onMouseDown={e => e.preventDefault()} onClick={() => dismiss(item.id)}>
              <X size={16} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
