// xterm measures W for the PTY grid and compensates for other glyphs.
// Choose the family before opening the terminal. CSS tracking or scaling only
// the DOM rows would move the caret, hit testing and selections off that grid.
export const defaultType = {size:13, line:1, native:false}
export type TerminalType = typeof defaultType
export const lineChoices = [1,1.1,1.25]
export const minSize = 10, maxSize = 24
const system = "Menlo, 'SF Mono', Monaco, 'Cascadia Mono', Consolas, 'Liberation Mono', 'DejaVu Sans Mono', monospace"
const mixed = "'Noto Sans Mono CJK SC', 'Noto Sans Mono CJK TC', 'Noto Sans Mono CJK JP', 'Sarasa Mono SC', " + system

export function validType(value:unknown):TerminalType {
  if(!value || typeof value!=='object') return defaultType
  const {size,line,native}=value as Partial<TerminalType>
  return {
    size: typeof size==='number' && Number.isInteger(size) ? Math.max(minSize,Math.min(maxSize,size)) : defaultType.size,
    line: typeof line==='number' && lineChoices.includes(line) ? line : defaultType.line,
    native:native===true,
  }
}
export function terminalOptions(value:TerminalType) {
  return {fontSize:value.size,lineHeight:value.line,letterSpacing:0,fontFamily:value.native?system:mixed}
}
