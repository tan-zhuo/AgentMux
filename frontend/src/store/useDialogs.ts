import { create } from 'zustand'
import type { Agent, Project, Server, Skill, Workspace } from '../lib/types'

export type Dialog =
  | { kind: 'server'; server?: Server; initialKind?: 'local'; onSaved?: (server: Server) => void }
  | { kind: 'project'; project?: Project; onSaved?: (project: Project) => void }
  | { kind: 'workspace'; workspace?: Workspace; projectId?: string; serverId?: string; onSaved?: (workspace: Workspace) => void }
  | { kind: 'agent'; agent?: Agent; workspaceId?: string; presetCommand?: string }
  | { kind: 'skill'; skill?: Skill }
  | { kind: 'skillHistory'; skill: Skill }
  /** Asks what to put in a new terminal pane. */
  | { kind: 'split' }
  /** Carries this installation to another machine, or brings one in. */
  | { kind: 'transfer'; mode: 'export' | 'import' }
  /** Asks which of a host's desktops to open. */
  | { kind: 'desktop'; server: Server }
  | null

interface DialogState {
  dialog: Dialog
  open: (d: NonNullable<Dialog>) => void
  close: () => void
}

export const useDialogs = create<DialogState>((set) => ({
  dialog: null,
  open: (dialog) => set({ dialog }),
  close: () => set({ dialog: null }),
}))
