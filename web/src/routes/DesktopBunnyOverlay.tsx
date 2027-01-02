import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Check, MoonStar, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { MarginHareSvg } from "@/components/MarginBunny";
import {
  buildPeekPayload,
  endOfLocalDayMs,
  type BunnyPeekPayload,
  type BunnyReminderItem,
} from "@/lib/bunny";
import {
  hideDesktopBunnyOverlay,
  openMainRoute,
  revealOverlayWindow,
  subscribeDesktopBunnySummon,
} from "@/lib/desktop";

const AUTO_HIDE_MS = 14_000;

export default function DesktopBunnyOverlay() {
  const config = useQuery(api.bunny.getConfig);
  const markShown = useMutation(api.bunny.markShown);
  const updateSettings = useMutation(api.bunny.updateSettings);

  const [payload, setPayload] = useState<BunnyPeekPayload | null>(null);
  const [booped, setBooped] = useState(false);
  const [hovered, setHovered] = useState(false);
  const lastIdRef = useRef<string | undefined>(undefined);
  const hideTimerRef = useRef<number | null>(null);
  const boopHideTimerRef = useRef<number | null>(null);
  const revealedRef = useRef(false);

  // Make the WebView background truly transparent with zero scrollbars so the bunny
  // sits completely flush against the right edge of the Windows screen.
  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, []);

  const activeReminders = useMemo<BunnyReminderItem[]>(() => {
    return (config?.reminders ?? [])
      .filter((r) => r.enabled)
      .map((r) => ({
        _id: r._id,
        text: r.text,
        enabled: r.enabled,
        order: r.order,
        createdAt: r.createdAt,
        lastShownAt: r.lastShownAt,
      }));
  }, [config?.reminders]);

  const pickNextPayload = useCallback(
    (reason: string) => {
      setBooped(false);
      if (activeReminders.length === 0) {
        setPayload({
          kind: reason === "break" ? "break" : "empty",
          subtitle: reason === "break" ? "Rest break" : "Keep in Mind",
          text:
            reason === "break"
              ? "Rest your eyes for a minute — stretch your shoulders and sip some water."
              : "Add your “Keep in Mind” habits in Tasks → Keep in Mind and I’ll nudge you right here.",
          mood: reason === "break" ? "break" : "normal",
        });
        return;
      }

      const next = buildPeekPayload({
        reminders: activeReminders,
        lastShownId: lastIdRef.current ?? null,
        reason:
          reason === "break"
            ? "break"
            : reason === "manual" || reason === "next"
              ? "manual"
              : "scheduled",
        now: Date.now(),
      });
      if (next) {
        setPayload(next);
        if (next.reminderId) {
          lastIdRef.current = next.reminderId;
          void markShown({ id: next.reminderId as Id<"bunnyReminders"> }).catch(
            () => {},
          );
        }
      }
    },
    [activeReminders, markShown],
  );

  // Populate initial reminder once config loads
  useEffect(() => {
    if (!config || payload) return;
    pickNextPayload("reminder");
  }, [config, payload, pickNextPayload]);

  // Reveal the native window only after the reminder payload is ready (no Loading flash)
  useEffect(() => {
    if (revealedRef.current || !payload) return;
    revealedRef.current = true;
    void revealOverlayWindow();
  }, [payload]);

  useEffect(() => {
    return () => {
      if (boopHideTimerRef.current !== null) {
        window.clearTimeout(boopHideTimerRef.current);
      }
    };
  }, []);

  // Listen for summons from Rust tray menu or DesktopCompanion
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;
    void subscribeDesktopBunnySummon((reason) => {
      if (active) pickNextPayload(reason);
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [pickNextPayload]);

  // Auto-hide after 14s unless hovered
  useEffect(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (!payload || hovered || booped) return;
    hideTimerRef.current = window.setTimeout(() => {
      void hideDesktopBunnyOverlay();
    }, AUTO_HIDE_MS);
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [booped, hovered, payload]);

  function handleDismissImmediate() {
    if (boopHideTimerRef.current !== null) {
      window.clearTimeout(boopHideTimerRef.current);
      boopHideTimerRef.current = null;
    }
    setBooped(false);
    void hideDesktopBunnyOverlay();
  }

  function handleGotIt() {
    setBooped(true);
    if (boopHideTimerRef.current !== null) {
      window.clearTimeout(boopHideTimerRef.current);
    }
    boopHideTimerRef.current = window.setTimeout(() => {
      boopHideTimerRef.current = null;
      setBooped(false);
      void hideDesktopBunnyOverlay();
    }, 160);
  }

  async function handleSnoozeToday() {
    try {
      await updateSettings({ snoozedUntil: endOfLocalDayMs() });
    } catch {
      /* ignore */
    }
    await hideDesktopBunnyOverlay();
  }

  async function handleManage() {
    await hideDesktopBunnyOverlay();
    await openMainRoute("/tasks");
  }

  if (!payload) return null;

  return (
    <div
      data-testid="desktop-bunny-overlay"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="fixed inset-0 flex select-none items-end justify-end overflow-hidden bg-transparent pb-0 pl-2 pr-0 pt-2"
    >
      <div className="flex items-end justify-end">
        {/* Speech card */}
        <div className="mb-2 mr-[-10px] w-[264px] animate-fade-up rounded-lg border border-rule-2 bg-paper p-3 shadow-paper-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-mono text-[9.5px] font-medium uppercase tracking-[0.1em] text-accent-2">
              Keep in Mind
            </span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handleDismissImmediate();
              }}
              aria-label="Dismiss Margin Bunny"
              data-testid="bunny-dismiss-close"
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              <X size={11} />
            </button>
          </div>

          <p className="m-0 whitespace-pre-wrap break-words font-display text-[13.5px] leading-snug text-ink">
            {payload.text}
          </p>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-rule/70 pt-2">
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handleGotIt();
              }}
              data-testid="bunny-got-it"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-ink px-2.5 py-1 text-[11px] font-medium text-paper transition-colors hover:bg-ink-2"
            >
              <Check size={11} />
              Got it
            </button>

            {activeReminders.length >= 2 && (
              <button
                type="button"
                onClick={() => pickNextPayload("next")}
                title="Show another reminder"
                className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 py-1 text-[11px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
              >
                <RefreshCw size={10} />
                Next
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSnoozeToday()}
              title="Snooze Margin Bunny for today"
              className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-[11px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
            >
              <MoonStar size={10} />
              Snooze
            </button>

            <button
              type="button"
              onClick={() => void handleManage()}
              title="Manage Keep in Mind reminders"
              aria-label="Manage Keep in Mind reminders"
              className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              <SlidersHorizontal size={11} />
            </button>
          </div>
        </div>

        {/* Margin Hare illustration flush against the right edge */}
        <button
          type="button"
          onClick={handleGotIt}
          title="Boop Margin Bunny"
          className="m-0 block shrink-0 cursor-pointer border-0 bg-transparent p-0 leading-none outline-none"
        >
          <MarginHareSvg
            mood={booped ? "happy" : payload.mood}
            twitching={!booped}
            eyeOffset={{ x: 0, y: 0 }}
            className="block h-[108px] w-[90px] drop-shadow-md"
          />
        </button>
      </div>
    </div>
  );
}
