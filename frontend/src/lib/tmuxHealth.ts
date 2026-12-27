import type { Probe, TmuxInfo } from './types'
import type { TFunc } from './i18n'

// A failed probe does not establish absence. Older servers only report hasTmux.
export function runtimeLabel(info: TmuxInfo) {
  if (info.available) return 'control.runtimeReady'
  if (info.reason === 'missing') return 'control.runtimeMissing'
  if (info.reason === 'not_executable') return 'control.runtimeDenied'
  return 'control.runtimeFailed'
}

export function probeSummary(p: Probe, t: TFunc) {
  const info = p.tmux
  if (!info) return p.hasTmux ? p.tmuxVersion || t('control.builtin') : t('control.runtimeFailed')
  return [t(runtimeLabel(info)), info.version, info.path].filter(Boolean).join(' · ')
}
