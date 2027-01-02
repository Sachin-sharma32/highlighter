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

  // Make the WebView background truly transparent so the bunny floats cleanly over Windows apps.
  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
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

  function handleGotIt() {
    setBooped(true);
    window.setTimeout(() => {
      void hideDesktopBunnyOverlay();
      setBooped(false);
    }, 520);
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
      className="flex h-screen w-screen items-end justify-end overflow-hidden bg-transparent p-2 select-none"
    >
      <div className="flex items-end gap-1.5">
        {/* Speech card */}
        <div className="w-[264px] animate-fade-up rounded-lg border border-rule-2 bg-paper p-3 shadow-paper-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-mono text-[9.5px] font-medium uppercase tracking-[0.1em] text-accent-2">
              Keep in Mind
            </span>
            <button
              type="button"
              onClick={() => void hideDesktopBunnyOverlay()}
              aria-label="Dismiss Margin Bunny"
              className="flex h-5 w-5 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              <X size={11} />
            </button>
          </div>

          <p className="m-0 font-display text-[13.5px] leading-snug text-ink">
            {payload.text}
          </p>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-rule/70 pt-2">
            <button
              type="button"
              onClick={handleGotIt}
              className="inline-flex items-center gap-1 rounded-md bg-ink px-2.5 py-1 text-[11px] font-medium text-paper transition-colors hover:bg-ink-2"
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

        {/* Margin Hare illustration */}
        <button
          type="button"
          onClick={handleGotIt}
          title="Boop Margin Bunny"
          className="shrink-0 cursor-pointer border-0 bg-transparent p-0 outline-none"
        >
          <MarginHareSvg
            mood={booped ? "happy" : payload.mood}
            twitching={!booped}
            eyeOffset={{ x: 0, y: 0 }}
            className="h-[96px] w-[80px] drop-shadow-md"
          />
        </button>
      </div>
    </div>
  );
}
