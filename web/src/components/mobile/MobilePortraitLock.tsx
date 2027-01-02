import { useEffect } from "react";
import { Smartphone } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";

/**
 * Locks phone screens cleanly to vertical portrait orientation:
 * 1. Requests native `screen.orientation.lock("portrait")` where supported
 *    (Android / installed Chromium PWAs).
 * 2. Renders a calm full-screen rotate-back overlay via pure CSS media query
 *    (`@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse)`)
 *    for iOS Safari & installed iPhone PWAs, which ignore JS orientation locks.
 * Never activates on desktop browsers, laptops, or tablets.
 */
export function MobilePortraitLock() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const isCoarsePhone = window.matchMedia?.(
      "(pointer: coarse) and (max-width: 920px)",
    ).matches;
    if (!isCoarsePhone) return;
    const orientation = window.screen?.orientation as
      | (ScreenOrientation & { lock?: (o: string) => Promise<void> })
      | undefined;
    if (orientation && typeof orientation.lock === "function") {
      void orientation.lock("portrait").catch(() => {
        // iOS Safari and non-fullscreen contexts reject orientation.lock();
        // the CSS landscape guard handles them gracefully.
      });
    }
  }, []);

  return (
    <div
      data-testid="mobile-portrait-lock"
      role="status"
      aria-live="polite"
      className="ios-landscape-lock fixed inset-0 z-[9999] flex-col items-center justify-center gap-4 bg-paper px-8 text-center"
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-rule bg-paper-2 shadow-paper-2">
        <BrandMark size={30} />
      </div>
      <div className="flex items-center gap-2 text-accent-2">
        <Smartphone size={18} className="animate-pulse" />
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.12em]">
          Portrait Only
        </span>
      </div>
      <div className="max-w-xs space-y-1">
        <p className="m-0 font-display text-[20px] font-medium text-ink">
          Rotate your phone upright
        </p>
        <p className="m-0 text-[13px] leading-relaxed text-ink-3">
          Marginalia mobile is crafted for vertical reading and note-taking.
        </p>
      </div>
    </div>
  );
}
