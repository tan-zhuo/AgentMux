import { useLayoutEffect, useRef, useState } from 'react'
import type { Hit } from '../../lib/globalIndex'
import { located, useLocationRequest } from '../useSearchNavigation'

export function useLibraryLocation(kind: 'memory' | 'skill', reset: () => void) {
  const pending = useLocationRequest(s => s.pending?.kind === kind ? s.pending : undefined)
  const [target, setTarget] = useState<Hit>()
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!pending || pending !== useLocationRequest.getState().pending) return
    // The terminal inspector can stay mounted beneath the destination tool.
    // It must keep its own filter, and must not consume a page's search hit.
    if (!root.current?.closest('.d-tool-content')) return
    reset()
    setTarget(pending)
    located()
  }, [pending, reset])
  return {root, target, clear: () => setTarget(undefined)}
}

export function useLibraryDisclosure(target?: Hit) {
  const [open, setOpen] = useState(!!target)
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!target) return
    setOpen(true)
    button.current?.focus({preventScroll:true})
    button.current?.scrollIntoView({block:'center'})
  }, [target])
  return {open, setOpen, button}
}
