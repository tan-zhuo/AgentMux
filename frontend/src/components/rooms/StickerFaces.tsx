import { line, Place, Spark, white, type Paint } from './StickerPaint'

function Fox({ p, pose }: { p: Paint; pose: number }) {
  // Cheek fur and ears form one silhouette. The two dark ear tips are
  // asymmetric when the character is concentrating or feeling down.
  return <>
    {[false, true].map(left => <g key={String(left)} transform={left ? 'translate(160 0) scale(-1 1)' : undefined}>
      <g transform={`rotate(${pose === 7 || pose === 13 ? -23 : pose === 10 ? -15 : 0} 45 48)`}>
        <path d="M32 57C28 47 27 24 31 17C33 12 38 13 42 15C55 20 64 30 68 40L47 62Z" fill={p.fur}/>
        <path d="M29 34Q29 8 41 15L50 21Q45 20 42 24L38 22L36 28Z" fill="#673449" stroke="none"/>
        <path d="M36 48Q33 33 37 26Q51 29 57 42L39 54Z" fill={p.ears} stroke="#b24a3c" strokeWidth="2.3"/>
        <path d="M35 49L37 40L43 44L43 36Q53 43 54 49Z" fill={p.cream} stroke="none"/>
      </g>
    </g>)}
    <path d="M33 57C38 41 56 31 71 31L65 24Q79 22 87 30L95 27L94 34C117 41 128 54 128 74L136 81L129 85L132 92Q110 111 80 111Q50 111 28 92L31 85L24 81L32 74Z" fill={p.fur}/>
    <path d="M26 81L36 72L35 78Q51 71 66 78Q80 71 94 78Q108 71 125 78L124 72L134 81L127 84L130 92Q107 109 80 109Q53 109 30 92L33 84Z" fill={p.cream} stroke="none"/>
    <path d="M49 48Q55 42 64 40M71 38H74" fill="none" stroke="#fff6c6" strokeWidth="4.5" opacity=".66"/>
    <path d="M56 55L60 53M100 53L104 55" fill="none" stroke={p.cream} strokeWidth="4.6"/>
  </>
}

function Bunny({ p, pose }: { p: Paint; pose: number }) {
  return <>
    {[false, true].map((left, i) => <g key={i} transform={left ? 'translate(160 0) scale(-1 1)' : undefined}>
      <g transform={`rotate(${pose === 4 ? 19 : pose === 8 && left ? 35 : pose === 14 ? (left ? 4 : 22) : 0} 46 56)`}>
        <path d="M59 39C31 14 12 51 12 76C12 97 34 102 42 81Q57 57 59 39Z" fill={p.fur}/>
        <path d="M44 43C27 34 12 87 25 86Q36 86 45 54Z" fill={p.ears} stroke="none"/>
        <path d="M21 59Q24 46 32 41" stroke={white} strokeWidth="4.2" fill="none"/>
      </g>
    </g>)}
    <path d="M31 71Q35 43 59 34Q69 30 75 30L70 24Q78 22 86 29L94 26L93 32C112 34 128 50 129 71C144 112 99 113 80 113C61 113 16 112 31 71Z" fill={p.fur}/>
    <path d="M42 66Q48 42 69 40" fill="none" stroke={white} strokeWidth="6" opacity=".92"/>
    <path d="M37 81Q47 103 80 104Q113 103 123 81Q136 106 80 108Q26 107 37 81" fill="#fff" stroke="none" opacity=".68"/>
    <Place x={112} y={43} a={14}>
      <path d="M-4-5C-3-13 5-12 5-5C12-7 14 1 7 3C12 11 1 12 0 7C-5 14-11 8-7 3C-16 2-11-7-4-5Z" fill={p.rose} stroke="#b03f70" strokeWidth="2"/>
      <circle r="4.3" fill={p.gold} stroke="#aa5530" strokeWidth="1.5"/>
    </Place>
  </>
}

function Eye({ p, pose, right }: { p: Paint; pose: number; right: boolean }) {
  const wink = (pose === 1 || pose === 12) && !right
  if (wink || pose === 5 || pose === 6) {
    return <path d="M-7-6L6 0L-7 5" strokeWidth="4" fill="none"/>
  }
  if ([3, 4, 10, 11, 13].includes(pose)) {
    const happy = pose === 3 || pose === 4
    return <path d={happy ? 'M-8 2Q0-10 7 2' : 'M-8-1Q-1 6 7 0M-6 1L-9 3'} strokeWidth="3.8" fill="none"/>
  }
  if (pose === 8) return <><ellipse rx="4.2" ry="5.2" fill={line} stroke="none"/><circle cx="-1" cy="-2" r="1.4" fill={white} stroke="none"/></>
  const big = pose === 7 || pose === 15
  return <>
    {pose === 7 && <path d="M-7-12Q1-13 5-17" strokeWidth="3.1" fill="none"/>}
    {[2, 9, 14].includes(pose) && <path d="M-7-10L6-7" strokeWidth="3.3" fill="none"/>}
    <ellipse rx={big ? 11.6 : 7.4} ry={big ? 12.2 : 9.1} fill={p.iris} stroke="#402639" strokeWidth="1.8"/>
    {pose === 15 ? <Spark p={p} x={0} y={0} s={.76} star a={7}/> : <>
      <path d={big ? 'M-8 5Q-3 13 7 7Q0 4-8 5' : 'M-4 5Q1 9 4 5Q0 3-4 5'} fill="#ffc477" opacity=".75" stroke="none"/>
      <g fill={white} stroke="none">
        <circle cx={right ? 2 : -2} cy="-3.6" r={big ? 4.7 : 2.9}/>
        <circle cx={right ? -4 : 4} cy="2.3" r={big ? 2.1 : 1.25}/>
      </g>
    </>}
    {pose === 7 && <g>
      <path d="M-11 5Q-4 2 5 6Q10 8 10 5Q8 12 2 12C2 21 1 29-5 26C-11 24-7 17-7 11Q-11 10-11 5Z" fill={p.sky} stroke="#4c80a4" strokeWidth="1.9"/>
      <path d="M-5 9L-4 16" stroke={white} strokeWidth="3" fill="none"/>
    </g>}
  </>
}

function Mouth({ p, pose }: { p: Paint; pose: number }) {
  if (pose === 8 || pose === 15) {
    return <ellipse cx="80" cy="88" rx="5.5" ry={pose === 15 ? 7 : 5} fill="#cd5365" strokeWidth="2.8"/>
  }
  if (pose === 7) return <path d="M72 91Q76 85 80 89Q84 85 88 91" strokeWidth="3.2" fill="none"/>
  if (pose === 10 || pose === 11) {
    return <path d="M75 84Q87 81 81 87Q86 90 76 90" fill="#ff99aa" strokeWidth="2.5"/>
  }
  if (pose === 13 || pose === 2 || pose === 3 || pose === 9) {
    return <path d={pose === 9 ? 'M74 87L85 87' : 'M70 83Q75 91 80 83Q85 91 90 83'} strokeWidth="3.1" fill="none"/>
  }
  const laughing = pose === 6
  return <Place x={80} y={83} s={laughing ? 1.32 : [5, 14, 4].includes(pose) ? 1.06 : .84}>
    <path d="M-14 0Q-1 4 14 0Q13 17 0 17Q-12 17-14 0Z" fill="#83273d" strokeWidth="3"/>
    <path d="M-9 9Q1 4 9 10Q0 21-9 9" fill={p.rose} stroke="none"/>
    {p.fox ? <path d="M-10 2L-4 3L-6 7Z" fill={white} stroke="none"/> :
      <path d="M-4 3H4V6Q1 9-4 6Z" fill={white} stroke="none"/>}
  </Place>
}

export function Head({ p, pose }: { p: Paint; pose: number }) {
  const y = pose === 13 ? 74 : 68
  return <>
    {p.fox ? <Fox p={p} pose={pose}/> : <Bunny p={p} pose={pose}/>}
    <g transform={`translate(0 ${y - 68})`}>
      {[false, true].map(right => <g key={String(right)}>
        <Place x={right ? 115 : 45} y={81} flip={right}>
          <ellipse rx="14" ry="8.5" fill={p.blush} stroke="none"/>
          <path d="M-5-1L-6 2M0-2L-1 1M5-2L4 1" stroke="#c43f61" strokeWidth="1.5" fill="none" opacity=".68"/>
        </Place>
        <Place x={right ? 100 : 60} y={68} flip={right}>
          <Eye p={p} pose={pose} right={right}/>
        </Place>
      </g>)}
      {pose === 9 && <g stroke="#314561" strokeWidth="3" fill="#caf4ff" fillOpacity=".21">
        <rect x="43" y="55" width="32" height="25" rx="9"/>
        <rect x="85" y="55" width="32" height="25" rx="9"/>
        <path d="M75 65Q80 61 85 65M36 61L43 64M124 61L117 64" fill="none"/>
        <path d="M48 64L52 60M90 64L94 60" stroke={white} strokeWidth="2.5"/>
      </g>}
      {p.fox ? <g>
        <path d="M74 75Q80 72 86 75Q82 84 74 75Z" strokeWidth="2.4" fill={line}/>
        <ellipse cx="78" cy="75.5" rx="2" ry=".9" fill={white} opacity=".65" stroke="none"/>
      </g> : <path d="M76 75Q80 72 84 75Q80 81 76 75Z" fill="#ff8290" stroke="#b53a57" strokeWidth="1.7"/>}
      <Mouth p={p} pose={pose}/>
    </g>
  </>
}
