import type { TFunc } from '../../lib/i18n'
import { isDesktopKind, type Server as Host } from '../../lib/types'

export function phoneAddress(s: Host, t: TFunc) {
  if (s.kind === 'local') return t('tree.thisComputer')
  if (s.kind === 'localwin') return t('tree.thisComputerWin')
  const host = s.host.includes(':') && !s.host.startsWith('[') ? '[' + s.host + ']' : s.host
  const user = s.username && !isDesktopKind(s.kind) ? s.username + '@' : ''
  return user + host + (s.port && (s.port !== 22 || isDesktopKind(s.kind)) ? ':' + s.port : '')
}
