// Original vector portraits. A stable employee number keeps the same picture
// across devices, including when the employee changes name or moves departments.
const styles = {
  wave: {
    fringe: 'M24 46Q14 32 25 21Q21 19 22 13Q29 16 38 11C47 5 62 6 66 16Q85 18 72 48L68 45Q68 30 61 27Q53 35 38 31L42 28Q27 29 28 47Z',
    shine: 'M28 21Q39 11 53 14Q44 15 37 21ZM61 19Q73 20 72 34Q69 23 61 19',
  },
  bob: {
    back: 'M19 39C16 2 73 -5 77 32C79 47 74 60 81 68Q74 79 56 75H32Q17 75 12 68Q21 60 19 39',
    fringe: 'M23 45Q14 28 32 16Q51 2 67 18Q80 27 73 51Q67 46 65 37Q60 34 56 25Q47 38 29 38L28 53Z',
    shine: 'M25 32Q31 15 46 17Q32 22 25 32M61 17Q70 21 70 31Q65 20 61 17',
  },
  crop: {
    fringe: 'M24 47Q13 34 21 24Q22 8 39 11Q48 4 61 14L72 12L69 18Q89 26 71 48L67 45Q68 37 63 32Q57 38 44 35L48 30Q41 34 29 33L27 46Z',
    shine: 'M26 26Q26 17 41 16L29 24ZM46 14Q54 12 62 20Q53 17 46 14',
  },
  curls: {
    fringe: 'M24 46Q12 44 17 32Q9 23 23 19Q22 9 34 11Q42 1 51 9Q61 4 66 14Q80 10 78 23Q89 31 76 39Q78 44 71 46L66 44V32Q59 35 53 28Q45 35 38 30Q35 36 29 35V46Z',
    shine: 'M25 27Q22 14 36 19Q27 20 25 27M38 19Q43 8 50 17Q42 14 38 19M58 24Q65 12 70 23Q63 19 58 24',
  },
  bun: {
    back: 'M45 26C20 29 23 -2 45 3C62 0 63 21 45 26',
    fringe: 'M22 46Q13 16 46 14Q82 16 73 46L68 48Q66 31 52 28Q41 36 31 34L28 46Z',
    shine: 'M34 14Q35 6 44 8ZM25 37Q25 24 41 21Q31 26 25 37M51 20Q64 20 68 32Q61 24 51 20',
  },
  bangs: {
    back: 'M16 43Q15 10 48 9Q80 8 80 43L83 88H12Z',
    fringe: 'M23 40Q19 11 47 12Q76 10 73 40L69 64Q65 52 65 37L54 38L51 29L50 38Q39 39 31 37L26 63Z',
    shine: 'M28 31Q28 21 41 17Q34 22 33 31ZM54 18Q65 20 65 31Q60 20 54 18',
  },
  swept: {
    fringe: 'M24 46Q17 32 24 21Q20 18 20 12Q31 16 44 11Q65 5 68 20Q81 22 72 45L67 46L63 30Q56 24 43 28Q32 30 29 25L28 46Z',
    shine: 'M27 19Q32 20 48 15Q58 12 63 20Q57 17 47 20Q33 25 27 19',
  },
  coils: {
    back: 'M18 58C-2 57 7 35 13 34Q4 19 24 17Q28 4 42 10Q52 1 62 12Q80 6 82 26Q98 32 85 44Q94 58 79 63Q74 79 56 72H34Q15 76 18 58',
    fringe: 'M24 51L18 29Q21 14 44 13Q72 11 76 34L72 50L67 46L64 33Q57 33 55 28Q49 34 44 30Q41 35 35 33Q35 39 29 38L28 47Z',
    shine: 'M19 38Q13 23 29 22Q19 27 19 38M39 23Q46 11 56 21Q46 17 39 23M67 22Q81 20 77 34Q73 23 67 22',
  },
  fringe: {
    fringe: 'M24 49Q13 29 24 20Q31 8 45 12Q58 4 71 19Q82 28 72 49L67 45L64 35Q58 34 55 29Q52 37 37 37L40 32L28 36L27 46Z',
    shine: 'M28 30Q31 18 44 17Q34 22 28 30M55 16Q62 13 68 23Q62 18 55 16',
  },
  flip: {
    back: 'M21 45C9 6 74 -7 76 33Q76 51 87 52Q84 69 61 67H30Q15 66 10 55Q21 54 21 45',
    fringe: 'M24 47Q11 23 38 13Q56 4 68 18Q78 29 73 45L70 51Q68 34 58 32L51 23Q46 32 29 34L26 49Z',
    shine: 'M24 30Q28 15 44 16Q33 20 24 30M55 14Q69 16 68 28Q64 18 55 14',
  },
  pony: {
    back: 'M61 27C87 21 71 61 91 62Q91 77 67 74Z',
    fringe: 'M23 46Q13 33 27 18Q39 5 60 15Q84 19 72 46L68 50Q66 35 58 30Q47 38 29 36L27 48Z',
    shine: 'M75 38Q82 60 86 60Q75 60 75 38',
  },
  parted: {
    fringe: 'M24 46Q13 38 23 21Q30 6 49 14Q66 5 74 22Q82 35 71 47L67 44Q66 34 59 31Q50 27 50 21Q48 28 37 32Q28 35 28 47Z',
    shine: 'M26 32Q25 20 42 16Q32 23 26 32M56 17Q67 14 71 29Q65 19 56 17',
  },
} satisfies Record<string, {back?: string; fringe: string; shine: string}>

const colors = [
  ['#cfe4ff', '#3b65e8'], ['#c7f0e8', '#049985'], ['#ffe2d6', '#ea5d43'],
  ['#e1ddff', '#7b62db'], ['#ffedb9', '#343e71'], ['#fddce5', '#d74b77'],
  ['#d6eefb', '#265c8e'], ['#ffcfc2', '#c84260'], ['#ffe3b7', '#ef851b'],
  ['#d7dfff', '#4257be'], ['#e5efc1', '#658d3a'], ['#c2edfa', '#147eb2'],
]

type Look = {
  style: keyof typeof styles
  skin: string
  hair: string
  wear: 'tee' | 'cardigan' | 'suit' | 'hoodie' | 'collar'
  accessory?: 'glasses' | 'studs' | 'headphones' | 'frames' | 'cap' | 'hairpin'
  smile?: boolean
  beard?: boolean
}

const team: Look[] = [
  {style: 'wave', skin: '#ffc99e', hair: '#202946', wear: 'hoodie', accessory: 'glasses'},
  {style: 'bob', skin: '#ffcead', hair: '#573331', wear: 'cardigan', accessory: 'studs', smile: true},
  {style: 'crop', skin: '#f3a473', hair: '#803633', wear: 'tee', smile: true},
  {style: 'curls', skin: '#bc7051', hair: '#312336', wear: 'collar', accessory: 'frames'},
  {style: 'bun', skin: '#ffd3a9', hair: '#29243c', wear: 'tee', accessory: 'studs'},
  {style: 'bangs', skin: '#ffcebc', hair: '#383458', wear: 'collar', accessory: 'hairpin'},
  {style: 'swept', skin: '#eeab80', hair: '#433f4d', wear: 'suit', beard: true},
  {style: 'coils', skin: '#a8583b', hair: '#422131', wear: 'cardigan', accessory: 'studs', smile: true},
  {style: 'fringe', skin: '#fbc698', hair: '#2b2d3e', wear: 'hoodie', accessory: 'headphones', smile: true},
  {style: 'flip', skin: '#ffcf9e', hair: '#b06026', wear: 'tee', accessory: 'glasses'},
  {style: 'pony', skin: '#f8b58f', hair: '#572d38', wear: 'tee', accessory: 'cap', smile: true},
  {style: 'parted', skin: '#e29868', hair: '#322336', wear: 'collar', smile: true},
]
const owner: Look = {style: 'swept', skin: '#ffc697', hair: '#1c2d4f', wear: 'suit', smile: true}

function Outfit({wear, color, skin}: Pick<Look, 'wear' | 'skin'> & {color: string}) {
  return <>
    <path d="M7 99Q10 80 28 77L40 73H56L68 77Q86 80 89 99" fill={color}/>
    <path d="M39 57H57V74L64 77Q61 86 48 86Q35 86 32 77L39 74Z" fill={skin}/>
    <path d="M39 60H57V72Q50 76 39 70Z" fill="#8c392e" opacity=".26"/>
    {wear === 'tee' && <path d="M31 77C35 92 61 92 65 77" fill="none" stroke="white" strokeOpacity=".5" strokeWidth="2"/>}
    {wear === 'collar' && <path fill="#fff" d="M36 73L48 84L60 73L68 77L62 89L48 84L34 89L28 77Z"/>}
    {(wear === 'suit' || wear === 'cardigan') && <>
      <path fill="white" d="M38 72L48 81L58 72L65 77L56 98H40L31 77Z"/>
      <path fill="#142452" opacity=".28" d="M35 73L45 99L28 86L33 82L26 80ZM61 73L51 99L68 86L63 82L70 80Z"/>
      {wear === 'suit' && <path d="M43 82H53L50 87L53 98H43L46 87Z" fill="#233554"/>}
    </>}
    {wear === 'hoodie' && <>
      <path d="M39 73L48 83L57 73Q78 69 75 81L54 87H42L21 81Q18 69 39 73" fill={color}/>
      <path d="M29 75Q39 74 48 83Q57 74 67 75L48 88Z" fill="#0d1849" opacity=".4"/>
      <path d="M40 85V95M56 85V95" stroke="#fff" strokeWidth="2.5"/>
    </>}
  </>
}

function Accessory({type}: {type: Look['accessory']}) {
  switch (type) {
    case 'glasses': return <g fill="white" fillOpacity=".11" stroke="#2a2435" strokeWidth="2.4">
      <circle cx="38" cy="46" r="8.4"/><circle cx="60" cy="46" r="8.4"/>
      <path d="M46 45Q49 43 52 45M29 44L24 42M69 44L73 42" fill="none"/>
    </g>
    case 'frames': return <g stroke="#241b2f" strokeWidth="2.6">
      <path fill="#fff" fillOpacity=".12" d="M29 40H46V46Q46 53 38 53Q29 53 29 45ZM52 40H69V46Q69 53 61 53Q52 53 52 45Z"/>
      <path fill="none" d="M46 43H52M29 42L24 41M69 42L73 41"/>
    </g>
    case 'studs': return <g fill="#ffef99" stroke="#fff7df">
      <circle cx="24" cy="53" r="2.6"/><circle cx="73" cy="53" r="2.6"/>
    </g>
    case 'headphones': return <>
      <path d="M18 46C17 2 79 2 78 46" stroke="#fff6db" strokeWidth="4" fill="none"/>
      <path d="M21 39V55M75 39V55" strokeWidth="11" stroke="#fff7de"/>
      <path d="M17 43V51M79 43V51" strokeWidth="4" stroke="#f0a337"/>
    </>
    case 'hairpin': return <path d="M25 33L30 27M28 36L33 30" strokeWidth="3" stroke="#f7a8c3"/>
    case 'cap': return <>
      <path fill="#426943" d="M19 36C19 1 72 -1 77 30L54 35Z"/>
      <path fill="#2c4f37" d="M19 36Q47 23 77 30L88 35L58 37Z"/>
      <path fill="#ffffdc" d="M51 15L53 19L58 20L54 23L55 27L51 25L47 27L48 23L44 20L49 19Z"/>
    </>
    default: return null
  }
}

function Head({style, hair, skin, beard, smile, accessory}: Look) {
  const cut = styles[style]
  return <>
    <path fill={skin} d="M27 42Q16 37 19 48Q21 54 28 53C31 66 44 70 49 70C56 70 66 63 69 53Q77 55 78 45Q77 39 70 42C76 5 22 5 27 42"/>
    <path fill="#b34429" opacity=".33" d="M21 44L26 50L25 45ZM75 44L70 50L71 45Z"/>
    {beard && <path fill={hair} d="M26 42Q34 63 43 54H56Q64 61 70 42Q69 70 49 71Q27 69 26 42"/>}
    <path fill={hair} d={cut.fringe}/>
    <path fill="#fff" opacity=".14" d={cut.shine}/>
    <path stroke={hair} strokeWidth="2.8" fill="none" d="M33 39Q37 36 42 38M56 38Q61 36 65 39"/>
    <g fill="#281c2a">
      <ellipse cx="39" cy="46" rx="2.1" ry="2.9"/>
      <ellipse cx="59" cy="46" rx="2.1" ry="2.9"/>
    </g>
    <path stroke="#762d24" strokeWidth="1.7" strokeOpacity=".43" d="M50 46L48 52L51 52" fill="none"/>
    <path d="M33 52H37M62 52H66" strokeWidth="4" strokeOpacity=".4" stroke="#ef775e"/>
    {smile || beard ? <path fill="#fff" d="M42 57Q50 59 57 56Q55 63 49 63Q44 63 42 57"/> :
      <path d="M44 58Q49 62 55 57" stroke="#782f2b" fill="none" strokeWidth="2.4"/>}
    <Accessory type={accessory}/>
  </>
}

function portraitIndex(seed: string) {
  const number = Number(seed.replace(/^#/, ''))
  if (Number.isSafeInteger(number) && number > 0) return number - 1
  let hash = 0
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash, 31) + seed.charCodeAt(i)
  return hash >>> 0
}

export function Portrait({seed, size, self = false}: {seed: string; size: number; self?: boolean}) {
  const index = self ? 0 : portraitIndex(seed)
  const palette = Math.floor(index / team.length)
  // Cycle haircuts and clothing independently so larger departments stay varied.
  const base = team[index % team.length]
  const {skin, hair, wear, smile} = team[(index + 7 * palette) % team.length]
  const person = self ? owner : {...base, skin, hair, wear, smile}
  const cut = styles[person.style]
  const [bg, color] = self ? ['#b8d7ff', '#3558c8'] : colors[(index + 5 * palette) % colors.length]
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 96 96"
    style={{display: 'block', flex: 'none', borderRadius: '50%', overflow: 'hidden', width: size, height: size}}
    strokeLinecap="round" strokeLinejoin="round">
    <rect width="96" height="96" fill={bg}/>
    <g transform={(index + palette) % 2 ? 'translate(96) scale(-1 1)' : undefined}>
      {'back' in cut && <path d={cut.back} fill={person.hair}/>}
      <Outfit wear={person.wear} skin={person.skin} color={color}/>
      <Head {...person}/>
    </g>
  </svg>
}
