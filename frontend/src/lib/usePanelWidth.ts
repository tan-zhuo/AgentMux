import { useState } from 'react'

/** Keep the user's preferred size separate from the temporary viewport limit.
 * A reset restores the responsive default, including on the next launch. */
export function usePanelWidth(name: string, min: number, max: number, defaultWidth: number) {
  const key = 'agentmux.width.' + name
  const [preferred, setPreferred] = useState<number | null>(() => {
    try {
      const n = Number(localStorage.getItem(key))
      if (Number.isInteger(n) && n >= min) return n
    } catch { /* Private webview without storage. */ }
    return null
  })
  const [preview, setPreview] = useState<number | null>(null)
  function save(n: number | null) {
    setPreview(null)
    setPreferred(n)
    try {
      if (n === null) localStorage.removeItem(key)
      else localStorage.setItem(key, String(n))
    } catch { /* Use the in-memory choice for this session. */ }
  }
  return {
    value: Math.max(min, Math.min(max, preview ?? preferred ?? defaultWidth)),
    min, max, resetTo: defaultWidth,
    onChange: setPreview,
    onCancel: () => setPreview(null),
    onCommit: save,
    onReset: () => save(null),
  }
}
