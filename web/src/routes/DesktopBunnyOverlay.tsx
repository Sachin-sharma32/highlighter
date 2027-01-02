import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation, useQuery } from "convex/react";
import { Check, MoonStar, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { MarginHareSvg } from "@/components/MarginBunny";
import {
  buildPeekPayload,
  computeNextIntervalMs,
  DEFAULT_CUSTOM_INTERVAL_MINUTES,
  endOfLocalDayMs,
  shouldDismissForServerAck,
  writeBunnyNextPeekAt,
  type BunnyCadence,
  type BunnyMood,
  type BunnyPeekPayload,
  type BunnyReminderItem,
} from "@/lib/bunny";
import {
  getPendingDesktopBunnyReason,
  hideDesktopBunnyOverlay,
  openMainRoute,
  resizeDesktopBunnyOverlay,
  revealOverlayWindow,
  subscribeDesktopBunnySummon,
} from "@/lib/desktop";

type OverlayStage =
  | "hidden"
  | "ear-twitch"
  | "peeking"
  | "booped"
  | "retreating";

const AUTO_HIDE_MS = 14_000;
const EASTER_AUTO_HIDE_MS = 8_500;
const EAR_TWITCH_MS = 460;
const BOOP_MS = 520;
const RETREAT_MS = 300;
// Top (28px) + Bottom (36px) transparent shadow gutters so the card drop shadow
// feathers smoothly to 0% alpha well inside the native transparent HWND bounds.
const VERTICAL_SHADOW_GUTTER_PX = 64;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export default function DesktopBunnyOverlay() {
  const config = useQuery(api.bunny.getConfig);
  const pomodoroState = useQuery(api.pomodoro.getState, {});
  const markShown = useMutation(api.bunny.markShown);
  const updateSettings = useMutation(api.bunny.updateSettings);
  const acknowledgePeek = useMutation(api.bunny.acknowledgePeek);

  const [payload, setPayload] = useState<BunnyPeekPayload | null>(null);
  const [stage, setStage] = useState<OverlayStage>("hidden");
  const [hovered, setHovered] = useState(false);
  const [cycleTwitch, setCycleTwitch] = useState(false);
  const [eyeOffset, setEyeOffset] = useState({ x: 0, y: 0 });

  const contentWrapRef = useRef<HTMLDivElement | null>(null);
  const bunnyButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastIdRef = useRef<string | undefined>(undefined);
  const ackAtWhenShownRef = useRef<number>(0);
  const latestServerAckAtRef = useRef<number>(0);
  const initialSummonedRef = useRef(false);
  const pendingRevealRef = useRef(false);
  const lastMeasuredHeightRef = useRef<number>(0);
  const stageTimersRef = useRef<number[]>([]);

  const clearStageTimers = useCallback(() => {
    for (const id of stageTimersRef.current) {
      window.clearTimeout(id);
    }
    stageTimersRef.current = [];
  }, []);

  const scheduleStageTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    stageTimersRef.current.push(id);
    return id;
  }, []);

  // Force pure alpha transparency on html, body, and #root BEFORE first paint
  // so no solid paper background or rectangular edge ever appears behind the card.
  useLayoutEffect(() => {
    const rootEl = document.getElementById("root");
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    const prevRootBg = rootEl?.style.background ?? "";
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;

    document.documentElement.style.setProperty(
      "background",
      "transparent",
      "important",
    );
    document.body.style.setProperty("background", "transparent", "important");
    rootEl?.style.setProperty("background", "transparent", "important");
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";

    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
      if (rootEl) rootEl.style.background = prevRootBg;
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

  const cadence: BunnyCadence = (config?.cadence ?? "gentle") as BunnyCadence;
  const intervalMinutes: number =
    config?.intervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES;

  useEffect(() => {
    if (typeof config?.lastAckAt === "number") {
      latestServerAckAtRef.current = config.lastAckAt;
    }
  }, [config?.lastAckAt]);

  const beginEntrance = useCallback(() => {
    clearStageTimers();
    if (prefersReducedMotion()) {
      setStage("peeking");
      return;
    }
    setStage("ear-twitch");
    scheduleStageTimer(() => {
      setStage("peeking");
    }, EAR_TWITCH_MS);
  }, [clearStageTimers, scheduleStageTimer]);

  const pickNextPayload = useCallback(
    (reason: string, shouldRevealWindow: boolean) => {
      const next =
        activeReminders.length === 0
          ? ({
              kind: reason === "break" ? "break" : "empty",
              subtitle: reason === "break" ? "Pomodoro break" : "Keep in mind",
              text:
                reason === "break"
                  ? "Rest your eyes for a minute — stretch your shoulders and sip some water."
                  : "Add your “Keep in Mind” habits in Tasks → Keep in Mind and I’ll nudge you right here.",
              mood: reason === "break" ? "break" : "normal",
            } satisfies BunnyPeekPayload)
          : buildPeekPayload({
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

      if (!next) return;

      ackAtWhenShownRef.current = latestServerAckAtRef.current;
      setPayload(next);

      if (next.reminderId) {
        lastIdRef.current = next.reminderId;
        void markShown({ id: next.reminderId as Id<"bunnyReminders"> }).catch(
          () => {},
        );
      }

      if (shouldRevealWindow) {
        pendingRevealRef.current = true;
        beginEntrance();
      } else {
        setCycleTwitch(true);
        scheduleStageTimer(() => setCycleTwitch(false), 620);
      }
    },
    [activeReminders, beginEntrance, markShown, scheduleStageTimer],
  );

  // Measure the live card + bunny wrapper and dynamically resize the transparent
  // OS window BEFORE revealing (and whenever switching to a taller/shorter multiline
  // reminder), so multiline cards NEVER get cut off at the top!
  const syncWindowSizeAndReveal = useCallback(async () => {
    const el = contentWrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) return;

    const targetHeight = Math.ceil(rect.height + VERTICAL_SHADOW_GUTTER_PX);
    if (Math.abs(targetHeight - lastMeasuredHeightRef.current) >= 2) {
      lastMeasuredHeightRef.current = targetHeight;
      await resizeDesktopBunnyOverlay(targetHeight).catch(() => {});
    }

    if (pendingRevealRef.current) {
      pendingRevealRef.current = false;
      await revealOverlayWindow().catch(() => {});
    }
  }, []);

  useLayoutEffect(() => {
    if (!payload) return;
    const el = contentWrapRef.current;
    if (!el) return;

    void syncWindowSizeAndReveal();

    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      void syncWindowSizeAndReveal();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [payload, syncWindowSizeAndReveal]);

  // Populate the initial reminder once config finishes loading on cold launch.
  useEffect(() => {
    if (!config || initialSummonedRef.current) return;
    initialSummonedRef.current = true;
    void getPendingDesktopBunnyReason().then((reason) => {
      pickNextPayload(reason || "reminder", true);
    });
  }, [config, pickNextPayload]);

  // Listen for warm summons from Rust tray menu or DesktopCompanion.
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;
    void subscribeDesktopBunnySummon((reason) => {
      if (!active) return;
      initialSummonedRef.current = true;
      pickNextPayload(reason || "reminder", true);
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [pickNextPayload]);

  const retreatAndHide = useCallback(
    (opts?: {
      broadcastAck?: boolean;
      broadcastToMain?: boolean;
      immediate?: boolean;
    }) => {
      clearStageTimers();
      pendingRevealRef.current = false;

      if (opts?.broadcastAck) {
        const nextDelay =
          computeNextIntervalMs(cadence, undefined, intervalMinutes) ??
          undefined;
        if (nextDelay !== undefined) {
          writeBunnyNextPeekAt(
            cadence,
            intervalMinutes,
            Date.now() + nextDelay,
          );
        }
        void acknowledgePeek({ nextDelayMs: nextDelay }).catch(() => {});
      }

      const doHide = () => {
        setStage("hidden");
        setHovered(false);
        void hideDesktopBunnyOverlay(opts?.broadcastToMain ?? false);
      };

      if (opts?.immediate || prefersReducedMotion()) {
        doHide();
        return;
      }

      setStage("retreating");
      scheduleStageTimer(doHide, RETREAT_MS);
    },
    [
      acknowledgePeek,
      cadence,
      clearStageTimers,
      intervalMinutes,
      scheduleStageTimer,
    ],
  );

  // Synced dismissal: if the user acknowledges/dismisses/snoozes the bunny on
  // the website OR desktop main window, Convex updates `config.lastAckAt` and
  // this global overlay retreats immediately!
  useEffect(() => {
    if (stage === "hidden" || stage === "retreating") return;
    if (
      shouldDismissForServerAck(ackAtWhenShownRef.current, config?.lastAckAt)
    ) {
      retreatAndHide({ broadcastAck: false, broadcastToMain: false });
    }
  }, [config?.lastAckAt, retreatAndHide, stage]);

  // Respect focus: if a work Pomodoro starts while overlay is visible, tuck away.
  useEffect(() => {
    if (
      stage === "peeking" &&
      pomodoroState?.status === "running" &&
      pomodoroState?.phase === "work"
    ) {
      retreatAndHide({ broadcastAck: false, broadcastToMain: false });
    }
  }, [pomodoroState?.phase, pomodoroState?.status, retreatAndHide, stage]);

  // Auto-hide after 14s unless hovered or booped.
  useEffect(() => {
    if (stage !== "peeking" || hovered) return;
    const duration =
      payload?.kind === "easter-book" || payload?.kind === "easter-carrot"
        ? EASTER_AUTO_HIDE_MS
        : AUTO_HIDE_MS;
    const id = window.setTimeout(() => {
      retreatAndHide({ broadcastAck: false, broadcastToMain: false });
    }, duration);
    return () => window.clearTimeout(id);
  }, [hovered, payload?.kind, payload?.reminderId, retreatAndHide, stage]);

  // Subtle cursor eye-tracking matching the website/desktop in-app MarginBunny.
  useEffect(() => {
    if (stage !== "peeking" || prefersReducedMotion()) {
      setEyeOffset({ x: 0, y: 0 });
      return;
    }

    function onPointerMove(e: PointerEvent) {
      const btn = bunnyButtonRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.55;
      const cy = rect.top + rect.height * 0.48;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const maxPull = 2.4;
      const scale = Math.min(1, dist / 220) * maxPull;
      setEyeOffset({
        x: (dx / dist) * scale,
        y: (dy / dist) * scale,
      });
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, [stage]);

  useEffect(() => {
    return () => clearStageTimers();
  }, [clearStageTimers]);

  function handleDismissImmediate() {
    retreatAndHide({
      broadcastAck: true,
      broadcastToMain: true,
      immediate: true,
    });
  }

  function handleGotIt() {
    if (stage === "booped" || stage === "retreating" || stage === "hidden") {
      return;
    }
    clearStageTimers();
    setStage("booped");

    // Broadcast acknowledgment right away so website tabs & desktop app hide immediately.
    const nextDelay =
      computeNextIntervalMs(cadence, undefined, intervalMinutes) ?? undefined;
    if (nextDelay !== undefined) {
      writeBunnyNextPeekAt(cadence, intervalMinutes, Date.now() + nextDelay);
    }
    void acknowledgePeek({ nextDelayMs: nextDelay }).catch(() => {});

    scheduleStageTimer(() => {
      retreatAndHide({ broadcastAck: false, broadcastToMain: true });
    }, BOOP_MS);
  }

  async function handleSnoozeToday() {
    try {
      await updateSettings({ snoozedUntil: endOfLocalDayMs() });
    } catch {
      /* ignore */
    }
    retreatAndHide({
      broadcastAck: false,
      broadcastToMain: true,
      immediate: true,
    });
  }

  async function handleManage() {
    retreatAndHide({
      broadcastAck: true,
      broadcastToMain: true,
      immediate: true,
    });
    await openMainRoute("/tasks?tab=keep-in-mind");
  }

  if (!payload || stage === "hidden") return null;

  const isEarTwitch = stage === "ear-twitch";
  const isRetreating = stage === "retreating";
  const isBooped = stage === "booped";
  const showSlip = stage === "peeking" || stage === "booped";
  const effectiveMood: BunnyMood = isBooped ? "happy" : payload.mood;

  const bunnyTransform = isEarTwitch
    ? "translateX(62px)"
    : isRetreating
      ? "translateX(118%)"
      : "translateX(0px)";

  return (
    <div
      data-testid="desktop-bunny-overlay"
      data-stage={stage}
      data-mood={effectiveMood}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="fixed inset-0 flex select-none items-end justify-end overflow-hidden bg-transparent pb-9 pl-9 pr-0 pt-7"
    >
      <div
        ref={contentWrapRef}
        className="flex items-end justify-end bg-transparent"
      >
        {/* Margin paper slip card — matches website MarginBunny 1:1; card tilts on hover while text & buttons stay steady */}
        <div
          data-testid="margin-bunny-slip"
          className={`group/slip relative mb-2 mr-[-10px] w-[272px] p-3.5 transition-all duration-300 ease-out ${
            showSlip
              ? "translate-x-0 opacity-100"
              : "pointer-events-none translate-x-6 opacity-0"
          }`}
        >
          <div
            aria-hidden="true"
            data-testid="margin-bunny-slip-card"
            className={`pointer-events-none absolute inset-0 origin-bottom-right rounded-2xl border border-rule-2 bg-paper shadow-[0_6px_18px_rgba(40,24,10,0.14),0_2px_6px_rgba(40,24,10,0.07)] transition-transform duration-300 ease-out ${
              showSlip
                ? "-rotate-[1.2deg] scale-100 group-hover/slip:rotate-0"
                : "rotate-1 scale-95"
            }`}
          />
          <div className="relative z-10">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-accent-2">
                <span aria-hidden="true">☞</span>
                {isBooped ? "Noted!" : payload.subtitle}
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
                <X size={12} />
              </button>
            </div>

            <p
              data-testid="margin-bunny-text"
              className="m-0 max-h-[340px] overflow-y-auto whitespace-pre-wrap break-words font-display text-[14px] leading-snug text-ink"
            >
              {payload.text}
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-rule/70 pt-2.5">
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

              {activeReminders.length >= 2 && payload.kind === "reminder" && (
                <button
                  type="button"
                  onClick={() => pickNextPayload("next", false)}
                  title="Show another reminder"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 py-1 text-[11px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
                >
                  <RefreshCw size={10} />
                  Next
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleSnoozeToday()}
                title="Snooze Margin Bunny for today"
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-[11px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
              >
                <MoonStar size={10} />
                Snooze
              </button>

              <button
                type="button"
                onClick={() => void handleManage()}
                title="Manage Keep in Mind reminders"
                aria-label="Manage Keep in Mind reminders"
                className="ml-auto inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
              >
                <SlidersHorizontal size={11} />
              </button>
            </div>
          </div>
        </div>

        {/* Margin Hare illustration flush against the right screen edge */}
        <button
          ref={bunnyButtonRef}
          type="button"
          onClick={handleGotIt}
          title={isBooped ? "Noted!" : "Boop the Margin Bunny"}
          aria-label="Boop the Margin Bunny to acknowledge reminder"
          style={{
            transform: bunnyTransform,
            transition: isEarTwitch
              ? "transform 280ms ease-out"
              : isRetreating
                ? "transform 300ms cubic-bezier(0.4, 0, 1, 1)"
                : "transform 460ms cubic-bezier(0.34, 1.38, 0.64, 1)",
          }}
          className="m-0 block shrink-0 cursor-pointer border-0 bg-transparent p-0 leading-none outline-none"
        >
          <MarginHareSvg
            mood={effectiveMood}
            twitching={isEarTwitch || cycleTwitch || isBooped}
            eyeOffset={eyeOffset}
            className="block h-[108px] w-[90px] drop-shadow-[0_4px_10px_rgba(40,24,10,0.14)]"
          />
        </button>
      </div>
    </div>
  );
}
