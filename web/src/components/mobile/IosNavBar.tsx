import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { ChevronLeft, Pause, Search, Sparkles } from "lucide-react";
import { api } from "../../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

function formatCompactClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Compact Live Activity–style Pomodoro pill shown in mobile headers whenever
 * a focus or rest timer is actively running or paused. Tapping opens the full
 * iOS Pomodoro sheet from anywhere in the app.
 */
export function MobileLivePomodoroPill() {
  const setPomodoroSheetOpen = useAppStore((s) => s.setPomodoroSheetOpen);
  const [now, setNow] = useState(() => Date.now());
  const todayKey = getLocalDateKey(new Date(now));
  const state = useQuery(api.pomodoro.getState, { todayKey });

  const status = state?.status ?? "idle";
  const phase = state?.phase ?? "work";

  useEffect(() => {
    if (status !== "running") return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [status, state?.endsAt]);

  if (status === "idle") return null;

  const totalMs =
    (phase === "work"
      ? (state?.workMinutes ?? 25)
      : (state?.restMinutes ?? 5)) * 60_000;
  const remainingMs =
    status === "running" && state?.endsAt
      ? Math.max(0, state.endsAt - now)
      : (state?.remainingMs ?? totalMs);

  return (
    <button
      type="button"
      data-testid="mobile-live-pomodoro-pill"
      onClick={() => setPomodoroSheetOpen(true)}
      aria-label={`Focus timer ${formatCompactClock(remainingMs)}`}
      className={cn(
        "ios-chrome inline-flex h-[32px] items-center gap-1.5 rounded-full border px-2.5 font-mono text-[11.5px] font-medium tabular-nums transition-transform active:scale-95",
        status === "running" && phase === "work"
          ? "border-accent/40 bg-accent-tint text-accent-2"
          : status === "running" && phase === "rest"
            ? "border-emerald-600/30 bg-hl-sage/60 text-hl-sage-ink"
            : "border-rule-2 bg-paper-2 text-ink-2",
      )}
    >
      {status === "running" ? (
        <span
          className={cn(
            "h-1.5 w-1.5 animate-pulse rounded-full",
            phase === "rest" ? "bg-emerald-600" : "bg-accent",
          )}
        />
      ) : (
        <Pause size={10} className="shrink-0" />
      )}
      <span>{formatCompactClock(remainingMs)}</span>
    </button>
  );
}

/**
 * Standard right-side iOS utility buttons on root screens:
 * Live Pomodoro pill (when active) · Ask Marginalia AI · User Avatar (Settings).
 */
export function IosRootUtilities({ extra }: { extra?: React.ReactNode }) {
  const user = useQuery(api.users.currentUser);
  const setAiDialogOpen = useAppStore((s) => s.setAiDialogOpen);
  const openSettings = useAppStore((s) => s.openSettings);

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n: string) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "M";

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <MobileLivePomodoroPill />
      {extra}
      <button
        type="button"
        onClick={() => setAiDialogOpen(true)}
        aria-label="Ask Marginalia"
        data-testid="mobile-ask-ai-button"
        className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full border border-rule/80 bg-paper/90 text-accent-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-transform active:scale-90"
      >
        <Sparkles size={16} />
      </button>
      <button
        type="button"
        onClick={() => openSettings()}
        aria-label="Settings and account"
        data-testid="mobile-profile-button"
        className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full transition-transform active:scale-90"
      >
        <Avatar className="h-[30px] w-[30px] ring-1 ring-rule">
          <AvatarImage src={user?.image ?? ""} />
          <AvatarFallback className="bg-[oklch(68%_0.09_40)] text-[11px] font-semibold text-paper">
            {initials}
          </AvatarFallback>
        </Avatar>
      </button>
    </div>
  );
}

/**
 * Native iOS `< Back` navigation button with generous 44px touch height.
 */
export function IosBackButton({
  label = "Back",
  onClick,
  testId,
}: {
  label?: string;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="ios-chrome -ml-2 inline-flex min-h-[44px] max-w-[140px] items-center gap-0.5 rounded-lg px-1.5 text-[16px] font-normal text-accent-2 transition-opacity active:opacity-55"
    >
      <ChevronLeft size={23} strokeWidth={2.2} className="-mr-0.5 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

/**
 * Reusable scroll-collapse hook powered by `IntersectionObserver` so Large Titles
 * collapse smoothly into the sticky frosted navigation bar at 60fps with zero
 * scroll-event thrashing.
 */
export function useCollapsibleTitle() {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setCollapsed(!entry.isIntersecting);
      },
      { threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { sentinelRef, collapsed };
}

/**
 * Sticky frosted iOS Navigation Bar (`44px + env(safe-area-inset-top)`).
 * When paired with `IosLargeTitle`, the centered title and bottom hairline fade
 * in smoothly as soon as the large title scrolls underneath.
 */
export function IosNavBar({
  title,
  collapsed = true,
  left,
  center,
  right,
  transparentWhenExpanded = false,
  className,
}: {
  title?: string;
  collapsed?: boolean;
  left?: React.ReactNode;
  center?: React.ReactNode;
  right?: React.ReactNode;
  transparentWhenExpanded?: boolean;
  className?: string;
}) {
  const showGlass = collapsed || !transparentWhenExpanded;
  return (
    <header
      className={cn(
        "ios-chrome pt-safe sticky top-0 z-30 shrink-0 transition-[background-color,border-color] duration-200",
        showGlass ? "ios-glass" : "bg-transparent",
        collapsed ? "ios-hairline-b" : "border-b border-transparent",
        className,
      )}
    >
      <div className="grid h-[44px] grid-cols-[1fr_auto_1fr] items-center gap-2 px-4">
        <div className="flex min-w-0 items-center justify-start">{left}</div>
        <div
          className={cn(
            "min-w-0 max-w-[54vw] text-center transition-all duration-200",
            collapsed
              ? "translate-y-0 opacity-100"
              : "pointer-events-none translate-y-1 opacity-0",
          )}
        >
          {center ??
            (title ? (
              <span className="block truncate font-display text-[17px] font-semibold tracking-[-0.015em] text-ink">
                {title}
              </span>
            ) : null)}
        </div>
        <div className="flex min-w-0 items-center justify-end">{right}</div>
      </div>
    </header>
  );
}

/**
 * Editorial Fraunces Large Title + optional rounded iOS Search pill.
 * Place at the top of a scrolling mobile screen and pass `sentinelRef` from
 * `useCollapsibleTitle()`.
 */
export function IosLargeTitle({
  title,
  subtitle,
  right,
  showSearch = false,
  searchPlaceholder = "Search library…",
  sentinelRef,
  className,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  showSearch?: boolean;
  searchPlaceholder?: string;
  sentinelRef?: React.RefObject<HTMLDivElement | null>;
  className?: string;
}) {
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);

  return (
    <div className={cn("px-4 pb-3 pt-1", className)}>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="m-0 truncate font-display text-[32px] font-semibold leading-[1.12] tracking-[-0.025em] text-ink">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-0.5 truncate text-[13px] text-ink-4">{subtitle}</p>
          )}
        </div>
        {right && <div className="shrink-0 pb-0.5">{right}</div>}
      </div>

      {/* Sentinel positioned right beneath the large title text */}
      {sentinelRef && (
        <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
      )}

      {showSearch && (
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          data-testid="mobile-search-pill"
          className="ios-chrome mt-3 flex h-[38px] w-full items-center gap-2 rounded-[11px] bg-[var(--ios-fill-track)] px-3 text-[15px] text-ink-4 transition-colors active:opacity-75"
        >
          <Search size={15} className="shrink-0 text-ink-4" />
          <span className="truncate">{searchPlaceholder}</span>
        </button>
      )}
    </div>
  );
}
