import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  History,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  SkipForward,
  Timer,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useAppStore } from "@/store";
import { usePomodoroMediaSession } from "@/lib/pomodoroMediaSession";
import { usePomodoroPip } from "@/lib/usePomodoroPip";
import { friendlyErrorMessage } from "@/lib/errors";
import { triggerInkFlourish } from "@/lib/easterEggs";
import {
  isDesktopApp,
  rearmDesktopFocusHud,
  setDesktopFocusHudTimerActive,
  toggleDesktopFocusHud,
} from "@/lib/desktop";
import { cn } from "@/lib/utils";

type ViewTab = "timer" | "history";

const PRESETS = [
  { work: 15, rest: 3, label: "15 / 3" },
  { work: 25, rest: 5, label: "25 / 5" },
  { work: 50, rest: 10, label: "50 / 10" },
] as const;

function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTzOffsetMinutes(): number {
  // JS returns minutes behind UTC (e.g. -330 for IST); flip sign so UTC+5:30 = +330.
  return -new Date().getTimezoneOffset();
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function formatDateHeading(dateKey: string, todayKey: string): string {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = getLocalDateKey(yesterday);

  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(y, (m ?? 1) - 1, d ?? 1);
  const short = dt.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

  if (dateKey === todayKey) return `Today · ${short}`;
  if (dateKey === yesterdayKey) return `Yesterday · ${short}`;
  return dt.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: y !== new Date().getFullYear() ? "numeric" : undefined,
  });
}

function formatTimeRange(startedAt: number, completedAt: number): string {
  const opts: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
  };
  return `${new Date(startedAt).toLocaleTimeString([], opts)}–${new Date(
    completedAt,
  ).toLocaleTimeString([], opts)}`;
}

/** Gentle two-note Web Audio chime when a session completes (no asset files). */
function playChime(kind: "work-done" | "rest-done") {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = kind === "work-done" ? [523.25, 659.25] : [659.25, 523.25];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const t0 = ctx.currentTime + idx * 0.16;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.11, t0 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.65);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1200);
  } catch {
    // AudioContext may be blocked until user interaction; ignore silently.
  }
}

function ProgressRing({
  progress,
  phase,
  paused,
  children,
}: {
  progress: number;
  phase: "work" | "rest";
  paused: boolean;
  children: React.ReactNode;
}) {
  const size = 166;
  const stroke = 5;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, progress));
  const dashOffset = circumference * (1 - clamped);

  return (
    <div
      className="relative mx-auto flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--paper-3)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={
            paused
              ? "var(--ink-4)"
              : phase === "rest"
                ? "oklch(54% 0.12 145)"
                : "var(--accent-color)"
          }
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-[stroke-dashoffset,stroke] duration-300 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        {children}
      </div>
    </div>
  );
}

export function PomodoroWidget({
  variant = "default",
}: {
  variant?: "default" | "sidebar";
} = {}) {
  const openSettings = useAppStore((s) => s.openSettings);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ViewTab>("timer");
  const [customOpen, setCustomOpen] = useState(false);
  const [workDraft, setWorkDraft] = useState("25");
  const [restDraft, setRestDraft] = useState("5");
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const todayKey = getLocalDateKey(new Date(now));
  const state = useQuery(api.pomodoro.getState, { todayKey });
  const history = useQuery(api.pomodoro.getHistory, open ? {} : "skip");
  const notifSettings = useQuery(api.notifications.getSettings);

  const startTimer = useMutation(api.pomodoro.start);
  const pauseTimer = useMutation(api.pomodoro.pause);
  const resumeTimer = useMutation(api.pomodoro.resume);
  const resetTimer = useMutation(api.pomodoro.reset);
  const skipPhase = useMutation(api.pomodoro.skipPhase);
  const updateDurations = useMutation(api.pomodoro.updateDurations);

  const phase = state?.phase ?? "work";
  const status = state?.status ?? "idle";
  const workMinutes = state?.workMinutes ?? 25;
  const restMinutes = state?.restMinutes ?? 5;
  const completedToday = state?.completedToday ?? 0;
  const minutesToday = state?.minutesToday ?? 0;

  const prevSnapshotRef = useRef<{
    phase: "work" | "rest";
    status: "idle" | "running" | "paused";
    timerVersion: number;
  } | null>(null);
  const originalTitleRef = useRef<string>(
    typeof document !== "undefined" ? document.title : "Marginalia",
  );

  // Sync custom inputs when durations update from backend.
  useEffect(() => {
    setWorkDraft(String(workMinutes));
    setRestDraft(String(restMinutes));
  }, [workMinutes, restMinutes]);

  // Smooth 1-second tick only while running.
  useEffect(() => {
    if (status !== "running") return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [status, state?.endsAt]);

  // Detect automatic server-triggered phase transitions to play a gentle chime
  // and show an immediate toast on the active tab.
  useEffect(() => {
    if (!state) return;
    const prev = prevSnapshotRef.current;
    prevSnapshotRef.current = {
      phase: state.phase,
      status: state.status,
      timerVersion: state.timerVersion,
    };
    if (!prev || prev.timerVersion === state.timerVersion) return;

    // Work auto-completed -> Rest auto-started
    if (
      prev.status === "running" &&
      prev.phase === "work" &&
      state.phase === "rest" &&
      state.status === "running"
    ) {
      playChime("work-done");
      triggerInkFlourish("pomodoro");
      toast.success(
        `Focus session complete (#${state.completedToday} today) — starting ${state.restMinutes}m rest.`,
      );
    }

    // Rest auto-completed -> Idle Work (waiting for user)
    if (
      prev.status === "running" &&
      prev.phase === "rest" &&
      state.phase === "work" &&
      state.status === "idle"
    ) {
      playChime("rest-done");
      toast.info(
        `Rest complete — ready for your next ${state.workMinutes}m focus session.`,
      );
    }
  }, [state]);

  const totalMs = (phase === "work" ? workMinutes : restMinutes) * 60_000;
  const remainingMs =
    status === "running" && state?.endsAt
      ? Math.max(0, state.endsAt - now)
      : (state?.remainingMs ?? totalMs);
  const progress = totalMs > 0 ? 1 - remainingMs / totalMs : 0;

  // Keep browser tab title updated while timer runs.
  useEffect(() => {
    if (status === "running") {
      const label = phase === "rest" ? "Rest" : "Focus";
      document.title = `${formatClock(remainingMs)} · ${label} — Marginalia`;
    } else {
      document.title = originalTitleRef.current || "Marginalia";
    }
  }, [phase, remainingMs, status]);

  useEffect(() => {
    const saved = originalTitleRef.current;
    return () => {
      document.title = saved || "Marginalia";
    };
  }, []);

  const hasPushOnDevice = Boolean(notifSettings?.subscriptions?.length);

  // Sync running/paused timer onto iPhone Lock Screen & Windows Media Overlay
  // (real live countdown + Pause/Play, Reset, and Skip controls).
  const { unlockAudio } = usePomodoroMediaSession({
    status,
    phase,
    remainingMs,
    totalMs,
    completedToday,
    onPlay: () => {
      if (status !== "running") void handlePrimaryAction();
    },
    onPause: () => {
      if (status === "running") void handlePrimaryAction();
    },
    onReset: () => void handleReset(),
    onSkip: () => void handleSkip(),
  });

  // Always-on-top floating mini timer pill (Chrome/Edge Document PiP).
  const pip = usePomodoroPip({
    phase,
    status,
    remainingMs,
    totalMs,
    onPlayPause: () => void handlePrimaryAction(),
    onReset: () => void handleReset(),
    onSkip: () => void handleSkip(),
  });

  // Broadcast live Convex Pomodoro state straight to the Chrome extension
  // content script so the floating Tasks pill syncs instantaneously (<10ms).
  useEffect(() => {
    if (!state) return;
    window.postMessage(
      {
        source: "marginalia-web",
        type: "POMODORO_SYNC",
        state: { ...state, syncedAt: Date.now() },
      },
      window.location.origin,
    );
  }, [state]);

  // Build 14-day activity bars for the History tab.
  const last14Days = useMemo(() => {
    const counts = new Map<string, number>();
    for (const day of history?.days ?? []) {
      counts.set(day.dateKey, day.count);
    }
    const items: Array<{ key: string; label: string; count: number }> = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = getLocalDateKey(d);
      items.push({
        key,
        label: d.toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
        }),
        count: counts.get(key) ?? 0,
      });
    }
    return items;
  }, [history?.days]);

  const maxBarCount = Math.max(1, ...last14Days.map((d) => d.count));

  async function handlePrimaryAction() {
    try {
      const tz = getTzOffsetMinutes();
      if (status === "running") {
        await pauseTimer({});
      } else if (status === "paused") {
        // Unlock silent audio synchronously inside the tap/click gesture for iOS/Windows.
        unlockAudio();
        await resumeTimer({ tzOffsetMinutes: tz });
        void rearmDesktopFocusHud().catch(() => {});
      } else {
        unlockAudio();
        await startTimer({ phase, tzOffsetMinutes: tz });
        void rearmDesktopFocusHud().catch(() => {});
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not update timer."));
    }
  }

  async function handleReset() {
    try {
      await resetTimer({ phase });
      void setDesktopFocusHudTimerActive(false).catch(() => {});
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not reset timer."));
    }
  }

  async function handleSkip() {
    try {
      await skipPhase({ tzOffsetMinutes: getTzOffsetMinutes() });
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not switch session."));
    }
  }

  async function applyDurations(work: number, rest: number) {
    try {
      await updateDurations({
        workMinutes: work,
        restMinutes: rest,
        tzOffsetMinutes: getTzOffsetMinutes(),
      });
      setCustomOpen(false);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save durations."));
    }
  }

  const isSidebar = variant === "sidebar";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {isSidebar ? (
          <button
            type="button"
            data-testid="pomodoro-trigger"
            title={
              status === "running"
                ? `${phase === "rest" ? "Rest" : "Focus"} timer running`
                : "Pomodoro focus timer"
            }
            aria-label="Pomodoro focus timer"
            className={cn(
              "mx-2 flex w-[calc(100%-16px)] items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] outline-none transition-all duration-150 ease-out focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4",
              status === "running" && phase === "work"
                ? "bg-accent-tint font-medium text-ink"
                : status === "running" && phase === "rest"
                  ? "bg-hl-sage/55 font-medium text-hl-sage-ink"
                  : status === "paused"
                    ? "bg-paper font-medium text-ink shadow-paper-1"
                    : "text-ink-3 hover:bg-paper-3 hover:text-ink-2",
            )}
          >
            {status === "running" ? (
              <>
                <span
                  className={cn(
                    "ml-0.5 h-2 w-2 shrink-0 animate-pulse rounded-full",
                    phase === "rest" ? "bg-emerald-600" : "bg-accent",
                  )}
                />
                <span className="flex-1 truncate">
                  {phase === "rest" ? "Break timer" : "Focus timer"}
                </span>
                <span className="font-mono text-[11px] font-medium tabular-nums text-ink">
                  {formatClock(remainingMs)}
                </span>
              </>
            ) : status === "paused" ? (
              <>
                <Pause size={13} className="shrink-0 text-accent-2" />
                <span className="flex-1 truncate">Timer paused</span>
                <span className="font-mono text-[11px] tabular-nums text-ink-2">
                  {formatClock(remainingMs)}
                </span>
              </>
            ) : (
              <>
                <Timer size={13} className="shrink-0 text-ink-4" />
                <span className="flex-1 truncate">Pomodoro timer</span>
                {completedToday > 0 && (
                  <span className="font-mono text-[10px] tabular-nums text-ink-4">
                    {completedToday}
                  </span>
                )}
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            data-testid="pomodoro-trigger"
            title={
              status === "running"
                ? `${phase === "rest" ? "Rest" : "Focus"} timer running`
                : "Pomodoro focus timer"
            }
            aria-label="Pomodoro focus timer"
            className={cn(
              "flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs outline-none transition-all duration-150 ease-out focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4",
              status === "running" && phase === "work"
                ? "border-accent/45 bg-accent-tint text-ink"
                : status === "running" && phase === "rest"
                  ? "border-emerald-600/30 bg-hl-sage/55 text-hl-sage-ink"
                  : status === "paused"
                    ? "border-rule-2 bg-paper-2 text-ink-2"
                    : "border-rule bg-paper text-ink-2 hover:border-rule-2 hover:bg-paper-2 hover:text-ink",
            )}
          >
            {status === "running" ? (
              <>
                <span
                  className={cn(
                    "h-1.5 w-1.5 animate-pulse rounded-full",
                    phase === "rest" ? "bg-emerald-600" : "bg-accent",
                  )}
                />
                <span className="font-mono text-[11px] font-medium tabular-nums">
                  {formatClock(remainingMs)}
                </span>
              </>
            ) : status === "paused" ? (
              <>
                <Pause size={11} className="text-ink-3" />
                <span className="font-mono text-[11px] tabular-nums">
                  {formatClock(remainingMs)}
                </span>
              </>
            ) : (
              <>
                <Timer size={13} className="text-ink-3" />
                {completedToday > 0 ? (
                  <span className="font-mono text-[11px] tabular-nums text-ink-2">
                    {completedToday}
                  </span>
                ) : (
                  <span className="hidden xl:inline">Focus</span>
                )}
              </>
            )}
          </button>
        )}
      </PopoverTrigger>

      <PopoverContent
        side={isSidebar ? "right" : "bottom"}
        align="end"
        sideOffset={isSidebar ? 10 : 8}
        onCloseAutoFocus={(e) => e.preventDefault()}
        data-testid="pomodoro-popover"
        className="w-[336px] overflow-hidden rounded-2xl border-rule-2 bg-paper p-0 font-ui shadow-paper-3"
      >
        {/* Top segmented tabs */}
        <div className="flex items-center justify-between border-b border-rule px-3.5 py-2.5">
          <div className="inline-flex items-center rounded-lg border border-rule bg-paper-2 p-0.5">
            <button
              type="button"
              onClick={() => setTab("timer")}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium outline-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4",
                tab === "timer"
                  ? "bg-paper text-ink shadow-sm"
                  : "text-ink-3 hover:text-ink",
              )}
            >
              <Timer size={11} />
              Timer
            </button>
            <button
              type="button"
              onClick={() => setTab("history")}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium outline-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4",
                tab === "history"
                  ? "bg-paper text-ink shadow-sm"
                  : "text-ink-3 hover:text-ink",
              )}
            >
              <History size={11} />
              History
            </button>
          </div>
          <span className="font-mono text-[10px] tabular-nums text-ink-4">
            {completedToday} today
          </span>
        </div>

        {tab === "timer" ? (
          <div className="space-y-4 px-4 pb-4 pt-5">
            {/* Circular countdown */}
            <ProgressRing
              progress={progress}
              phase={phase}
              paused={status === "paused"}
            >
              <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.16em] text-ink-4">
                {status === "paused"
                  ? "Paused"
                  : phase === "rest"
                    ? "Rest"
                    : status === "running"
                      ? "Focus"
                      : "Ready"}
              </span>
              <span
                data-testid="pomodoro-clock"
                className="mt-0.5 font-mono text-[32px] font-medium leading-none tracking-tight tabular-nums text-ink"
              >
                {formatClock(remainingMs)}
              </span>
              <span className="mt-1.5 font-mono text-[9.5px] text-ink-4">
                {phase === "rest"
                  ? `Next: ${workMinutes}m focus`
                  : `Auto-rest: ${restMinutes}m`}
              </span>
            </ProgressRing>

            {/* Primary controls */}
            <div className="flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleReset()}
                title="Reset current session"
                aria-label="Reset current session"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-rule bg-paper-2 text-ink-3 outline-none transition-colors hover:border-ink-4 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4"
              >
                <RotateCcw size={13} />
              </button>
              <button
                type="button"
                data-testid="pomodoro-start-pause"
                onClick={() => void handlePrimaryAction()}
                className={cn(
                  "inline-flex h-9 min-w-[132px] items-center justify-center gap-1.5 rounded-lg px-5 text-xs font-medium outline-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4",
                  status === "running"
                    ? "border border-rule-2 bg-paper-2 text-ink hover:bg-paper-3"
                    : phase === "rest"
                      ? "bg-emerald-700 text-white hover:bg-emerald-800"
                      : "bg-ink text-paper hover:bg-ink-2",
                )}
              >
                {status === "running" ? (
                  <>
                    <Pause size={12} className="fill-current" />
                    Pause
                  </>
                ) : status === "paused" ? (
                  <>
                    <Play size={12} className="fill-current" />
                    Resume
                  </>
                ) : (
                  <>
                    <Play size={12} className="fill-current" />
                    {phase === "rest" ? "Start rest" : "Start focus"}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleSkip()}
                title={phase === "work" ? "Switch to rest" : "Switch to focus"}
                aria-label={
                  phase === "work" ? "Switch to rest" : "Switch to focus"
                }
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-rule bg-paper-2 text-ink-3 outline-none transition-colors hover:border-ink-4 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4"
              >
                <SkipForward size={13} />
              </button>
            </div>

            {/* Always-on-top floating HUD / mini pill & iOS Lock Screen tap trigger */}
            {(isDesktopApp() || pip.supported || status === "running") && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {isDesktopApp() && (
                  <button
                    type="button"
                    data-testid="pomodoro-desktop-hud-toggle"
                    onClick={() => {
                      setOpen(false);
                      void toggleDesktopFocusHud();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-paper-2 px-3 py-1 font-mono text-[10px] text-ink-3 transition-colors hover:border-ink-4 hover:text-ink"
                    title="Open always-on-top Windows Focus & To-Do HUD over all apps"
                  >
                    <PictureInPicture2 size={11} />
                    Desktop Focus HUD
                  </button>
                )}
                {!isDesktopApp() && pip.supported && (
                  <button
                    type="button"
                    data-testid="pomodoro-pip-toggle"
                    onClick={() =>
                      pip.isOpen ? pip.closePip() : void pip.openPip()
                    }
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 font-mono text-[10px] transition-colors",
                      pip.isOpen
                        ? "border-accent/50 bg-accent-tint text-ink"
                        : "border-rule bg-paper-2 text-ink-3 hover:border-ink-4 hover:text-ink",
                    )}
                    title="Float a tiny always-on-top countdown pill over all Windows apps"
                  >
                    <PictureInPicture2 size={11} />
                    {pip.isOpen ? "Close floating pill" : "Float on top"}
                  </button>
                )}
                {status === "running" && (
                  <button
                    type="button"
                    onClick={() => {
                      unlockAudio();
                      toast.success("Activated lock-screen controls");
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-rule bg-paper-2 px-2.5 py-1 font-mono text-[10px] text-ink-3 transition-colors hover:border-ink-4 hover:text-ink"
                    title="Tap if you started the timer on another device and want lock-screen controls here"
                  >
                    Lock screen
                  </button>
                )}
              </div>
            )}

            {/* Duration presets */}
            <div className="space-y-2 border-t border-dashed border-rule pt-3">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  {PRESETS.map((p) => {
                    const active =
                      workMinutes === p.work && restMinutes === p.rest;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        disabled={status === "running"}
                        onClick={() => void applyDurations(p.work, p.rest)}
                        className={cn(
                          "rounded-md border px-2 py-1 font-mono text-[10px] transition-colors disabled:opacity-45",
                          active
                            ? "border-accent/50 bg-accent-tint font-medium text-ink"
                            : "border-rule bg-paper-2 text-ink-3 hover:text-ink",
                        )}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={status === "running"}
                  onClick={() => setCustomOpen((v) => !v)}
                  className="font-mono text-[10px] text-ink-4 underline-offset-2 hover:text-ink hover:underline disabled:opacity-45"
                >
                  Custom
                </button>
              </div>

              {customOpen && status !== "running" && (
                <div className="flex items-center gap-2 rounded-lg border border-rule bg-paper-2 p-2">
                  <label className="flex flex-1 items-center gap-1 font-mono text-[10px] text-ink-3">
                    Work
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={workDraft}
                      onChange={(e) => setWorkDraft(e.target.value)}
                      className="w-12 rounded border border-rule bg-paper px-1.5 py-0.5 text-center font-mono text-[11px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="flex flex-1 items-center gap-1 font-mono text-[10px] text-ink-3">
                    Rest
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={restDraft}
                      onChange={(e) => setRestDraft(e.target.value)}
                      className="w-12 rounded border border-rule bg-paper px-1.5 py-0.5 text-center font-mono text-[11px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      void applyDurations(
                        Number(workDraft) || 25,
                        Number(restDraft) || 5,
                      )
                    }
                    className="rounded-md bg-ink px-2 py-1 font-mono text-[10px] text-paper hover:bg-ink-2"
                  >
                    Set
                  </button>
                </div>
              )}
            </div>

            {/* Today summary + push notification nudge */}
            <div className="space-y-2 border-t border-rule pt-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-ink-3">
                  Today:{" "}
                  <strong className="font-medium text-ink">
                    {completedToday}{" "}
                    {completedToday === 1 ? "session" : "sessions"}
                  </strong>
                  {minutesToday > 0 && (
                    <span className="text-ink-4">
                      {" "}
                      · {formatDuration(minutesToday)}
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-1">
                  {Array.from({ length: Math.min(completedToday, 8) }).map(
                    (_, i) => (
                      <span
                        key={i}
                        className="h-2 w-2 rounded-full bg-accent"
                      />
                    ),
                  )}
                  {completedToday > 8 && (
                    <span className="font-mono text-[9.5px] text-ink-4">
                      +{completedToday - 8}
                    </span>
                  )}
                  {completedToday === 0 && (
                    <span className="font-mono text-[9.5px] text-ink-4">
                      No sessions yet
                    </span>
                  )}
                </div>
              </div>

              {!hasPushOnDevice && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    openSettings("notifications");
                  }}
                  className="flex w-full items-center gap-1.5 rounded-lg border border-dashed border-rule bg-paper-2/70 px-2.5 py-1.5 text-left text-[10.5px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
                >
                  <Bell size={11} className="shrink-0 text-accent-2" />
                  <span>Enable PC &amp; phone alerts in Notifications</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3 p-4">
            {/* KPI strip */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-rule bg-paper-2 px-2.5 py-2 text-center">
                <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-ink-4">
                  Today
                </div>
                <div className="mt-0.5 font-display text-[17px] font-medium tabular-nums text-ink">
                  {completedToday}
                </div>
              </div>
              <div className="rounded-xl border border-rule bg-paper-2 px-2.5 py-2 text-center">
                <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-ink-4">
                  Total
                </div>
                <div className="mt-0.5 font-display text-[17px] font-medium tabular-nums text-ink">
                  {history?.totalSessions ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-rule bg-paper-2 px-2.5 py-2 text-center">
                <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-ink-4">
                  Focused
                </div>
                <div className="mt-0.5 font-display text-[17px] font-medium tabular-nums text-ink">
                  {formatDuration(history?.totalMinutes ?? 0)}
                </div>
              </div>
            </div>

            {/* 14-day mini bar chart */}
            <div className="rounded-xl border border-rule bg-paper-2/70 px-3 py-2.5">
              <div className="mb-2 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.08em] text-ink-4">
                <span>Last 14 days</span>
                <span>
                  {last14Days.reduce((s, d) => s + d.count, 0)} sessions
                </span>
              </div>
              <div className="flex h-12 items-end gap-1">
                {last14Days.map((day) => {
                  const pct =
                    day.count > 0
                      ? Math.max(
                          18,
                          Math.round((day.count / maxBarCount) * 100),
                        )
                      : 8;
                  return (
                    <div
                      key={day.key}
                      title={`${day.label}: ${day.count} ${
                        day.count === 1 ? "session" : "sessions"
                      }`}
                      className="flex h-full flex-1 items-end"
                    >
                      <div
                        className={cn(
                          "w-full rounded-sm transition-all",
                          day.count > 0 ? "bg-accent" : "bg-paper-3",
                        )}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Scrollable date-by-date log */}
            <div className="max-h-[240px] space-y-1.5 overflow-y-auto pr-0.5">
              {!history ? (
                <p className="py-6 text-center text-xs text-ink-4">
                  Loading history…
                </p>
              ) : history.days.length === 0 ? (
                <p className="py-6 text-center text-xs text-ink-4">
                  Complete your first focus session to start your history.
                </p>
              ) : (
                history.days.map((day) => {
                  const isOpen = expandedDay === day.dateKey;
                  return (
                    <div
                      key={day.dateKey}
                      className="overflow-hidden rounded-lg border border-rule bg-paper"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDay(isOpen ? null : day.dateKey)
                        }
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-paper-2/70"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          {isOpen ? (
                            <ChevronDown size={11} className="text-ink-4" />
                          ) : (
                            <ChevronRight size={11} className="text-ink-4" />
                          )}
                          <span className="truncate text-xs font-medium text-ink">
                            {formatDateHeading(day.dateKey, todayKey)}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="flex items-center gap-0.5">
                            {Array.from({
                              length: Math.min(day.count, 5),
                            }).map((_, idx) => (
                              <span
                                key={idx}
                                className="h-1.5 w-1.5 rounded-full bg-accent"
                              />
                            ))}
                            {day.count > 5 && (
                              <span className="ml-0.5 font-mono text-[9px] text-ink-4">
                                +{day.count - 5}
                              </span>
                            )}
                          </span>
                          <span className="font-mono text-[10px] tabular-nums text-ink-3">
                            {day.count} · {formatDuration(day.totalMinutes)}
                          </span>
                        </div>
                      </button>
                      {isOpen && (
                        <div className="space-y-1 border-t border-rule bg-paper-2/50 px-3 py-2">
                          {day.sessions.map((s) => (
                            <div
                              key={s._id}
                              className="flex items-center justify-between font-mono text-[10px] text-ink-3"
                            >
                              <span>
                                {formatTimeRange(s.startedAt, s.completedAt)}
                              </span>
                              <span className="text-ink-4">
                                {s.durationMinutes}m
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
