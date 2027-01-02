import { useEffect, useState } from "react";

export interface VisualViewportState {
  /** Height occluded at the bottom by the on-screen virtual keyboard (px). */
  keyboardInset: number;
  /** Visible viewport height in CSS pixels. */
  viewportHeight: number;
  /** Whether a virtual keyboard is currently open. */
  keyboardOpen: boolean;
}

function isEditableElement(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return type !== "checkbox" && type !== "radio" && type !== "button";
  }
  return el.isContentEditable;
}

/**
 * Resets iOS Safari / PWA stale viewport scroll offsets and keyboard inset
 * after a sheet or modal input is dismissed. Prevents the bottom tab bar from
 * hovering above a blank white/paper gap at the bottom of the screen.
 */
export function resetIosViewportAfterKeyboard() {
  if (typeof window === "undefined") return;
  const applyReset = () => {
    if (isEditableElement(document.activeElement)) return;
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const vv = window.visualViewport;
    const rawInset = vv
      ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
      : 0;
    if (rawInset <= 80) {
      document.documentElement.style.setProperty("--keyboard-inset", "0px");
    }
  };

  applyReset();
  window.requestAnimationFrame(applyReset);
  window.setTimeout(applyReset, 90);
  window.setTimeout(applyReset, 320);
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
      if (keyboardInset === 0 && window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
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

    const onFocusOut = () => {
      resetIosViewportAfterKeyboard();
      window.setTimeout(sync, 100);
      window.setTimeout(sync, 320);
    };

    sync();
    vv?.addEventListener("resize", sync);
    vv?.addEventListener("scroll", sync);
    window.addEventListener("resize", sync);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      vv?.removeEventListener("resize", sync);
      vv?.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      document.removeEventListener("focusout", onFocusOut);
      document.documentElement.style.setProperty("--keyboard-inset", "0px");
    };
  }, [enabled]);

  return state;
}
