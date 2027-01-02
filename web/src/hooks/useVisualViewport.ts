import { useEffect, useState } from "react";

export interface VisualViewportState {
  /** Height occluded at the bottom by the on-screen virtual keyboard (px). */
  keyboardInset: number;
  /** Visible viewport height in CSS pixels. */
  viewportHeight: number;
  /** Whether a virtual keyboard is currently open. */
  keyboardOpen: boolean;
}

/**
 * Tracks iOS Safari / PWA `window.visualViewport` metrics so pinned bottom bars
 * (Lexical formatting accessory strip, Ask AI composer, quick-add sheets) ride
 * cleanly flush above the on-screen keyboard with zero jumpiness.
 *
 * Also publishes `--keyboard-inset` on `:root` so pure CSS elements can consume it.
 */
export function useVisualViewport(enabled = true): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>(() => ({
    keyboardInset: 0,
    viewportHeight:
      typeof window !== "undefined"
        ? (window.visualViewport?.height ?? window.innerHeight)
        : 0,
    keyboardOpen: false,
  }));

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      document.documentElement.style.setProperty("--keyboard-inset", "0px");
      return;
    }

    const vv = window.visualViewport;
    const sync = () => {
      const innerH = window.innerHeight;
      const vvHeight = vv ? vv.height : innerH;
      const vvOffsetTop = vv ? vv.offsetTop : 0;
      const rawInset = Math.max(0, Math.round(innerH - vvHeight - vvOffsetTop));
      // Ignore tiny Safari address-bar fluctuations (< 80px).
      const keyboardInset = rawInset > 80 ? rawInset : 0;
      document.documentElement.style.setProperty(
        "--keyboard-inset",
        `${keyboardInset}px`,
      );
      setState((prev) =>
        prev.keyboardInset === keyboardInset &&
        Math.round(prev.viewportHeight) === Math.round(vvHeight)
          ? prev
          : {
              keyboardInset,
              viewportHeight: vvHeight,
              keyboardOpen: keyboardInset > 0,
            },
      );
    };

    sync();
    vv?.addEventListener("resize", sync);
    vv?.addEventListener("scroll", sync);
    window.addEventListener("resize", sync);
    return () => {
      vv?.removeEventListener("resize", sync);
      vv?.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      document.documentElement.style.setProperty("--keyboard-inset", "0px");
    };
  }, [enabled]);

  return state;
}
