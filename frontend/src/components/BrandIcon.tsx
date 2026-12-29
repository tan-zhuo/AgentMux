import { Plug, type LucideIcon } from 'lucide-react'
import type { ComponentProps } from 'react'
import { brandId, monochrome } from '../lib/brands'
import './brandIcon.css'

const marks = import.meta.glob<string>('../assets/brands/*.svg', {
  eager: true, query: '?url', import: 'default',
})

interface BrandProps {
  brand?: string | null
  size?: number
  fallback?: LucideIcon | null
}

// Decorative only. Keep the readable provider name in the surrounding control.
export function BrandIcon({ brand, size = 18, className, fallback: Fallback = Plug }: BrandProps & { className?: string }) {
  const id = brandId(brand)
  const src = id && marks[`../assets/brands/${id}.svg`]
  const classes = className ? 'am-brand ' + className : 'am-brand'
  if (!src) return Fallback ? <Fallback aria-hidden className={classes} size={size}/> : null
  return <img className={classes} data-brand={id} data-mono={monochrome.has(id) || undefined}
    src={src} alt="" aria-hidden draggable={false} width={size} height={size}/>
}

type BrandSelectProps = Omit<ComponentProps<'select'>, 'size'> & BrandProps

// Native selects preserve keyboard navigation, form semantics and mobile pickers.
export function BrandSelect({ brand, size = 16, fallback, style, ...props }: BrandSelectProps) {
  const visible = fallback !== null || !!brandId(brand)
  return <span className="am-brand-select">
    <BrandIcon brand={brand} size={size} fallback={fallback}/>
    <select {...props} style={{ width: '100%', ...(visible && { paddingInlineStart: size + 22 }), ...style }}/>
  </span>
}
