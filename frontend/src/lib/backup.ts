export interface Archive {
  name: string
  createdAt: number
  bytes: number
}

export interface BackupPlan {
  recipient: string
  enabled: boolean
  intervalHours: number
  keep: number
}

export interface BackupStatus extends BackupPlan {
  mode: 'server' | 'desktop' | 'android'
  configured: boolean
  directory: string
  external: boolean
  running: boolean
  lastSuccess: number
  lastAttempt: number
  nextRun: number
  error: string
  files?: Archive[] | null
}

export interface RecoveryKey {
  recipient: string
  identity: string
}

export const intervals = [1, 6, 12, 24, 168]

export function validPlan(hours: number, keep: string) {
  return intervals.includes(hours) && /^[1-9]\d{0,2}$/.test(keep) && Number(keep) <= 100
}

export function validArchive(name: string) {
  return /^amx-[0-9a-f]{32}-[0-9]{13}-[0-9a-f]{16}\.age$/.test(name)
}

// Only interpolate a managed filename, never a user-entered path or secret.
// KEY and NEW_DIR stand for files/directories on the recovery machine.
export function recoveryCommands(name?: string) {
  const file = name && validArchive(name) ? name : 'FILE'
  const args = ' --file ' + file + ' --key-file KEY'
  return ['agentmux --backup verify' + args, 'agentmux --backup restore' + args + ' --dest NEW_DIR']
}

export const maxInMemory = 128 * 1024 * 1024

// A read may stop early if retention removes the file while it is being
// downloaded. Never pass an incomplete blob to the browser save dialog.
export async function readArchive(
  file: Archive,
  read: (name: string, offset: number) => Promise<string>,
  output: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>,
  progress: (value: number) => void,
  signal: AbortSignal,
) {
  if (!validArchive(file.name) || file.bytes <= 0 || !Number.isSafeInteger(file.bytes)) {
    throw new Error('backup: invalid')
  }
  for (let offset = 0; offset < file.bytes;) {
    signal.throwIfAborted()
    const raw = atob(await read(file.name, offset))
    signal.throwIfAborted()
    if (raw.length === 0 || raw.length > 512 * 1024 || offset + raw.length > file.bytes) {
      throw new Error('backup: missing')
    }
    const chunk = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) chunk[i] = raw.charCodeAt(i)
    await output(chunk)
    offset += raw.length
    progress(Math.floor(100 * offset / file.bytes))
  }
  signal.throwIfAborted()
}
