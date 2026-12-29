import { createContext } from 'react'

export interface MemberRef {
  kind: 'workspace' | 'chat' | 'assistant' | 'cloud'
  id: string
  name: string
  origin?: DOMRect
}

// Scope identity to the current group. Historical labels are for display only.
export const MemberProfile = createContext<((member: MemberRef) => void) | null>(null)
