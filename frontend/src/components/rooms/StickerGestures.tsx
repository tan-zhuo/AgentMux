import { Heart, Paw, Place, Spark, white, type Paint } from './StickerPaint'

function Drop({ p, x, y, a = 0, s = 1 }: { p: Paint; x: number; y: number; a?: number; s?: number }) {
  return <Place x={x} y={y} a={a} s={s}>
    <path d="M0-13C-2-7-9-2-9 4A9 9 0 0 0 9 4C9-2 2-7 0-13Z" fill={p.sky} stroke="#346a9e" strokeWidth="2.6"/>
    <path d="M-4 2L-3-1" stroke={white} strokeWidth="3.6"/>
  </Place>
}

function Pom({ p, x, y, a }: { p: Paint; x: number; y: number; a: number }) {
  return <Place x={x} y={y} a={a}>
    <path d="M-3 17L-5 24L3 25L5 17Z" fill={p.accent} strokeWidth="2.8"/>
    <path d="M-4-14L1-22L6-15L15-18L14-9L22-6L16 0L21 7L11 9L10 18L3 14L-2 21L-7 13L-16 16L-14 7L-22 4L-16-2L-21-10L-11-11L-12-19Z" fill={p.ruby} strokeWidth="3"/>
    <path d="M-2-4L2-14L6-7L13-8L9 0L14 4L6 6L3 13L-3 7L-10 11L-8 2L-15-5L-7-5L-8-11Z" fill={p.gold} stroke="none"/>
    <path d="M-3-1L-9-5M3 2L9 3M2-4L4-9" fill="none" stroke={white} strokeWidth="3"/>
  </Place>
}

function Party({ p }: { p: Paint }) {
  return <>
    <Place x={78} y={40} a={-12}>
      <path d="M-22 6L0-30L22 6Q2 15-22 6Z" fill={p.accent} strokeWidth="3.3"/>
      <path d="M-10-11L-6-17L11-9L16-1ZM-18 4L-14-3L10 7Q3 10-6 8Z" fill={p.gold} stroke="none"/>
      <circle cy="-28" r="6.5" fill={p.ruby} strokeWidth="3"/>
    </Place>
    <path d="M47 125Q24 118 19 97L37 94L58 106ZM106 105L130 84L140 94Q134 117 113 125Z" fill={p.fur}/>
    <Paw p={p} x={134} y={85} a={30} s={1.18} pads/>
    <path d="M16 97L48 82L51 131Z" fill={p.gold} strokeWidth="3.4"/>
    <path d="M25 104L47 93L48 101L30 109ZM37 115L48 109L49 116L42 120Z" fill={p.ruby} stroke="none"/>
    <ellipse cx="32" cy="90" rx="18" ry="6.8" transform="rotate(-25 32 90)" fill={p.violet} strokeWidth="2.5"/>
    <path d="M28 85C40 70 9 82 13 65S31 69 22 69M118 53Q131 44 139 55T151 45" stroke="#f53f74" strokeWidth="5.2" fill="none"/>
    <path d="M36 82L31 73M140 70L147 64M21 46L17 39M124 131L133 139" fill="none" stroke="#1dbcc7" strokeWidth="6"/>
    <Paw p={p} x={50} y={110} a={-58}/>
    <Spark p={p} x={20} y={22} s={.74} star a={-15}/>
    <Spark p={p} x={141} y={26} s={.68}/>
    <Spark p={p} x={21} y={127} s={.65}/>
  </>
}

function Laptop({ p }: { p: Paint }) {
  return <>
    <path d="M22 140L39 110H121L138 140Z" fill={p.metal}/>
    <Paw p={p} x={44} y={106} a={112} s={1.22}/>
    <Paw p={p} x={116} y={109} a={-112} s={1.22}/>
    <g stroke="#eb702b" fill="none" strokeWidth="4">
      <path d="M10 97L20 105M8 115L21 118M142 112L151 104M140 121L153 119"/>
    </g>
    <Drop p={p} x={123} y={51} a={-16} s={.9}/>
    <rect x="21" y="136" width="118" height="13" rx="6" fill={p.metal}/>
    <path d="M39 142L30 101Q29 93 37 93H123Q131 93 130 101L121 142Z" fill={p.metal}/>
    <path d="M39 106L38 100H108" stroke={white} opacity=".7" fill="none"/>
    <g fill={white} stroke="none">
      <path d="M70 123Q80 105 90 123Q92 131 81 128Q68 132 70 123"/>
      <ellipse cx="75" cy="111" rx="3.1" ry="4"/>
      <ellipse cx="85" cy="111" rx="3.1" ry="4"/>
      <circle cx="67" cy="117" r="3"/>
      <circle cx="93" cy="117" r="3"/>
    </g>
  </>
}

function Sleep({ p }: { p: Paint }) {
  return <>
    <path d="M13 123Q5 111 20 111C46 119 84 116 112 101Q130 99 127 123Q114 153 35 148Q6 150 13 136Z" fill={p.sky}/>
    <path d="M20 136Q26 142 50 139" stroke={white} opacity=".7" fill="none"/>
    <Paw p={p} x={52} y={126} a={-52}/>
    <Paw p={p} x={80} y={124} a={-38}/>
    <path d="M93 142Q86 104 109 91C132 77 152 102 152 130Q159 147 137 146H106Q95 149 93 142Z" fill={p.accent}/>
    <path d="M94 145Q80 90 119 87Q133 85 131 96C108 97 101 109 108 142Q104 155 94 145Z" fill={p.paw} strokeWidth="3"/>
    <Spark p={p} x={125} y={121} star s={.86} a={-12}/>
    <path d="M137 106L138 112M135 110L141 108M137 132L138 137M134 135L141 134" stroke={white} strokeWidth="2.5"/>
    <Place x={130} y={28} a={-13}>
      <path d="M-6-20A21 21 0 1 0 20 5Q-7 9-6-20Z" fill={p.gold} stroke="#b6622a" strokeWidth="3.3"/>
      <path d="M-15-5L-16 1" stroke={white} strokeWidth="3.5"/>
      <Spark p={p} x={11} y={-10} s={.65} star/>
    </Place>
    <Spark p={p} x={95} y={16} s={.62}/>
    <Spark p={p} x={141} y={59} s={.49}/>
    <Spark p={p} x={34} y={30} s={.7} star a={13}/>
  </>
}

function Coffee({ p }: { p: Paint }) {
  return <>
    <path d="M104 99Q139 94 126 119Q118 132 102 129L102 120Q115 121 118 111Q119 106 104 109Z" fill={p.accent} strokeWidth="3"/>
    <path d="M48 96Q46 138 63 139H91Q109 137 108 96Z" fill={p.accent}/>
    <ellipse cx="78" cy="96" rx="30" ry="8" fill="#ffefe1" strokeWidth="3.3"/>
    <ellipse cx="78" cy="97" rx="25" ry="5" fill="#92483c" stroke="none"/>
    <path d="M77 100Q53 93 77 96Q101 93 77 100Z" fill={p.cream} stroke="none"/>
    <Heart p={p} x={78} y={121} s={.51} a={-8}/>
    <Paw p={p} x={48} y={113} a={65}/>
    <Paw p={p} x={111} y={120} a={-63}/>
    <path d="M119 94C129 77 106 73 117 60M138 88C150 75 125 71 140 55" stroke="#b76c4b" opacity=".82" fill="none" strokeWidth="4.3"/>
    <Heart p={p} x={19} y={24} s={.5} a={-14}/>
  </>
}

export function Gesture({ p, pose }: { p: Paint; pose: number }) {
  switch (pose) {
    case 1:
      return <>
        <Paw p={p} x={53} y={113} a={47}/>
        <path d="M94 107Q110 99 111 81C112 68 128 71 127 85L124 95Q145 91 146 101Q147 106 143 109Q149 115 142 121Q144 132 133 132Q112 138 95 128Z" fill={p.paw}/>
        <path d="M143 109H134M141 121H134M110 103Q115 108 112 119" strokeWidth="2.6" opacity=".72" fill="none"/>
        <rect x="85" y="105" width="17" height="29" rx="6" transform="rotate(-9 94 120)" fill={p.accent} strokeWidth="3"/>
        <path d="M133 72L144 62M138 81L151 79" stroke="#ff8e17" strokeWidth="5.6" fill="none"/>
        <Spark p={p} x={132} y={37} s={1.05} a={10}/>
        <Spark p={p} x={148} y={22} s={.55}/>
      </>
    case 2:
      return <>
        <Paw p={p} x={46} y={114} a={166}/>
        <path d="M108 118Q125 104 125 79L143 76Q153 101 126 125Q113 134 108 118Z" fill={p.fur}/>
        <path d="M122 82Q124 65 99 56Q89 52 92 46C96 39 119 43 129 51Q141 60 145 77Q139 90 122 82Z" fill={p.paw}/>
        <path d="M94 47L112 51M128 60Q116 56 116 63Q117 69 126 70" strokeWidth="2.4" fill="none" opacity=".65"/>
        <Spark p={p} x={141} y={34} s={.97}/>
        <Spark p={p} x={21} y={57} s={.72}/>
      </>
    case 3:
      return <>
        <Heart p={p} x={80} y={120} s={1.5} a={-4}/>
        <Paw p={p} x={44} y={116} a={58}/>
        <Paw p={p} x={116} y={116} a={-58}/>
        <Heart p={p} x={23} y={47} s={.63} a={-25}/>
        <Heart p={p} x={141} y={23} s={.5} a={17}/>
        <Heart p={p} x={144} y={56} s={.34} a={28}/>
      </>
    case 4:
      return <Party p={p}/>
    case 5:
      return <>
        <path d="M55 110L29 87L21 99Q31 123 49 127M105 110L131 87L139 99Q129 123 111 127" fill={p.fur}/>
        <Paw p={p} x={31} y={99} a={-25}/>
        <Paw p={p} x={129} y={99} a={25}/>
        <Pom p={p} x={27} y={65} a={-14}/>
        <Pom p={p} x={133} y={65} a={14}/>
        <path d="M18 38L12 23M28 38L29 30M142 38L148 23M132 38L131 30" stroke="#ff812d" strokeWidth="5"/>
        <Spark p={p} x={14} y={119} s={.6}/>
        <Spark p={p} x={145} y={119} s={.6}/>
      </>
    case 6:
      return <>
        <Paw p={p} x={61} y={115} a={88}/>
        <Paw p={p} x={99} y={115} a={-88}/>
        <Drop p={p} x={31} y={54} a={118} s={1.15}/>
        <Drop p={p} x={133} y={79} a={-58} s={1.15}/>
        <path d="M19 91Q9 101 21 115M29 95Q21 101 29 108M127 104Q135 112 127 118M140 101Q150 109 139 121" fill="none" stroke="#ea693e" strokeWidth="4"/>
      </>
    case 7:
      return <>
        <Paw p={p} x={49} y={101} a={33}/>
        <Paw p={p} x={111} y={101} a={-33}/>
        <Drop p={p} x={28} y={117} a={19} s={.77}/>
        <Drop p={p} x={134} y={123} a={-15} s={.75}/>
        <path d="M20 21V39M31 13V32M43 15V24" stroke="#5081cb" strokeWidth="5.6"/>
      </>
    case 8:
      return <>
        <Paw p={p} x={52} y={120} a={53}/>
        <Paw p={p} x={91} y={103} a={-25} s={1.2}/>
        <Place x={129} y={49} a={18}>
          <path d="M-19-16C-19-38 19-40 19-16Q19-6 8-1Q5 1 5 6Q5 10-1 10Q-8 10-7 3Q-6-5 3-11C14-21-5-26-7-16Q-8-8-14-10Q-19-10-19-16Z" fill={p.gold} strokeWidth="3.3"/>
          <circle cy="22" r="6.5" fill={p.gold} strokeWidth="3"/>
          <path d="M-12-21L-7-25" stroke={white} strokeWidth="3"/>
        </Place>
      </>
    case 9:
      return <Laptop p={p}/>
    case 10:
      return <Sleep p={p}/>
    case 11:
      return <Coffee p={p}/>
    case 12:
      return <>
        <Paw p={p} x={51} y={112} a={44}/>
        <path d="M98 124C98 112 97 109 97 97Q96 87 102 82Q104 76 100 66C99 57 110 55 113 65L116 76Q120 74 120 59C122 50 134 54 132 64L129 77Q134 79 141 68C149 62 155 74 148 83L139 95Q141 112 128 125Q117 138 98 124ZM116 105C130 104 126 87 116 88C104 89 104 104 116 105Z" fill={p.paw} fillRule="evenodd"/>
        <path d="M99 86Q105 75 120 79Q131 82 132 92M123 102Q119 109 108 110" fill="none" strokeWidth="2.6"/>
        <Spark p={p} x={116} y={96} s={.5}/>
        <Spark p={p} x={140} y={33} star s={.87} a={13}/>
        <Spark p={p} x={118} y={19} s={.63}/>
      </>
    case 13:
      return <>
        <Paw p={p} x={68} y={127} a={26} s={1.15}/>
        <Paw p={p} x={92} y={127} a={-26} s={1.15}/>
        <Heart p={p} x={80} y={20} s={.61}/>
        <path d="M15 95Q19 108 29 113M10 109L12 114L19 120M145 95Q141 108 131 113M150 109L148 114L141 120" fill="none" stroke="#dd6b62" strokeWidth="4"/>
      </>
    case 14:
      return <>
        <Paw p={p} x={53} y={103} a={-42}/>
        <path d="M98 132Q119 130 138 98L119 83Q109 108 91 112Z" fill={p.fur}/>
        <Place x={129} y={93} a={21}>
          <path d="M-21 3C-25-16-17-22-11-19C-8-25 0-24 3-20Q12-23 16-15C23-14 24-4 21 5Q15 25-4 23Q-18 23-21 3Z" fill={p.paw}/>
          <path d="M-20 6Q-18-4-9-2H3C11 0 8 10-1 10H-6M-11-19L-10-11M3-20L3-10M16-15L15-6" strokeWidth="2.7" fill="none"/>
        </Place>
        <path d="M7 59L31 54M11 74L21 72M8 94L37 88M16 147L55 140M66 138L71 137" fill="none" stroke="#ff8730" strokeWidth="5.4"/>
        <Spark p={p} x={140} y={49} s={.89}/>
      </>
    case 15:
      return <>
        <Paw p={p} x={48} y={102} a={21} s={1.16}/>
        <Paw p={p} x={112} y={102} a={-21} s={1.16}/>
        <Spark p={p} x={22} y={57} s={1.1} a={-15} star/>
        <Spark p={p} x={24} y={24} s={.7}/>
        <Spark p={p} x={17} y={102} s={.84}/>
        <Spark p={p} x={137} y={42} s={1.14} a={14}/>
        <Spark p={p} x={144} y={85} s={.69} star/>
      </>
    case 16:
      return <>
        <Paw p={p} x={54} y={110} a={65}/>
        <path d="M106 109Q115 98 113 83L137 84Q139 115 116 124Q103 126 106 109Z" fill={p.fur}/>
        <Paw p={p} x={125} y={78} a={13} s={1.65} pads/>
        <path d="M124 44Q144 42 150 61M134 32Q146 35 150 44M144 102L152 91" fill="none" stroke="#e67d2d" strokeWidth="4.5"/>
        <Heart p={p} x={23} y={28} a={-16} s={.53}/>
      </>
  }
}
