import type { Tab } from '../store/useAppStore'

type Destination = Pick<Tab, 'kind' | 'serverId' | 'workspaceId' | 'agentId' | 'tmuxSession' | 'command'>

// A command includes the working directory, a desktop includes its protocol
// and port, and an editor includes its path. Each names a distinct destination.
export function matchesTab(tab: Tab, next: Destination) {
  if (next.kind === 'shell' || tab.status === 'closed' || tab.kind !== next.kind) return false
  if (tab.serverId !== next.serverId || tab.workspaceId !== next.workspaceId ||
    tab.agentId !== next.agentId || tab.tmuxSession !== next.tmuxSession) return false
  return !['editor', 'command', 'desktop'].includes(next.kind) || tab.command === next.command
}
