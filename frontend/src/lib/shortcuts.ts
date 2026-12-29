type Key = Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key' | 'code' | 'isComposing' | 'defaultPrevented'>

// Resolve these before xterm translates them into control bytes. Leave
// Ctrl+B available as the tmux prefix and AltGr combinations for typing.
export function desktopShortcut(e: Key, terminal: boolean) {
  if (e.isComposing || e.defaultPrevented || !(e.metaKey || e.ctrlKey)) return
  if (e.altKey) {
    if (e.shiftKey) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') return 'next'
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') return 'previous'
    return
  }
  if (e.key === ',' && !e.shiftKey) return 'settings'
  if (e.key.toLowerCase() === 'k' && !e.shiftKey) return 'palette'
  if (e.key.toLowerCase() === 'b') {
    if (terminal && !e.metaKey && !e.shiftKey) return
    return 'tree'
  }
  if (e.key === '\\' || e.key === '|' || e.code === 'Backslash') return e.shiftKey ? 'closePane' : 'split'
  if (e.shiftKey && e.key === 'Enter') return 'zoom'
}
