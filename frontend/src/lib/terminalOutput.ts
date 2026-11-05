/** Batch terminal output without discarding bytes or growing an idle queue.
 * Hidden panes flush less often; reaching the byte budget flushes immediately.
 */
export function createTerminalOutput(
  write: (data: Uint8Array) => void,
  visible: () => boolean,
  schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = setTimeout,
  cancel: (id: ReturnType<typeof setTimeout>) => void = clearTimeout,
) {
  const budget = 256 * 1024
  let chunks: Uint8Array[] = []
  let bytes = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    if (timer !== undefined) cancel(timer)
    timer = undefined
    if (!bytes) return
    const data = new Uint8Array(bytes)
    let at = 0
    for (const chunk of chunks) { data.set(chunk, at); at += chunk.length }
    chunks = []
    bytes = 0
    write(data)
  }
  return {
    push(data: Uint8Array) {
      // Split large bursts so this queue never holds more than the budget.
      for (let at = 0; at < data.length;) {
        const end = Math.min(data.length, at + budget - bytes)
        chunks.push(data.subarray(at, end))
        bytes += end - at
        at = end
        if (bytes >= budget) flush()
      }
      if (bytes && timer === undefined) timer = schedule(flush, visible() ? 16 : 250)
    },
    flush,
    discard() {
      if (timer !== undefined) cancel(timer)
      timer = undefined
      chunks = []
      bytes = 0
    },
  }
}
