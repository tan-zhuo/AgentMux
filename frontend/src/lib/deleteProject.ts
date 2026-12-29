import { call, errText } from './api'
import type { Project } from './types'
import { useAppStore } from '../store/useAppStore'
import { confirmAction } from '../store/useConfirm'
import { t } from '../store/useI18n'

interface Impact {
  id: string
  name: string
  revision: string
  workspaces: number
  agents: number
  archived: number
  memories: number
  files: number
  documents: number
  groups: number
  running: number
  queued: number
}

let deleting = false

// Every entry point uses the same server-side impact check. Never retry a
// destructive request or fall back to an unchecked delete on an older core.
export async function deleteProject(project: Project): Promise<boolean> {
  if (deleting) return false
  deleting = true
  const { refreshSnapshot, toast } = useAppStore.getState()
  try {
    const preview = await call<Impact>('TreeService', 'ProjectDeletePreview', project.id)
    if (!preview?.revision || preview.id !== project.id || preview.name !== project.name) {
      throw new Error('project_delete_changed')
    }
    const { workspaces, agents, archived, files, documents, memories, groups, running, queued } = preview
    const points = [
      t('confirm.deleteProject.resources', { workspaces, agents, archived }),
      t('confirm.deleteProject.library', { memories, files, documents }),
    ]
    if (groups) points.push(t('confirm.deleteProject.groups', { groups }))
    if (running || queued) points.push(t('confirm.deleteProject.work', { running, queued }))
    if (!await confirmAction({
      title: t('confirm.deleteProject.title', { name: preview.name }),
      message: t('confirm.deleteProject.message'),
      points,
      reassurance: t('confirm.deleteProject.reassurance'),
      confirmLabel: t('tree.deleteProject'),
      tone: 'danger',
    })) return false

    await call<void>('TreeService', 'DeleteProjectChecked', preview.id, preview.revision)
    await refreshSnapshot()
    if (useAppStore.getState().snapshot.projects.some(p => p.id === preview.id)) return false
    toast('ok', t('toast.removed', { name: preview.name }))
    return true
  } catch (e) {
    const message = errText(e)
    toast('error', message?.includes('project_delete_changed') ? t('confirm.deleteProject.changed') : message || t('common.loadFailed'))
    // Reconcile with another client's changes or a lost response without
    // automatically accepting the newly observed impact.
    await refreshSnapshot()
    return false
  } finally {
    deleting = false
  }
}
