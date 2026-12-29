import { useEffect, useState } from 'react'
import { call, on } from './api'

export type LibraryScope = {
  scope: 'company' | 'project' | 'department'
  scopeId: string
}

export interface LibraryFile extends LibraryScope {
  id: string
  name: string
  model: string
  enabled: boolean
  version: number
  chunks: number
  chars: number
  createdAt: number
}

export interface LibraryHit extends LibraryScope {
  id: string
  name: string
  location: string
  text: string
  number: number
  version: number
  score: number
}

export type LibraryResults = { hits: LibraryHit[]; semantic: boolean }

export const maxUploadBytes = 12 * 1024 * 1024
export const maxUploadCount = 20
export const libraryExtensions = [
  'txt md markdown rst log csv tsv json jsonl ndjson yaml yml toml ini conf sql xml html htm',
  'go py java js jsx ts tsx vue css c h cpp hpp cs rs rb php sh bash swift kt kts lua proto',
  'pdf docx xlsx pptx odt ods odp png jpg jpeg',
].join(' ').split(' ')

function encoded(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const fail = () => reject(new Error('knowledge: read_failed'))
    reader.onerror = fail
    reader.onabort = fail
    reader.onload = () => {
      const content = reader.result
      if (typeof content === 'string' && content.includes(',')) resolve(content.slice(content.indexOf(',') + 1))
      else fail()
    }
    reader.readAsDataURL(file)
  })
}

type FileReference = Pick<LibraryFile, 'scope' | 'scopeId' | 'id' | 'version'>

function reference({ scope, scopeId, id, version }: FileReference) {
  return { scope, scopeId, id, version }
}

export const libraryFiles = {
  list: (scope: LibraryScope) =>
    call<LibraryFile[]>('OrchService', 'KnowledgeList', scope),
  async upload(scope: LibraryScope, file: File, semantic: boolean, onRead: () => void) {
    if (!file.size) throw new Error('knowledge: no_text')
    if (file.size > maxUploadBytes) throw new Error('knowledge: too_large')
    const data = await encoded(file)
    onRead()
    return call<LibraryFile>('OrchService', 'KnowledgeImport', { ...scope, name: file.name, data, semantic })
  },
  enable: (file: LibraryFile, enabled: boolean) =>
    call<LibraryFile>('OrchService', 'KnowledgeEnable', { ...reference(file), enabled }),
  remove: (file: LibraryFile) =>
    call<void>('OrchService', 'KnowledgeDelete', reference(file)),
  reindex: (file: LibraryFile) =>
    call<LibraryFile>('OrchService', 'KnowledgeReindex', reference(file)),
  preview: (file: FileReference, offset: number) =>
    call<LibraryHit[]>('OrchService', 'KnowledgePreview', { ...reference(file), offset }),
  search: (scope: LibraryScope, query: string) =>
    call<LibraryResults>('OrchService', 'KnowledgeSearch', { ...scope, query }),
  forAgent: (agentId: string, query: string) =>
    call<LibraryResults>('OrchService', 'KnowledgeForAgent', { agentId, query }),
}

export function useLibraryInvalidation() {
  const [revision, invalidate] = useState(0)
  useEffect(() => {
    const refresh = () => invalidate(v => v + 1)
    const off = on<string>('rooms:changed', room => { if (!room) refresh() })
    window.addEventListener('agentmux:stream-resumed', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      off()
      window.removeEventListener('agentmux:stream-resumed', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return [revision, () => invalidate(v => v + 1)] as const
}
