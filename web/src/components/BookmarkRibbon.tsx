import { useEffect, useRef, useState } from "react";
import { BOOKMARK_WHISPERS } from "@/lib/easterEggs";

/**
 * Tactile terracotta silk bookmark ribbon tucked at the top-right edge of a
 * note or book sheet. Clearly visible at rest; hovering nudges it down;
 * clicking gives it a springy tug and briefly unfurls a rotating whisper.
 */
export function BookmarkRibbon({
  className = "",
  labelPrefix,
}: {
  className?: string;
  labelPrefix?: string;
}) {
  const [tugged, setTugged] = useState(false);
  const [whisperIndex, setWhisperIndex] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  function handleTug() {
    setWhisperIndex((i) => (i + 1) % BOOKMARK_WHISPERS.length);
    setTugged(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setTugged(false);
      timerRef.current = null;
    }, 2_400);
  }

  const whisper = labelPrefix
    ? `${labelPrefix} · ${BOOKMARK_WHISPERS[whisperIndex]}`
    : BOOKMARK_WHISPERS[whisperIndex];

  return (
    <div
      className={`pointer-events-none absolute right-6 top-0 z-20 flex items-start gap-2.5 ${className}`}
    >
      {/* Whisper slip that softly fades in when the ribbon is pulled */}
      <span
        data-testid="bookmark-ribbon-whisper"
        aria-live="polite"
        className={`mt-2 rounded-full border border-rule-2 bg-paper px-2.5 py-0.5 font-display text-[11px] italic text-ink-2 shadow-paper-2 transition-all duration-300 ${
          tugged
            ? "translate-y-0 opacity-100"
            : "pointer-events-none -translate-y-1.5 opacity-0"
        }`}
      >
        {whisper}
      </span>

      {/* Terracotta silk swallowtail ribbon — visibly tucked at top-right */}
      <button
        type="button"
        onClick={handleTug}
        data-testid="bookmark-ribbon"
        data-tugged={tugged ? "true" : "false"}
        aria-label="Pull silk bookmark ribbon"
        title="Pull bookmark ribbon"
        className="pointer-events-auto group relative h-[46px] w-[18px] cursor-pointer select-none overflow-visible focus-visible:outline-none"
      >
        <span
          className={`relative block h-full w-full shadow-[0_3px_8px_rgba(60,24,10,0.28)] transition-transform duration-300 ${
            tugged
              ? "translate-y-0 [transition-timing-function:cubic-bezier(0.34,1.56,0.64,1)]"
              : "-translate-y-[20px] ease-out group-hover:-translate-y-[10px]"
          }`}
          style={{
            background:
              "linear-gradient(180deg, var(--accent-2) 0%, var(--accent-color) 100%)",
            clipPath: "polygon(0 0, 100% 0, 100% 100%, 50% 78%, 0 100%)",
          }}
        >
          {/* Subtle woven silk centerline sheen */}
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-1/2 w-[1px] -translate-x-1/2 opacity-30"
            style={{
              background:
                "linear-gradient(180deg, transparent 0%, #fff 45%, transparent 100%)",
            }}
          />
        </span>
      </button>
    </div>
  );
}
