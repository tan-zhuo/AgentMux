import { useMemo } from 'react'
import { Activity, Bot, Brain, Radio, Sparkles, SquareTerminal, Wand2, Workflow } from 'lucide-react'
import type { RightPanel } from '../store/useAppStore'
import { useT } from '../store/useI18n'

const icons = {
  detail: Bot, metrics: Activity, tmux: SquareTerminal, toolkit: Sparkles,
  broadcast: Radio, orchestrator: Workflow, memory: Brain, skills: Wand2,
}
export const tools: RightPanel[][] = [['broadcast', 'orchestrator', 'memory', 'skills'], ['detail', 'metrics', 'tmux', 'toolkit']]

export function useTools() {
  const t = useT()
  return useMemo(() => tools.map((items, i) => ({
    title: t(i ? 'tools.hosts' : 'tools.agents'),
    entries: items.map(id => ({ id, label: t(`tools.${id}`), icon: icons[id] })),
  })), [t])
}
