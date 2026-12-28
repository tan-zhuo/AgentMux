import { Head } from './StickerFaces'
import { Illustration, Paw, type Paint } from './StickerPaint'
import { Gesture } from './StickerGestures'

// [horizontal offset, vertical offset, tilt] for the head in each pose.
const poses = [
  [-7, -1, -7], [-4, 0, -3], [0, -2, 8], [0, 7, -7],
  [0, 0, 0], [0, 0, 12], [0, 3, 0], [-7, 3, -14],
  [0, -4, -5], [-4, 14, -15], [0, -4, 4], [-9, 0, -10],
  [0, 6, 0], [3, -2, 10], [0, -1, 0], [-9, -1, -7],
]

function Body({ p, pose }: { p: Paint; pose: number }) {
  const left = [1, 2, 8, 12, 14, 16].includes(pose)
  const seated = [6, 7, 11, 15].includes(pose)
  return <>
    <g transform={left ? 'translate(160 0) scale(-1 1)' : undefined}>
      {p.fox ? <>
        <path d="M97 134C116 107 126 120 139 94C151 110 147 150 101 140Z" fill={p.fur}/>
        <path d="M123 114Q136 106 139 97Q149 112 138 128L133 122L125 125L128 117Z" fill={p.cream} stroke="none"/>
      </> : <path d="M104 123Q103 112 111 112Q117 100 124 108Q137 105 136 115Q145 122 137 129Q138 139 127 138Q116 148 110 139Z" fill={p.fur}/>}
    </g>
    {pose === 14 && <path d="M62 101Q34 90 12 107L27 112L22 123Q38 114 65 116Z" fill={p.accent}/>}
    <path d="M55 97C42 110 44 133 59 140Q80 150 100 140C117 134 119 112 104 96Z" fill={p.fur}/>
    <ellipse cx="80" cy="124" rx="20" ry="17" fill={p.paw} stroke="none"/>
    {pose !== 10 && <>
      <Paw p={p} x={pose === 14 ? 38 : 56} y={pose === 14 ? 122 : seated ? 135 : 139} s={seated ? 1.28 : 1} a={-52} pads={seated}/>
      <Paw p={p} x={pose === 14 ? 89 : 104} y={pose === 14 ? 135 : seated ? 135 : 139} s={seated ? 1.28 : 1} a={49} pads={seated}/>
    </>}
    <path d="M49 101Q85 113 111 100L105 112L80 124L54 114Z" fill={p.accent} strokeWidth="2.8"/>
    <circle cx="80" cy="116" r="5.3" fill={p.gold} strokeWidth="2"/>
    <circle cx="79" cy="115" r="1.6" fill="#fff" stroke="none"/>
  </>
}

export function Sticker({ id, size = 96 }: { id: string; size?: number }) {
  const match = /^(fox|bun)-(0[1-9]|1[0-6])$/.exec(id)
  if (!match) return null
  const pose = Number(match[2])
  const [x, y, angle] = poses[pose - 1]
  return <Illustration fox={match[1] === 'fox'} size={size}>
    {p => <>
      <Body p={p} pose={pose}/>
      <g transform={`translate(${x} ${y}) rotate(${angle} 80 75)`}>
        <Head p={p} pose={pose}/>
      </g>
      <Gesture p={p} pose={pose}/>
    </>}
  </Illustration>
}
