import { useMemo } from 'react'
import { Activity, Bot, Brain, Radio, Sparkles, SquareTerminal, Wand2, Workflow } from 'lucide-react'
import type { RightPanel } from '../store/useAppStore'
import { useT } from '../store/useI18n'

const icons = {
  detail: Bot, metrics: Activity, tmux: SquareTerminal, toolkit: Sparkles,
  broadcast: Radio, orchestrator: Workflow, memory: Brain, skills: Wand2,
}
export const hostTools: RightPanel[] = ['detail', 'metrics', 'tmux', 'toolkit']
export const agentTools: RightPanel[] = ['broadcast', 'orchestrator', 'memory', 'skills']

export function useTools(first: 'agents' | 'hosts' = 'agents') {
  const t = useT()
  return useMemo(() => {
    const order: ('hosts' | 'agents')[] = first === 'hosts' ? ['hosts', 'agents'] : ['agents', 'hosts']
    return order.map(group => ({
      title: t(`tools.${group}`),
      entries: (group === 'hosts' ? hostTools : agentTools).map(id => ({ id, label: t(`tools.${id}`), icon: icons[id] })),
    }))
  }, [t, first])
}
