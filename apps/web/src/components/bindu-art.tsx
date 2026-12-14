/** The Bindu dot and its larger variations stay separate from the bot's saved avatar. */
import type { ReactNode } from "react";

/** A small sun printed as a series of concentric dot rings. */
export function BinduMark() {
  return <svg aria-hidden viewBox="0 0 40 40" className="size-8 shrink-0 text-[var(--print)]" fill="currentColor">
    <circle cx="20" cy="20" r="7" fill="var(--sun)" />
    {[10, 14, 18].map((radius, index) => (
      <g key={radius}>
        {Array.from({ length: 12 + index * 6 }, (_, i) => (
          <circle key={i} cx="20" cy={20 - radius} r={1.9 - index * 0.35}
            transform={`rotate(${i * 360 / (12 + index * 6) + index * 10} 20 20)`} />
        ))}
      </g>
    ))}
  </svg>;
}

/** Print marks around the live character leave its canvas and pointer target untouched. */
export function BotPortrait({ children }: { children: ReactNode }) {
  return <div className="bot-portrait relative isolate flex items-center justify-center">
    <svg aria-hidden viewBox="0 0 200 116" overflow="visible" className="pointer-events-none absolute -z-10 h-[125%] max-w-none" fill="none">
      <g className="portrait-print" stroke="var(--print)" strokeLinecap="round">
        {[51, 56, 61, 66].map((radius, index) =>
          <circle key={radius} cx="100" cy="58" r={radius} strokeWidth={2.6 - index * 0.42}
            strokeDasharray=".1 5.8" opacity={0.65 - index * 0.12} />)}
      </g>
      <g className="portrait-brush" fill="var(--sun)">
        <path opacity=".26" d="M16 76Q50 34 164 21L152 27L175 23L167 30L182 32L171 36L187 36L180 43L187 47Q125 49 35 92L49 80L22 87L28 81L13 85Z"/>
        <path opacity=".45" d="M21 65Q74 29 167 18Q96 30 21 65M46 92Q100 61 185 48Q104 67 46 92"/>
      </g>
      <g className="portrait-doodle" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M48 36l-11-7m17 0-6-15m14 10 2-8M151 78q13-5 14-13c2-9-9-5-7 1q2 6 18 5"/>
        <path fill="var(--sun)" d="M154 19l5 9 10 3-9 4-3 10-4-9-10-3 9-4zM34 69l3 7 8 1-6 5 1 8-7-5-8 3 3-8-5-6 8 1z"/>
      </g>
    </svg>
    {children}
  </div>;
}
