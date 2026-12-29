import { useLayoutEffect, type RefObject } from 'react'

// The roster may unmount when its card opens. In that case keep the original
// click position. For a persistent avatar, follow it on window resize.
export function useProfilePosition(ref: RefObject<HTMLElement | null>, anchor?: HTMLElement | DOMRect | null) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || anchor === undefined) return
    const origin = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor
    const place = () => {
      const r = anchor instanceof HTMLElement && anchor.isConnected ? anchor.getBoundingClientRect() : origin
      const w = el.offsetWidth, h = el.offsetHeight
      const gap = 10
      const right = r && r.right + w + 2*gap <= innerWidth
      const compact = innerWidth < 620
      const x = !r || compact ? (innerWidth-w)/2 : right ? r.right+gap : r.left-w-gap
      const y = compact ? innerHeight-h-gap : r ? r.top : (innerHeight-h)/2
      el.style.left = Math.max(gap,Math.min(x,innerWidth-w-gap))+'px'
      el.style.top = Math.max(gap,Math.min(y,innerHeight-h-gap))+'px'
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(el)
    window.addEventListener('resize',place)
    return () => { resize.disconnect(); window.removeEventListener('resize',place) }
  }, [ref,anchor])
}
