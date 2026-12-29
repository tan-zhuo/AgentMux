// Chat drafts hold File references in memory. Read bytes only for a local
// thumbnail, an explicit conversion to code or when the sender clicks Send.
export const maxChatFiles = 6
export const maxChatBytes = 12 * 1024 * 1024

export function validateFiles(files: File[]) {
  if (!files.length) return 'missing'
  if (files.length > maxChatFiles) return 'count'
  let total = 0
  for (const file of files) {
    if (!file.size) return 'empty'
    const name = file.name.normalize('NFKC')
    const base = name.split('.', 1)[0].trim()
    if (!name || name.trim() !== name || /[<>:"/\\|?*\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\.$/u.test(name) ||
        /^(?:con|conin\$|conout\$|prn|aux|nul|com\d|lpt\d)$/i.test(base) ||
        new TextEncoder().encode(file.name).length > 240) return 'filename'
    total += file.size
  }
  if (total > maxChatBytes) return 'size'
}

export function hasFileTransfer(data: DataTransfer) {
  return data.files?.length > 0 || Array.from(data.types ?? []).includes('Files') ||
    Array.from(data.items ?? []).some(item => item.kind === 'file')
}

export function transferFiles(data: DataTransfer) {
  const items = Array.from(data.items ?? []).filter(item => item.kind === 'file')
  if (items.some(item => item.webkitGetAsEntry?.()?.isDirectory)) return []
  const files = data.files?.length ? Array.from(data.files) : items.map(item => item.getAsFile())
  if (files.some(file => !file) || files.length < items.length) return []
  return (files as File[]).map((file, i) => {
    if (file.name) return file
    const ext = /^image\/(png|jpeg|gif|webp)$/i.exec(file.type)?.[1] || 'bin'
    return new File([file], 'clipboard-' + (i + 1) + '.' + ext, { type: file.type })
  })
}

export function encodeChatFile(file: File) {
  return new Promise<{ name: string; data: string }>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reader.onabort = () => reject(new Error('read'))
    reader.onload = () => {
      const result = String(reader.result)
      const data = result.slice(result.indexOf(',') + 1)
      if (data.length !== 4 * Math.ceil(file.size / 3)) return reject(new Error('read'))
      resolve({ name:file.name, data })
    }
    reader.readAsDataURL(file)
  })
}

export function codeFile(file: File) {
  return file.size <= 16_000 && (file.type.startsWith('text/') ||
    /\.(?:txt|md|log|json|jsonl|toml|xml|html?|ya?ml|css|scss|ini|csv|diff|patch|sql|[cm]?[jt]sx?|vue|svelte|java|py|go|c|cpp|h|rs|rb|sh|bash|kt|swift|dart|cs|php|lua|r)$/i.test(file.name))
}

export async function fileText(file: File) {
  const text = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()).replace(/\r\n?/g, '\n')
  if (!text.trim() || /[^\P{Cc}\t\n]/u.test(text)) throw new Error('binary')
  return text
}
