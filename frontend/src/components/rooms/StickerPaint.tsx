import { useId, type ReactNode } from 'react'

// Each SVG is self-contained, including when multiple copies appear in a thread.
const tones = {
  ginger: ['#ffdb69', '#ff9c34', '#ee552d'],
  milk: ['#ffffff', '#fffaff', '#d6d9fb'],
  cream: ['#fffef1', '#fff5cf', '#ffd39c'],
  ears: ['#ea6a75', '#ff9a96', '#ffd4ba'],
  ruby: ['#ff98ab', '#ff506d', '#d91657'],
  gold: ['#fff38c', '#ffcd2e', '#f38712'],
  mint: ['#9affec', '#35d8cb', '#0797a8'],
  iris: ['#352331', '#392637', '#87504b'],
  violet: ['#deb5ff', '#b27af9', '#704ed6'],
  sky: ['#cffdff', '#6ad9ff', '#3b8dec'],
  metal: ['#d9ebff', '#94bcff', '#657acc'],
  rose: ['#ffcccb', '#ff96a0', '#fc547b'],
}

export const line = '#553040'
export const white = '#fff'

function paints(uid: string, fox: boolean) {
  const ref = (s: keyof typeof tones) => `url(#${uid}-${s})`
  return {
    fox, fur: ref(fox ? 'ginger' : 'milk'), paw: ref(fox ? 'cream' : 'milk'),
    accent: ref(fox ? 'mint' : 'violet'), mint: ref('mint'), violet: ref('violet'),
    ruby: ref('ruby'), gold: ref('gold'), ears: ref('ears'), iris: ref('iris'),
    cream: ref('cream'), sky: ref('sky'), metal: ref('metal'), rose: ref('rose'),
    blush: `url(#${uid}-blush)`,
  }
}

export type Paint = ReturnType<typeof paints>

function PaintDefs({ uid }: { uid: string }) {
  return <defs>
    {Object.entries(tones).map(([key, c]) =>
      <linearGradient key={key} id={uid + '-' + key} x1="24%" x2="42%" y2="100%">
        <stop stopColor={c[0]} /><stop offset=".55" stopColor={c[1]} /><stop offset="1" stopColor={c[2]} />
      </linearGradient>)}
    <radialGradient id={uid + '-blush'}>
      <stop stopColor="#ff7082" stopOpacity=".96" />
      <stop offset=".6" stopColor="#ff7b86" stopOpacity=".75" />
      <stop offset="1" stopColor="#ff8896" stopOpacity="0" />
    </radialGradient>
    <filter id={uid + '-cut'} x="-15%" y="-15%" width="130%" height="130%" colorInterpolationFilters="sRGB">
      <feMorphology in="SourceAlpha" operator="dilate" radius="2.2" result="rim" />
      <feFlood floodColor="#fff" result="color" />
      <feComposite in="color" in2="rim" operator="in" result="cutout" />
      <feMerge><feMergeNode in="cutout"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
}

export function Illustration({ fox, size, children }: {
  fox: boolean; size: number; children: (p: Paint) => ReactNode
}) {
  const uid = 'am-art-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" width={size} height={size}
    style={{ width: size, height: size, flex: 'none' }} viewBox="-5 -5 170 170">
    <PaintDefs uid={uid}/>
    <g filter={`url(#${uid}-cut)`} stroke={line} strokeWidth="3.8" strokeLinejoin="round" strokeLinecap="round">
      {children(paints(uid, fox))}
    </g>
  </svg>
}

export function Place({ children, x, y, a = 0, s = 1, flip }: {
  children: ReactNode; x: number; y: number; a?: number; s?: number; flip?: boolean
}) {
  return <g transform={`translate(${x} ${y}) rotate(${a}) scale(${flip ? -s : s} ${s})`}>{children}</g>
}

export function Heart({ p, x, y, s = 1, a = 0 }: { p: Paint; x: number; y: number; s?: number; a?: number }) {
  return <Place x={x} y={y} s={s} a={a}>
    <path d="M0 22C-8 17-25 6-25-7C-25-22-8-27 0-15C9-28 25-21 25-7C25 5 13 15 0 22Z" fill={p.ruby} stroke="#962547" strokeWidth="2.6" />
    <path d="M-18-8Q-17-15-11-14" fill="none" stroke={white} strokeWidth="4.5" opacity=".85"/>
    <ellipse cx="16" cy="-12" rx="3" ry="2.3" fill={white} opacity=".6" stroke="none"/>
  </Place>
}

export function Spark({ p, x, y, s = 1, a = 0, star }: {
  p: Paint; x: number; y: number; s?: number; a?: number; star?: boolean
}) {
  return <Place x={x} y={y} s={s} a={a}>
    <path d={star ? 'M0-14L4-5 14-4 7 3 9 12 0 8 -9 12 -7 3 -14-4 -4-5Z'
      : 'M0-15Q1-2 12 0Q2 1 0 15Q-1 2-12 0Q-1-2 0-15Z'} fill={p.gold} stroke="#b9601d" strokeWidth="2.6" />
    <path d="M-1-5L-2-2" stroke={white} strokeWidth="2.4" />
  </Place>
}

export function Paw({ p, x, y, a, s, flip, pads }: {
  p: Paint; x: number; y: number; a?: number; s?: number; flip?: boolean; pads?: boolean
}) {
  return <Place x={x} y={y} s={s} a={a} flip={flip}>
    <path d="M-11 4C-15-2-11-10-7-10Q-3-14 2-11Q8-12 10-7C16 3 9 12 0 12Q-8 12-11 4Z" fill={p.paw}/>
    {pads ? <g fill={p.rose} stroke="none">
      <ellipse cy="4" rx="5.8" ry="4.6"/>
      <ellipse cy="-6" rx="2.1" ry="2.8"/>
      <ellipse cx="-6" cy="-3" rx="2.2" ry="2.8"/>
      <ellipse cx="6" cy="-3" rx="2.2" ry="2.8"/>
    </g> : <path d="M-5-10L-4-7M1-10L2-7" fill="none" strokeWidth="1.6" opacity=".56"/>}
  </Place>
}
