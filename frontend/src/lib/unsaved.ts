import { useAppStore } from '../store/useAppStore'
import { confirmAction } from '../store/useConfirm'
import { t } from '../store/useI18n'

/** Confirm once for all open editors before the window navigates or restarts.
 * Keep the models dirty until navigation succeeds, so a failure is harmless. */
export async function confirmLeavingEditors(): Promise<boolean> {
  const { tabs, snapshot } = useAppStore.getState()
  const dirty = tabs.filter(tab => tab.dirty)
  if (!dirty.length) return true
  return confirmAction({
    title: t('tab.unsaved.title', { n: dirty.length }),
    message: t('tab.unsaved.leave'),
    points: dirty.map(tab => {
      const host = snapshot.servers.find(s => s.id === tab.serverId)
      return [host?.name, tab.command || tab.title].filter(Boolean).join(' · ')
    }),
    confirmLabel: t('tab.closeUnsaved.discard'),
    cancelLabel: t('tab.closeUnsaved.keepEditing'),
    tone: 'warning',
  })
}
