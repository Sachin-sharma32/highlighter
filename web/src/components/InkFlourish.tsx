import { useEffect, useRef, useState } from "react";
import { INK_FLOURISH_EVENT } from "@/lib/easterEggs";

/**
 * Delicate calligraphic SVG ink flourish that draws itself smoothly along the
 * hairline beneath TopNav whenever you complete a Pomodoro work session or
 * check off your last open task — replacing noisy confetti with editorial calm.
 */
export function InkFlourish() {
  const [runId, setRunId] = useState(0);
  const [visible, setVisible] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    function onFlourish() {
      setRunId((n) => n + 1);
      setVisible(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setVisible(false);
        timerRef.current = null;
      }, 2_600);
    }
    window.addEventListener(INK_FLOURISH_EVENT, onFlourish);
    return () => {
      window.removeEventListener(INK_FLOURISH_EVENT, onFlourish);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      key={runId}
      data-testid="ink-flourish"
      aria-hidden="true"
      className="pointer-events-none fixed left-0 right-0 top-[51px] z-40 flex justify-center overflow-hidden"
    >
      <svg
        width="360"
        height="26"
        viewBox="0 0 360 26"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="ink-flourish-fade max-w-[88vw]"
      >
        {/* Left calligraphic hairline tendril */}
        <path
          d="M172 13 C148 13 136 4 114 9 C92 14 70 13 18 13"
          stroke="var(--accent-color)"
          strokeWidth="1.35"
          strokeLinecap="round"
          className="ink-flourish-stroke"
        />
        {/* Right calligraphic hairline tendril */}
        <path
          d="M188 13 C212 13 224 4 246 9 C268 14 290 13 342 13"
          stroke="var(--accent-color)"
          strokeWidth="1.35"
          strokeLinecap="round"
          className="ink-flourish-stroke"
        />
        {/* Center Aldus leaf ornament */}
        <text
          x="180"
          y="17"
          textAnchor="middle"
          fontSize="13"
          fill="var(--accent-2)"
          fontFamily="var(--font-display)"
          className="ink-flourish-ornament"
        >
          ❧
        </text>
      </svg>
    </div>
  );
}
