/** Bindu uses the same live renderer and materials as the bots in the gallery. */
import type { ReactNode } from "react";
import { BotAvatar } from "./bot-avatar";

export function BinduMark({ size = 38 }: { size?: number }) {
  return <BotAvatar className="bindu-mark" size={size} avatar={{ shape: "bindu", color: "#f8a01c", material: "fluffy" }} />;
}

/** Keep the ink accents outside the live character's canvas and pointer target. */
export function BotPortrait({ children }: { children: ReactNode }) {
  return <div className="bot-portrait relative isolate flex items-center justify-center">
    <svg aria-hidden viewBox="0 0 200 116" overflow="visible" className="pointer-events-none absolute -z-10 h-[125%] max-w-none" fill="none">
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
