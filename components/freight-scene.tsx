// Decorative, resolution-independent artwork for the authentication screens.
export function FreightScene() {
  return (
    <svg className="freight-scene" viewBox="0 0 800 420" aria-hidden="true" focusable="false">
      <defs>
        <g id="pine" fill="currentColor">
          <path d="M0 0-16 32h7l-13 22h10l-15 26h54L12 54h10L9 32h7Z" />
          <path d="M-3 64h6v36h-6Z" />
        </g>
        <g id="wheel">
          <circle r="23" fill="var(--night)" />
          <circle r="16" fill="var(--steel)" />
          <circle r="11" fill="var(--night)" />
          <circle r="6" fill="var(--mist)" />
        </g>
      </defs>
      <circle cx="607" cy="111" r="81" fill="var(--sun)" />
      <path fill="var(--paper)" d="M380 98h190q-12-12-39-11-20-35-61-8-32-10-49 12-26-2-41 7ZM54 62h199q-17-9-39-8-29-35-61-8-21-5-38 9-41-1-61 7Z" />
      <path fill="none" stroke="var(--teal-dark)" strokeWidth="3" strokeLinecap="round" d="M666 29q12-3 20 7 4-11 18-14m-65 36q9-2 16 6 4-9 13-10m48-9q8-1 12 4 4-7 11-7" />
      <path fill="var(--haze)" d="M0 165 130 94l57 17 119 75 72-23 83 9 68-38 79 6 99-60 93 55v170H0Z" />
      <path fill="var(--ridge)" d="M0 92q65 17 165 93t247 25q40-45 139-46t249-59v204H0Z" />
      <path fill="var(--lake)" d="M0 240Q130 120 240 170t230 63q99 25 197-48l133-37v171H0Z" />
      <g fill="none" stroke="var(--teal-dark)">
        <path strokeWidth="7" d="M465 233h335M583 138v125m17-125v125m105-154v123m17-129v129" />
        <path strokeWidth="2" d="M451 224q109 0 132-76h17q55 130 105-30h17q28 63 78 59m-285 37v18m25-30v30m22-48v48m61-44v44m22-24v24m20-27v27m20-52v52m60-79v79m25-63v63m21-56v56" />
      </g>
      <path fill="var(--grove)" d="M0 155q210 135 389 111t411-67v144H0Z" />
      <g color="var(--grove)">
        {[0, 44, 75, 98, 140, 720, 763, 791].map((x, i) => (
          <use key={x} href="#pine" transform={`translate(${x} ${[49, 120, 95, 167, 147, 184, 136, 95][i]}) scale(${[1.8, 1, 1.7, 1, 1, 0.8, 1.4, 1.6][i]})`} />
        ))}
      </g>
      <path fill="var(--teal-dark)" d="M0 216q85 4 172 40t390 21q175-62 238-41v131H0Z" />
      <path fill="var(--steel)" d="M0 310h800v44H0Z" />
      <path stroke="var(--mist)" strokeWidth="3" strokeDasharray="85 32" d="M0 338h800" />
      <path stroke="var(--night)" strokeWidth="10" strokeLinecap="round" d="M136 319h498" />
      <g>
        <path fill="var(--night)" d="M154 267h469v33H154Z" />
        <rect x="142" y="132" width="335" height="145" rx="5" fill="var(--paper)" />
        <path fill="var(--mist)" d="M142 262h335v15H142Zm0-124h8v124h-8Z" />
        <path fill="var(--ridge)" d="M142 180v82h106Zm0-32v21l121 93h28Z" />
        <path fill="var(--teal)" d="M142 206v56h72Zm0-32v13l95 75h19Z" />
        <text x="271" y="222" className="truck-wordmark">avon<tspan fill="var(--teal)">.</tspan></text>
        <path fill="var(--cab)" d="M489 276V142q62 0 80 39h11l47 67 5 40H486Z" />
        <path fill="var(--sun)" d="M495 150q41 2 63 29h-63Zm37 38h46l42 61h-88Z" />
        <path fill="var(--night)" d="M538 193h35l33 49h-40l-28-10Z" />
        <path fill="var(--lake)" d="M543 196h26l-26 27Z" />
        <path fill="var(--teal-dark)" d="M493 193h24v64h-24Zm45 52h16v4h-16Zm75 7h16v15h-16Z" />
        <rect x="605" y="278" width="34" height="14" rx="3" fill="var(--steel)" />
        <path fill="var(--paper)" d="M611 268h20v9h-20Z" />
        <path fill="var(--steel)" d="M301 284h75v16h-75Zm121 0h77v16h-77Z" />
        {[205, 256, 463, 570].map(x => <use key={x} href="#wheel" x={x} y="294" />)}
      </g>
      <path fill="var(--night)" d="M0 349h800v71H0Z" />
      <path fill="var(--grove)" d="M0 306q16-22 33 5 40-18 46 23 43-11 48 15h53L0 392Zm800 15q-13-26-29-16-44-52-66 17-26-7-38 20l-84 7 217 46Z" />
    </svg>
  );
}
