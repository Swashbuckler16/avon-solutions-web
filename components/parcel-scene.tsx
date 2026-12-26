"use client";

import { useState } from "react";
import { ArrowRight, RotateCcw } from "lucide-react";

const stages = ["Ready for pickup", "In transit", "Delivered"];
const finishes = {
  orange: ["#ffc581", "#ff903c", "#d85818", "#ffe0b4"],
  blue: ["#a4baff", "#6787e4", "#3b53a2", "#c7d6ff"],
  cream: ["#fff7e4", "#f6e5cb", "#c3ab91", "#ffa34e"],
};

function Parcel({ color, active }: { color: keyof typeof finishes; active: boolean }) {
  const [top, front, side, tape] = finishes[color];
  return (
    <g className={active ? "parcel active-parcel" : "parcel"}>
      <path d="M0 54 119 0 251 48 132 108Z" fill={top} />
      <path d="M0 54 132 108V229L0 172Z" fill={front} />
      <path d="M132 108 251 48V170L132 229Z" fill={side} />
      <path d="M0 54 132 108 251 48" fill="none" stroke="#fff" opacity=".42" strokeWidth="2" />
      <path d="M58 78 177 21 204 31 85 89V133L78 127 73 129 68 122 58 122Z" fill={tape} />
      <path d="M61 26 192 78V199" fill="none" stroke="#492b24" strokeWidth="1.5" opacity=".23" />
      <path d="M59 79 84 89" stroke="#513634" opacity=".23" />
      <g transform="matrix(1 .43 0 1 15 110)">
        <rect width="64" height="44" rx="2.5" fill="#fffdf8" />
        <path d="M6 7H32M6 12H22" stroke="#192849" strokeWidth="2.4" />
        <path d="M6 17H39" stroke="#939bac" strokeWidth="1.5" />
        {[6,9,14,18,21,25,31,36,41,44,48,53,57].map((x,i) => (
          <path key={x} d={`M${x} 23v15`} stroke="#192849" strokeWidth={i%3+1} />
        ))}
        {active && <path d="M45 10l4 4 8-9" stroke="#2545ab" strokeWidth="3" fill="none" />}
      </g>
      <g transform="matrix(1 -.5 0 1 208 143)" stroke="#202941" opacity=".82" strokeWidth="3" fill="none">
        <path d="M0 25H29M7 20V0m-6 7 6-7 6 7m8 13V0m-6 7 6-7 6 7" />
      </g>
      <path d="M4 166 125 218" stroke="#6f361e" opacity=".16" strokeDasharray="4 3" />
    </g>
  );
}

export function ParcelScene() {
  const [stage, setStage] = useState(0);
  const last = stage === stages.length - 1;
  return (
    <button className="parcel-scene" type="button" onClick={() => setStage((stage + 1) % stages.length)}
      aria-label={`0${stage + 1} / 03 ${stages[stage]}. ${last ? "Replay sample parcel journey" : "Show next step in sample parcel journey"}`}>
      <svg viewBox="0 0 680 332" aria-hidden="true">
        <defs>
          <radialGradient id="parcel-shadow"><stop stopColor="#030d22" stopOpacity=".8"/><stop offset="1" stopColor="#030d22" stopOpacity="0"/></radialGradient>
        </defs>
        <ellipse cx="344" cy="260" rx="305" ry="64" fill="url(#parcel-shadow)" />
        <path d="M-15 204Q76 192 114 106T202 54C280 121 425 133 492 75S548 9 569 27C596 53 534 91 514 59S595 1 711 76"
          stroke="#96addb" strokeWidth="2" opacity=".7" strokeDasharray="6 7" fill="none" />
        <g fill="#ffa358">
          <circle cx="99" cy="136" r="6" /><circle cx="99" cy="136" r="15" fill="none" stroke="#ffa358" />
          <path d="m604 29 46 25-26 2-15 14 3-18 20 1-21-7Z" />
        </g>
        <g transform="translate(370 70) scale(.86)"><Parcel color="blue" active={stage === 1} /></g>
        <g transform="translate(190 41) scale(1.15)"><Parcel color="orange" active={stage === 0} /></g>
        <g transform="translate(64 156) scale(.65)"><Parcel color="cream" active={stage === 2} /></g>
        <g key={stage} className="parcel-stamp" transform={["translate(370 46)", "translate(531 81)", "translate(168 154)"][stage]}>
          <circle r="24" fill="#fff" stroke="#19294e" strokeWidth="4" />
          <path d={["M-9-6H9V8H-9ZM0-6V0","M-11 0H10M3-7L10 0 3 7","M-10 0-3 7 10-7"][stage]} stroke="#203968" strokeWidth="3" fill="none" strokeLinejoin="round" strokeLinecap="round" />
        </g>
      </svg>
      <span className="parcel-steps" aria-live="polite">
        <span className="parcel-index">0{stage+1} / 03</span>
        <span>{stages[stage]}</span>
        {last ? <RotateCcw size={18}/> : <ArrowRight size={19}/>}
      </span>
    </button>
  );
}
