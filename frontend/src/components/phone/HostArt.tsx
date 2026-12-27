/** A small vector illustration for the first connection, kept crisp at any density. */
export function HostArt() {
  return (
    <svg viewBox="0 0 348 166" className="ph-art" aria-hidden>
      <defs>
        <linearGradient id="rackTop" x2="1" y2="1">
          <stop stopColor="#e0f4ff"/><stop offset=".46" stopColor="#83b6ff"/><stop offset="1" stopColor="#4066ed"/>
        </linearGradient>
        <linearGradient id="rackFace" x2="0.9" y2="0.4">
          <stop stopColor="#517aca"/><stop offset=".49" stopColor="#2449a4"/><stop offset=".505" stopColor="#163478"/><stop offset="1" stopColor="#3358d1"/>
        </linearGradient>
        <linearGradient id="rackShine" x2="1" y2=".4">
          <stop stopColor="#76a4ff"/><stop offset=".6" stopColor="#c2f4ff"/><stop offset="1" stopColor="#5cb8ff"/>
        </linearGradient>
        <radialGradient id="hostGlow">
          <stop stopColor="#4278ff" stopOpacity=".32"/><stop offset="1" stopColor="#4278ff" stopOpacity="0"/>
        </radialGradient>
        <pattern id="nodeGrid" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r=".9" fill="currentColor" opacity=".24"/>
        </pattern>
        <g id="rackUnit" strokeLinejoin="round">
          <path d="M-56 0V14Q-56 18 -50 21L-7 41Q0 44 7 41L50 21Q56 18 56 14V0" fill="url(#rackFace)" stroke="#638eff"/>
          <path d="M-52 -5L-7 -25Q0 -28 7 -25L52 -5Q61 0 52 5L7 25Q0 28 -7 25L-52 5Q-61 0 -52 -5Z" fill="url(#rackTop)" stroke="url(#rackShine)" strokeWidth="1.5"/>
          <g transform="skewY(25)" fill="#8fffee">
            <circle cx="-44" cy="32" r="2.2"/><circle cx="-36" cy="32" r="2.2"/>
            <rect x="-26" y="30" width="15" height="3.8" rx="1.9" fill="#83b3ff"/>
          </g>
          <path d="M12 30L43 16" stroke="#101e58" strokeWidth="3" strokeLinecap="round"/>
        </g>
      </defs>
      <rect width="348" height="166" fill="url(#nodeGrid)"/>
      <ellipse cx="174" cy="86" rx="154" ry="83" fill="url(#hostGlow)"/>
      <g fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M113 87L74 68H38M235 87L274 68H310M131 118L88 139H67M218 118L260 139H284"/>
        <path d="M102 105L72 119H25M247 105L277 119H324" opacity=".46" strokeDasharray="3 4"/>
        <path d="M122 52L82 34M226 52L266 34" opacity=".8"/>
        {[ [38,68],[310,68],[67,139],[284,139],[82,34],[266,34] ].map(([x,y]) => (
          <g key={x}><circle cx={x} cy={y} r="7" opacity=".28"/><circle cx={x} cy={y} r="3.2" fill="currentColor"/></g>
        ))}
      </g>
      <path d="M94 107L174 70L254 107L174 148Z" fill="#466ff8" fillOpacity=".13" stroke="currentColor" strokeOpacity=".6" />
      <g transform="translate(174 0)">
        <use href="#rackUnit" y="92"/><use href="#rackUnit" y="69"/><use href="#rackUnit" y="46"/>
        <g transform="translate(0 46) scale(1 .5) rotate(-45)">
          <rect x="-13" y="-17" width="24" height="24" rx="5" fill="#2652cf"/>
          <rect x="-6" y="-7" width="24" height="24" rx="5" fill="#e5f4ff"/>
        </g>
      </g>
    </svg>
  )
}
