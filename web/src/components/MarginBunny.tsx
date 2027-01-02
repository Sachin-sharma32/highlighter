import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useNavigate } from "react-router-dom";
import { Check, MoonStar, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useAppStore } from "@/store";
import { useIsMobile } from "@/hooks/useIsMobile";
import {
  hideDesktopBunnyOverlay,
  isDesktopApp,
  subscribeDesktopBunnyDismissed,
} from "@/lib/desktop";
import {
  buildPeekPayload,
  canAutoPeekNow,
  clearBunnyNextPeekAt,
  computeNextIntervalMs,
  DEFAULT_CUSTOM_INTERVAL_MINUTES,
  endOfLocalDayMs,
  getOrInitBunnyNextPeekAt,
  hasOpenBlockingModal,
  isUserActivelyTyping,
  readBunnyNextPeekAt,
  shouldDismissForServerAck,
  writeBunnyNextPeekAt,
  type BunnyCadence,
  type BunnyMood,
  type BunnyPeekPayload,
  type BunnyReminderItem,
} from "@/lib/bunny";

type BunnyStage = "hidden" | "ear-twitch" | "peeking" | "booped" | "retreating";

const AUTO_HIDE_MS = 14_000;
const EASTER_AUTO_HIDE_MS = 8_500;
const EAR_TWITCH_MS = 680;
const BOOP_MS = 560;
const RETREAT_MS = 320;
const SCHEDULE_POLL_MS = 10_000;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Compact bunny-ears icon for tabs, settings, and command palette. */
export function BunnyEarsIcon({
  size = 14,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M9.5 11.5C7.6 7.5 6.8 3.2 8.7 2.5C10.5 1.8 12 5.7 12.2 10.5" />
      <path d="M14.5 11.5C16.4 7.5 17.2 3.2 15.3 2.5C13.5 1.8 12 5.7 11.8 10.5" />
      <path d="M6.5 16.5C6.5 13 8.8 10.5 12 10.5C15.2 10.5 17.5 13 17.5 16.5C17.5 19.6 15.1 21.5 12 21.5C8.9 21.5 6.5 19.6 6.5 16.5Z" />
      <circle cx="9.8" cy="15.8" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="14.2" cy="15.8" r="0.8" fill="currentColor" stroke="none" />
      <path d="M11 18.2Q12 19.1 13 18.2" />
    </svg>
  );
}

/**
 * Hand-crafted editorial ink-and-paper Margin Hare SVG illustration.
 * Adapts to Light and Dark mode via Marginalia's CSS variables.
 */
export function MarginHareSvg({
  mood,
  twitching,
  eyeOffset,
  className = "",
}: {
  mood: BunnyMood;
  twitching: boolean;
  eyeOffset: { x: number; y: number };
  className?: string;
}) {
  const isSleepy = mood === "sleepy";
  const isHappy = mood === "happy";

  return (
    <svg
      width="90"
      height="108"
      viewBox="0 0 92 110"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${twitching ? "bunny-ears-twitching" : ""} ${isHappy ? "bunny-happy-bounce" : ""} ${className}`}
      aria-hidden="true"
    >
      {/* Happy boop sparkles */}
      {isHappy && (
        <g
          className="bunny-sparkle"
          stroke="var(--accent-color)"
          strokeWidth="1.6"
          strokeLinecap="round"
        >
          <path d="M26 24 L26 18 M23 21 L29 21" />
          <path d="M35 13 L35 9 M33 11 L37 11" />
          <circle
            cx="20"
            cy="32"
            r="1.4"
            fill="var(--accent-color)"
            stroke="none"
          />
        </g>
      )}

      {/* Late-night sleepy floating z */}
      {isSleepy && !isHappy && (
        <g className="bunny-sleepy-z" fill="var(--ink-3)">
          <text
            x="24"
            y="38"
            fontSize="10"
            fontFamily="var(--font-display)"
            fontStyle="italic"
          >
            z
          </text>
          <text
            x="17"
            y="29"
            fontSize="7.5"
            fontFamily="var(--font-display)"
            fontStyle="italic"
            opacity="0.7"
          >
            z
          </text>
        </g>
      )}

      {/* Left ear */}
      <g
        className="bunny-ear-left"
        style={
          isSleepy && !isHappy
            ? { transform: "rotate(-14deg)", transformOrigin: "48px 34px" }
            : undefined
        }
      >
        <path
          d="M49 36 C41 22 33 8 40 5 C47 2 53 16 55 34 Z"
          fill="var(--paper-2)"
          stroke="var(--ink)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M48 31 C43 21 38 12 42 10 C45 9 49 18 51 30 Z"
          fill="var(--accent-color)"
          fillOpacity="0.34"
        />
      </g>

      {/* Right ear */}
      <g
        className="bunny-ear-right"
        style={
          isSleepy && !isHappy
            ? { transform: "rotate(-8deg)", transformOrigin: "60px 32px" }
            : undefined
        }
      >
        <path
          d="M59 35 C57 20 56 5 64 5 C71 5 72 20 67 36 Z"
          fill="var(--paper-2)"
          stroke="var(--ink)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M60 31 C59 20 60 11 64 11 C68 11 68 20 65 31 Z"
          fill="var(--accent-color)"
          fillOpacity="0.34"
        />
      </g>

      {/* Body emerging from the right margin edge */}
      <path
        d="M92 64 C76 62 63 70 61 84 C60 95 69 104 92 104 Z"
        fill="var(--paper-2)"
        stroke="var(--ink)"
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {/* Head */}
      <path
        d="M35 55 C34 41 44 33 58 34 C72 35 80 44 80 56 C80 68 70 75 56 75 C43 75 35 67 35 55 Z"
        fill="var(--paper-2)"
        stroke="var(--ink)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Forehead fur tuft */}
      <path
        d="M49 35 Q53 30.5 56 34.5"
        stroke="var(--ink)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      {/* Warm terracotta cheek blush */}
      <ellipse
        cx="41"
        cy="60.5"
        rx="4.4"
        ry="2.5"
        fill="var(--accent-color)"
        fillOpacity="0.28"
      />
      <ellipse
        cx="66"
        cy="60.5"
        rx="4.4"
        ry="2.5"
        fill="var(--accent-color)"
        fillOpacity="0.28"
      />

      {/* Eyes (with subtle cursor tracking) */}
      <g
        transform={`translate(${eyeOffset.x.toFixed(1)}, ${eyeOffset.y.toFixed(1)})`}
      >
        {isHappy ? (
          <g
            stroke="var(--ink)"
            strokeWidth="2"
            strokeLinecap="round"
            fill="none"
          >
            <path d="M43 54 Q46.5 49.5 50 54" />
            <path d="M58 54 Q61.5 49.5 65 54" />
          </g>
        ) : isSleepy ? (
          <g
            stroke="var(--ink)"
            strokeWidth="1.8"
            strokeLinecap="round"
            fill="none"
          >
            <path d="M43 53.5 Q46.5 56.5 50 53.5" />
            <path d="M58 53.5 Q61.5 56.5 65 53.5" />
          </g>
        ) : (
          <g className="bunny-eye-lid">
            <circle cx="46.5" cy="53" r="3" fill="var(--ink)" />
            <circle cx="45.5" cy="51.9" r="1.05" fill="var(--paper)" />
            <circle cx="61.5" cy="53" r="3" fill="var(--ink)" />
            <circle cx="60.5" cy="51.9" r="1.05" fill="var(--paper)" />
          </g>
        )}
      </g>

      {/* Nose & smile */}
      <path
        d="M52 58.2 Q54 57.3 56 58.2 L54 60.6 Z"
        fill="var(--accent-color)"
      />
      <path
        d="M50.2 62.2 Q52.1 64.1 54 62.2 Q55.9 64.1 57.8 62.2"
        stroke="var(--ink)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Delicate ink whiskers */}
      <g
        stroke="var(--ink-3)"
        strokeWidth="1.15"
        strokeLinecap="round"
        opacity="0.7"
      >
        <path d="M36 58 L28 56.5" />
        <path d="M36 61.5 L29 62.5" />
        <path d="M74 58 L81 57" />
        <path d="M74 61.5 L80 62.5" />
      </g>

      {/* Context prop: tiny book */}
      {mood === "easter-book" && (
        <g transform="translate(33, 74)">
          <path
            d="M2 5 Q11 2 18 6 L18 19 Q11 16 2 19 Z"
            fill="var(--paper)"
            stroke="var(--ink)"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M18 6 Q25 2 33 5 L33 19 Q25 16 18 19 Z"
            fill="var(--paper)"
            stroke="var(--ink)"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M23 18 L23 24 L25 22 L27 24 L27 18"
            fill="var(--accent-color)"
          />
        </g>
      )}

      {/* Context prop: tiny terracotta carrot */}
      {mood === "easter-carrot" && (
        <g transform="translate(37, 76)">
          <path
            d="M15 4 C19 4 21 8 19 12 L9 22 C7.5 23.2 6 22 7 20 L13 7 C13.5 5.2 14 4 15 4 Z"
            fill="var(--accent-color)"
            fillOpacity="0.85"
            stroke="var(--ink)"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M17 5 Q20 1 23 3 M18 6 Q23 5 24 8"
            stroke="var(--hl-sage-ink)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Context prop: tiny warm teacup during Pomodoro break */}
      {mood === "break" && (
        <g transform="translate(36, 76)">
          <path
            d="M5 7 H21 V15 C21 18.5 18 21 13 21 C8 21 5 18.5 5 15 Z"
            fill="var(--paper)"
            stroke="var(--ink)"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M21 9 C24.5 9 24.5 15 21 15"
            stroke="var(--ink)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M10 4 Q9 2 11 0.5 M15 4 Q14 2 16 0.5"
            stroke="var(--accent-color)"
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity="0.8"
          />
        </g>
      )}

      {/* Front paw resting */}
      <path
        d="M57 81 C57 76 64 75 68 79 C70 82 67 87 61 86 C58 85.5 57 83.5 57 81 Z"
        fill="var(--paper-2)"
        stroke="var(--ink)"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      {/* Right paw gripping the viewport margin edge */}
      <path
        d="M91 71 C84 69 78 72 78 76 C78 80 84 81 91 79 Z"
        fill="var(--paper-2)"
        stroke="var(--ink)"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function MarginBunny() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const bunnySummonNonce = useAppStore((s) => s.bunnySummonNonce);
  const config = useQuery(api.bunny.getConfig);
  const pomodoroState = useQuery(api.pomodoro.getState, {});
  const markShown = useMutation(api.bunny.markShown);
  const updateSettings = useMutation(api.bunny.updateSettings);
  const ensureSchedule = useMutation(api.bunny.ensureSchedule);
  const claimPeek = useMutation(api.bunny.claimPeek);
  const acknowledgePeek = useMutation(api.bunny.acknowledgePeek);

  const [stage, setStage] = useState<BunnyStage>("hidden");
  const [payload, setPayload] = useState<BunnyPeekPayload | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [eyeOffset, setEyeOffset] = useState({ x: 0, y: 0 });
  const [cycleTwitch, setCycleTwitch] = useState(false);

  const bunnyButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastKeypressAtRef = useRef(0);
  const lastShownIdRef = useRef<string | null>(null);
  const ackAtWhenShownRef = useRef<number>(0);
  const latestServerAckAtRef = useRef<number>(0);
  const claimingRef = useRef(false);
  const ensuredScheduleKeyRef = useRef<string | null>(null);
  const prevSummonNonceRef = useRef(bunnySummonNonce);
  const prevPomodoroPhaseRef = useRef<string | undefined>(undefined);
  const prevPomodoroStatusRef = useRef<string | undefined>(undefined);
  const stageTimersRef = useRef<number[]>([]);

  const reminders = useMemo<BunnyReminderItem[]>(
    () => (config?.reminders ?? []) as BunnyReminderItem[],
    [config?.reminders],
  );
  const activeReminders = useMemo(
    () => reminders.filter((r) => r.enabled),
    [reminders],
  );
  const cadence: BunnyCadence = config?.cadence ?? "gentle";
  const intervalMinutes: number =
    config?.intervalMinutes ?? DEFAULT_CUSTOM_INTERVAL_MINUTES;
  const snoozedUntil = config?.snoozedUntil ?? null;
  const serverNextPeekAt = config?.nextPeekAt ?? null;
  const serverLastAckAt = config?.lastAckAt ?? null;
  const hasConfig = Boolean(config);
  const hasActiveReminders = activeReminders.length > 0;

  useEffect(() => {
    if (typeof serverLastAckAt === "number") {
      latestServerAckAtRef.current = serverLastAckAt;
    }
  }, [serverLastAckAt]);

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

  // Track recent keyboard typing so auto-peeks never interrupt writing flow.
  useEffect(() => {
    function onKeyDown() {
      lastKeypressAtRef.current = Date.now();
    }
    window.addEventListener("keydown", onKeyDown, { passive: true });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const startPeek = useCallback(
    (reason: "scheduled" | "break" | "manual") => {
      const nextPayload = buildPeekPayload({
        reminders,
        lastShownId: lastShownIdRef.current,
        reason,
      });
      if (!nextPayload) return;

      // Never allow both the in-app bunny and the desktop global overlay concurrently.
      if (isDesktopApp()) {
        void hideDesktopBunnyOverlay(false);
      }

      clearStageTimers();
      ackAtWhenShownRef.current = latestServerAckAtRef.current;
      setPayload(nextPayload);

      if (nextPayload.reminderId) {
        lastShownIdRef.current = nextPayload.reminderId;
        void markShown({
          id: nextPayload.reminderId as Id<"bunnyReminders">,
        }).catch(() => {});
      }

      const reduced = prefersReducedMotion();
      if (reduced) {
        setStage("peeking");
        return;
      }

      setStage("ear-twitch");
      scheduleStageTimer(() => {
        setStage("peeking");
      }, EAR_TWITCH_MS);
    },
    [clearStageTimers, markShown, reminders, scheduleStageTimer],
  );

  const broadcastAckToAllClients = useCallback(() => {
    const nextDelay =
      computeNextIntervalMs(cadence, undefined, intervalMinutes) ?? undefined;
    if (nextDelay !== undefined) {
      writeBunnyNextPeekAt(cadence, intervalMinutes, Date.now() + nextDelay);
    }
    if (isDesktopApp()) {
      void hideDesktopBunnyOverlay(false);
    }
    void acknowledgePeek({ nextDelayMs: nextDelay }).catch(() => {});
  }, [acknowledgePeek, cadence, intervalMinutes]);

  const retreatNow = useCallback(
    (broadcastAck = false) => {
      if (broadcastAck) {
        broadcastAckToAllClients();
      }
      clearStageTimers();
      setStage("retreating");
      scheduleStageTimer(() => {
        setStage("hidden");
        setPayload(null);
        setIsHovered(false);
      }, RETREAT_MS);
    },
    [broadcastAckToAllClients, clearStageTimers, scheduleStageTimer],
  );

  const handleBoop = useCallback(() => {
    if (stage === "booped" || stage === "retreating" || stage === "hidden") {
      return;
    }
    clearStageTimers();
    setStage("booped");
    // Broadcast acknowledgment immediately so global desktop overlay & other tabs hide too.
    broadcastAckToAllClients();
    scheduleStageTimer(() => {
      retreatNow(false);
    }, BOOP_MS);
  }, [
    broadcastAckToAllClients,
    clearStageTimers,
    retreatNow,
    scheduleStageTimer,
    stage,
  ]);

  const handleCycleAnother = useCallback(() => {
    if (activeReminders.length < 2) return;
    const nextPayload = buildPeekPayload({
      reminders,
      lastShownId: payload?.reminderId ?? lastShownIdRef.current,
      reason: "manual",
    });
    if (!nextPayload) return;
    setPayload(nextPayload);
    if (nextPayload.reminderId) {
      lastShownIdRef.current = nextPayload.reminderId;
      void markShown({
        id: nextPayload.reminderId as Id<"bunnyReminders">,
      }).catch(() => {});
    }
    setCycleTwitch(true);
    scheduleStageTimer(() => setCycleTwitch(false), 620);
  }, [
    activeReminders.length,
    markShown,
    payload?.reminderId,
    reminders,
    scheduleStageTimer,
  ]);

  const handleSnoozeToday = useCallback(async () => {
    if (isDesktopApp()) {
      void hideDesktopBunnyOverlay(false);
    }
    retreatNow(false);
    try {
      await updateSettings({ snoozedUntil: endOfLocalDayMs() });
      toast.success("Margin Bunny snoozed for today");
    } catch {
      toast.error("Couldn’t snooze Margin Bunny right now.");
    }
  }, [retreatNow, updateSettings]);

  const handleManage = useCallback(() => {
    retreatNow(true);
    navigate("/tasks?tab=keep-in-mind");
  }, [navigate, retreatNow]);

  // Cross-window / cross-tab synced dismissal: when acknowledged on the global
  // desktop overlay OR another Marginalia website tab, hide this bunny immediately!
  useEffect(() => {
    if (stage === "hidden" || stage === "retreating") return;
    if (shouldDismissForServerAck(ackAtWhenShownRef.current, serverLastAckAt)) {
      retreatNow(false);
    }
  }, [retreatNow, serverLastAckAt, stage]);

  // Manual summon listener (from Keep in Mind panel, Settings, or ⌘K).
  useEffect(() => {
    if (bunnySummonNonce !== prevSummonNonceRef.current) {
      prevSummonNonceRef.current = bunnySummonNonce;
      startPeek("manual");
    }
  }, [bunnySummonNonce, startPeek]);

  // Auto-hide timer while peeking (pauses cleanly when hovered).
  useEffect(() => {
    if (stage !== "peeking" || isHovered) return;
    const duration =
      payload?.kind === "easter-book" || payload?.kind === "easter-carrot"
        ? EASTER_AUTO_HIDE_MS
        : AUTO_HIDE_MS;
    const id = window.setTimeout(() => {
      retreatNow();
    }, duration);
    return () => window.clearTimeout(id);
  }, [isHovered, payload?.kind, payload?.reminderId, retreatNow, stage]);

  // Keep reactive scheduler inputs in refs so Convex query ticks, Pomodoro
  // updates, or route transitions NEVER clear and restart the countdown.
  const schedulerRef = useRef({
    hasConfig,
    cadence,
    intervalMinutes,
    snoozedUntil,
    serverNextPeekAt,
    pomodoroStatus: pomodoroState?.status,
    pomodoroPhase: pomodoroState?.phase,
    activeReminderCount: activeReminders.length,
    stage,
    startPeek,
    claimPeek,
  });
  useEffect(() => {
    schedulerRef.current = {
      hasConfig,
      cadence,
      intervalMinutes,
      snoozedUntil,
      serverNextPeekAt,
      pomodoroStatus: pomodoroState?.status,
      pomodoroPhase: pomodoroState?.phase,
      activeReminderCount: activeReminders.length,
      stage,
      startPeek,
      claimPeek,
    };
  }, [
    activeReminders.length,
    cadence,
    claimPeek,
    hasConfig,
    intervalMinutes,
    pomodoroState?.phase,
    pomodoroState?.status,
    serverNextPeekAt,
    snoozedUntil,
    stage,
    startPeek,
  ]);

  // Instant desktop IPC dismissal whenever the global overlay is summoned or dismissed.
  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void subscribeDesktopBunnyDismissed(() => {
      if (!active) return;
      if (schedulerRef.current.stage !== "hidden") {
        retreatNow(false);
      }
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [retreatNow]);

  // Keep local mirror aligned with shared Convex schedule, and ensure a server
  // schedule exists once when active reminders + scheduled cadence are configured.
  useEffect(() => {
    if (!hasConfig) return;
    if (!hasActiveReminders) {
      clearBunnyNextPeekAt();
      ensuredScheduleKeyRef.current = null;
      return;
    }
    const intervalMs = computeNextIntervalMs(
      cadence,
      undefined,
      intervalMinutes,
    );
    if (intervalMs === null) {
      clearBunnyNextPeekAt();
      return;
    }
    if (typeof serverNextPeekAt === "number") {
      writeBunnyNextPeekAt(cadence, intervalMinutes, serverNextPeekAt);
      return;
    }
    const ensureKey = `${cadence}:${intervalMinutes}`;
    if (ensuredScheduleKeyRef.current === ensureKey) return;
    ensuredScheduleKeyRef.current = ensureKey;
    void ensureSchedule({ nextDelayMs: intervalMs })
      .then((nextAt) => {
        if (typeof nextAt === "number") {
          writeBunnyNextPeekAt(cadence, intervalMinutes, nextAt);
        }
      })
      .catch(() => {
        getOrInitBunnyNextPeekAt(cadence, intervalMinutes);
      });
  }, [
    cadence,
    ensureSchedule,
    hasActiveReminders,
    hasConfig,
    intervalMinutes,
    serverNextPeekAt,
  ]);

  // Stable 10s heartbeat + focus/visibility check: uses Convex atomic `claimPeek`
  // so across all open website tabs, desktop app, and global overlay, AT MOST ONE
  // bunny ever appears per interval.
  useEffect(() => {
    const checkSchedule = async () => {
      if (claimingRef.current) return;
      const s = schedulerRef.current;
      if (!s.hasConfig || s.activeReminderCount === 0) return;
      if (s.stage !== "hidden") return;

      // Never claim an in-app peek in a hidden background browser tab, or in an
      // unfocused desktop main window (DesktopCompanion handles unfocused desktop
      // via the global overlay after a short grace period).
      if (typeof document !== "undefined") {
        if (document.hidden) return;
        if (isDesktopApp() && !document.hasFocus()) return;
      }

      const intervalMs = computeNextIntervalMs(
        s.cadence,
        undefined,
        s.intervalMinutes,
      );
      if (intervalMs === null) return;

      const now = Date.now();
      const targetAt =
        s.serverNextPeekAt ??
        readBunnyNextPeekAt(s.cadence, s.intervalMinutes, now);
      if (targetAt === null || now < targetAt) return;

      const allowed = canAutoPeekNow({
        cadence: s.cadence,
        snoozedUntil: s.snoozedUntil,
        now,
        pomodoroStatus: s.pomodoroStatus,
        pomodoroPhase: s.pomodoroPhase,
        isTyping: isUserActivelyTyping(
          document.activeElement,
          lastKeypressAtRef.current,
          now,
        ),
        hasOpenModal: hasOpenBlockingModal(document),
        activeReminderCount: s.activeReminderCount,
        reason: "scheduled",
      });

      if (!allowed) return;

      claimingRef.current = true;
      try {
        const nextDelay =
          computeNextIntervalMs(s.cadence, undefined, s.intervalMinutes) ??
          intervalMs;
        const result = await s.claimPeek({
          reason: "scheduled",
          nextDelayMs: nextDelay,
        });
        if (typeof result?.nextPeekAt === "number") {
          writeBunnyNextPeekAt(s.cadence, s.intervalMinutes, result.nextPeekAt);
        }
        if (result?.granted && schedulerRef.current.stage === "hidden") {
          schedulerRef.current.startPeek("scheduled");
        }
      } catch {
        // Ignore transient offline errors; next poll retries cleanly.
      } finally {
        claimingRef.current = false;
      }
    };

    const id = window.setInterval(() => {
      void checkSchedule();
    }, SCHEDULE_POLL_MS);
    const onVisibility = () => {
      if (!document.hidden) void checkSchedule();
    };
    window.addEventListener("focus", onVisibility);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onVisibility);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Pomodoro break awareness: hide if work focus starts; claim atomically when rest starts!
  useEffect(() => {
    const phase = pomodoroState?.phase;
    const status = pomodoroState?.status;
    const prevPhase = prevPomodoroPhaseRef.current;
    const prevStatus = prevPomodoroStatusRef.current;
    prevPomodoroPhaseRef.current = phase;
    prevPomodoroStatusRef.current = status;

    // Respect focus: if user starts a work Pomodoro while bunny is out, tuck away politely.
    if (status === "running" && phase === "work" && stage === "peeking") {
      retreatNow(false);
      return;
    }

    const enteredBreak =
      phase === "rest" &&
      status === "running" &&
      (prevPhase !== "rest" || prevStatus !== "running");

    if (!enteredBreak || !config) return;
    if (typeof document !== "undefined") {
      if (document.hidden) return;
      if (isDesktopApp() && !document.hasFocus()) return;
    }

    const now = Date.now();
    const allowed = canAutoPeekNow({
      cadence,
      snoozedUntil,
      now,
      pomodoroStatus: status,
      pomodoroPhase: phase,
      isTyping: isUserActivelyTyping(
        document.activeElement,
        lastKeypressAtRef.current,
        now,
      ),
      hasOpenModal: hasOpenBlockingModal(document),
      activeReminderCount: activeReminders.length,
      reason: "break",
    });

    if (!allowed || stage !== "hidden" || claimingRef.current) return;

    claimingRef.current = true;
    const nextDelay =
      computeNextIntervalMs(cadence, undefined, intervalMinutes) ?? undefined;
    void claimPeek({ reason: "break", nextDelayMs: nextDelay })
      .then((res) => {
        if (typeof res?.nextPeekAt === "number") {
          writeBunnyNextPeekAt(cadence, intervalMinutes, res.nextPeekAt);
        }
        if (res?.granted && schedulerRef.current.stage === "hidden") {
          schedulerRef.current.startPeek("break");
        }
      })
      .catch(() => {})
      .finally(() => {
        claimingRef.current = false;
      });
  }, [
    activeReminders.length,
    cadence,
    claimPeek,
    config,
    intervalMinutes,
    pomodoroState?.phase,
    pomodoroState?.status,
    retreatNow,
    snoozedUntil,
    stage,
  ]);

  // Subtle eye tracking toward cursor while peeking.
  useEffect(() => {
    if (stage !== "peeking") {
      setEyeOffset({ x: 0, y: 0 });
      return;
    }
    if (prefersReducedMotion()) return;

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

  // Cleanup stage timers on unmount.
  useEffect(() => {
    return () => clearStageTimers();
  }, [clearStageTimers]);

  if (stage === "hidden" || !payload) {
    return null;
  }

  const isEarTwitch = stage === "ear-twitch";
  const isRetreating = stage === "retreating";
  const isBooped = stage === "booped";
  const showSlip = stage === "peeking" || stage === "booped";
  const effectiveMood: BunnyMood = isBooped ? "happy" : payload.mood;

  const containerTransform = isEarTwitch
    ? "translateX(62px)"
    : isRetreating
      ? "translateX(118%)"
      : "translateX(0px)";

  // Mobile iPhone: Dynamic Island–style top floating warm-paper notification banner
  // so the Margin Bunny never collides with the Bottom Tab Bar, FAB, or TTS Mini-Player.
  if (isMobile) {
    return (
      <aside
        aria-live="polite"
        aria-label="Margin Bunny reminder"
        data-testid="margin-bunny"
        data-stage={stage}
        data-mood={effectiveMood}
        style={{ top: "calc(env(safe-area-inset-top, 0px) + 8px)" }}
        className="pointer-events-none fixed inset-x-0 z-50 flex justify-center px-3"
      >
        <div
          data-testid="margin-bunny-slip"
          className={`ios-glass-elevated pointer-events-auto flex w-full max-w-[400px] items-start gap-3 rounded-[20px] border border-rule-2 p-3.5 shadow-[0_12px_36px_rgba(25,14,5,0.22)] transition-all duration-300 ${
            isRetreating
              ? "-translate-y-8 scale-95 opacity-0"
              : "animate-ios-banner-drop opacity-100"
          }`}
        >
          <button
            ref={bunnyButtonRef}
            type="button"
            onClick={handleBoop}
            data-testid="margin-bunny-character"
            aria-label="Acknowledge Margin Bunny"
            className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-rule bg-paper-2 active:scale-90"
          >
            <BunnyEarsIcon size={24} className="text-accent-2" />
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-accent-2">
                {isBooped ? "Noted!" : payload.subtitle}
              </span>
              <button
                type="button"
                onClick={() => retreatNow(true)}
                aria-label="Dismiss Margin Bunny"
                className="flex h-6 w-6 items-center justify-center rounded-full text-ink-4 active:bg-paper-2"
              >
                <X size={13} />
              </button>
            </div>
            <p
              data-testid="margin-bunny-text"
              className="mt-0.5 whitespace-pre-wrap break-words font-display text-[15px] leading-snug text-ink"
            >
              {payload.text}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleBoop}
                data-testid="margin-bunny-got-it"
                className="inline-flex min-h-[30px] items-center gap-1 rounded-full bg-ink px-3 text-[12px] font-semibold text-paper active:scale-95"
              >
                <Check size={12} /> Got it
              </button>
              {activeReminders.length >= 2 && payload.kind === "reminder" && (
                <button
                  type="button"
                  onClick={handleCycleAnother}
                  data-testid="margin-bunny-next"
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-full border border-rule bg-paper-2 px-2.5 text-[12px] text-ink-2"
                >
                  <RefreshCw size={11} /> Next
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSnoozeToday()}
                data-testid="margin-bunny-snooze"
                className="inline-flex min-h-[30px] items-center gap-1 rounded-full border border-rule bg-paper px-2.5 text-[12px] text-ink-3"
              >
                <MoonStar size={11} /> Snooze
              </button>
              <button
                type="button"
                onClick={handleManage}
                data-testid="margin-bunny-manage"
                aria-label="Manage reminders"
                className="ml-auto flex h-7 w-7 items-center justify-center rounded-full text-ink-4 active:bg-paper-2"
              >
                <SlidersHorizontal size={13} />
              </button>
            </div>
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-live="polite"
      aria-label="Margin Bunny reminder"
      data-testid="margin-bunny"
      data-stage={stage}
      data-mood={effectiveMood}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocusCapture={() => setIsHovered(true)}
      onBlurCapture={() => setIsHovered(false)}
      className="pointer-events-none fixed bottom-20 right-0 z-40 flex items-end justify-end sm:bottom-24"
    >
      {/* Margin paper slip card — card backdrop tilts on hover while text & buttons stay steady */}
      <div
        data-testid="margin-bunny-slip"
        className={`group/slip pointer-events-auto relative mr-[-10px] mb-2 w-[min(272px,calc(100vw-96px))] p-3.5 transition-all duration-300 ease-out ${
          showSlip
            ? "translate-x-0 opacity-100"
            : "pointer-events-none translate-x-6 opacity-0"
        }`}
      >
        <div
          aria-hidden="true"
          data-testid="margin-bunny-slip-card"
          className={`pointer-events-none absolute inset-0 origin-bottom-right rounded-2xl border border-rule-2 bg-paper shadow-paper-3 transition-transform duration-300 ease-out ${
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
              onClick={() => retreatNow(true)}
              aria-label="Dismiss Margin Bunny"
              className="flex h-5 w-5 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              <X size={12} />
            </button>
          </div>

          <p
            data-testid="margin-bunny-text"
            className="whitespace-pre-wrap break-words font-display text-[14px] leading-snug text-ink"
          >
            {payload.text}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-rule/70 pt-2.5">
            <button
              type="button"
              onClick={handleBoop}
              data-testid="margin-bunny-got-it"
              className="inline-flex items-center gap-1 rounded-md bg-ink px-2.5 py-1 text-[11px] font-medium text-paper transition-colors hover:bg-ink-2"
            >
              <Check size={11} />
              Got it
            </button>

            {activeReminders.length >= 2 && payload.kind === "reminder" && (
              <button
                type="button"
                onClick={handleCycleAnother}
                data-testid="margin-bunny-next"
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
              data-testid="margin-bunny-snooze"
              title="Snooze Margin Bunny for today"
              className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-[11px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
            >
              <MoonStar size={10} />
              Snooze
            </button>

            <button
              type="button"
              onClick={handleManage}
              data-testid="margin-bunny-manage"
              title="Manage Keep in Mind reminders"
              aria-label="Manage Keep in Mind reminders"
              className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              <SlidersHorizontal size={11} />
            </button>
          </div>
        </div>
      </div>

      {/* Peeking bunny figure gripping the right viewport edge */}
      <button
        ref={bunnyButtonRef}
        type="button"
        onClick={handleBoop}
        data-testid="margin-bunny-character"
        title={isBooped ? "Noted!" : "Boop the Margin Bunny"}
        aria-label="Boop the Margin Bunny to acknowledge reminder"
        style={{
          transform: containerTransform,
          transition: isEarTwitch
            ? "transform 280ms ease-out"
            : isRetreating
              ? "transform 320ms cubic-bezier(0.4, 0, 1, 1)"
              : "transform 460ms cubic-bezier(0.34, 1.38, 0.64, 1)",
        }}
        className="pointer-events-auto relative shrink-0 cursor-pointer select-none focus-visible:outline-none"
      >
        <MarginHareSvg
          mood={effectiveMood}
          twitching={isEarTwitch || cycleTwitch || isBooped}
          eyeOffset={eyeOffset}
          className="drop-shadow-[0_4px_12px_rgba(40,24,10,0.14)]"
        />
      </button>
    </aside>
  );
}
