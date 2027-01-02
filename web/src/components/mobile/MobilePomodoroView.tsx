import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Lock,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import { useAppStore } from "@/store";
import {
  registerPomodoroAudioUnlocker,
  unlockPomodoroAudio,
  usePomodoroMediaSession,
} from "@/lib/pomodoroMediaSession";
import { friendlyErrorMessage } from "@/lib/errors";
import { triggerInkFlourish } from "@/lib/easterEggs";
import { IosSheet } from "@/components/mobile/IosSheet";
import { IosInsetGroup } from "@/components/mobile/IosInsetGroup";
import { cn } from "@/lib/utils";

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
    window.setTimeout(() => void ctx.close().catch(() => {}), 1200);
  } catch {
    // Ignore audio context restrictions.
  }
}

function usePomodoroCore(loadHistory: boolean) {
  const [now, setNow] = useState(() => Date.now());
  const todayKey = getLocalDateKey(new Date(now));
  const state = useQuery(api.pomodoro.getState, { todayKey });
  const history = useQuery(api.pomodoro.getHistory, loadHistory ? {} : "skip");
  const notifSettings = useQuery(
    api.notifications.getSettings,
    loadHistory ? {} : "skip",
  );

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

  useEffect(() => {
    if (status !== "running") return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [status, state?.endsAt]);

  const totalMs = (phase === "work" ? workMinutes : restMinutes) * 60_000;
  const remainingMs =
    status === "running" && state?.endsAt
      ? Math.max(0, state.endsAt - now)
      : (state?.remainingMs ?? totalMs);
  const progress = totalMs > 0 ? 1 - remainingMs / totalMs : 0;

  async function handlePlay(unlockAudio?: () => void) {
    try {
      const tz = getTzOffsetMinutes();
      if (status === "paused") {
        unlockAudio?.();
        await resumeTimer({ tzOffsetMinutes: tz });
      } else if (status === "idle") {
        unlockAudio?.();
        await startTimer({ phase, tzOffsetMinutes: tz });
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not start timer."));
    }
  }

  async function handlePause() {
    try {
      if (status === "running") {
        await pauseTimer({});
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not pause timer."));
    }
  }

  async function handlePrimaryAction(unlockAudio?: () => void) {
    if (status === "running") {
      await handlePause();
    } else {
      await handlePlay(unlockAudio);
    }
  }

  async function handleReset() {
    try {
      await resetTimer({ phase });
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
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save durations."));
    }
  }

  return {
    state,
    history,
    notifSettings,
    todayKey,
    phase,
    status,
    workMinutes,
    restMinutes,
    completedToday,
    minutesToday,
    totalMs,
    remainingMs,
    progress,
    handlePlay,
    handlePause,
    handlePrimaryAction,
    handleReset,
    handleSkip,
    applyDurations,
  };
}

/**
 * First-class iOS Focus (Pomodoro) screen rendered inside Tasks → Focus AND
 * inside the global MobilePomodoroSheet.
 */
export function MobileFocusPanel({
  onOpenNotifications,
}: {
  onOpenNotifications?: () => void;
}) {
  const openSettings = useAppStore((s) => s.openSettings);
  const pomo = usePomodoroCore(true);

  const [customOpen, setCustomOpen] = useState(false);
  const [workDraft, setWorkDraft] = useState(String(pomo.workMinutes));
  const [restDraft, setRestDraft] = useState(String(pomo.restMinutes));
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  useEffect(() => {
    setWorkDraft(String(pomo.workMinutes));
    setRestDraft(String(pomo.restMinutes));
  }, [pomo.workMinutes, pomo.restMinutes]);

  const last14Days = useMemo(() => {
    const counts = new Map<string, number>();
    for (const day of pomo.history?.days ?? []) {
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
  }, [pomo.history?.days]);

  const maxBarCount = Math.max(1, ...last14Days.map((d) => d.count));
  const hasPushOnDevice = Boolean(pomo.notifSettings?.subscriptions?.length);

  // Tactile 212px SVG Ring
  const size = 212;
  const stroke = 6;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset =
    circumference * (1 - Math.max(0, Math.min(1, pomo.progress)));

  return (
    <div className="space-y-5" data-testid="mobile-focus-panel">
      {/* Main Timer Card */}
      <div className="rounded-[20px] border border-rule/70 bg-[var(--ios-grouped-card)] px-5 pb-6 pt-7 shadow-[0_2px_8px_rgba(25,15,5,0.04)]">
        <div
          className="relative mx-auto flex items-center justify-center"
          style={{ width: size, height: size }}
        >
          <svg
            width={size}
            height={size}
            className="-rotate-90"
            aria-hidden="true"
          >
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
                pomo.status === "paused"
                  ? "var(--ink-4)"
                  : pomo.phase === "rest"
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
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-4">
              {pomo.status === "paused"
                ? "Paused"
                : pomo.phase === "rest"
                  ? "Rest"
                  : pomo.status === "running"
                    ? "Focus"
                    : "Ready"}
            </span>
            <span
              data-testid="mobile-pomodoro-clock"
              className="mt-1 font-mono text-[42px] font-medium leading-none tracking-tight tabular-nums text-ink"
            >
              {formatClock(pomo.remainingMs)}
            </span>
            <span className="mt-2 font-mono text-[11px] text-ink-4">
              {pomo.phase === "rest"
                ? `Next: ${pomo.workMinutes}m focus`
                : `Auto-rest: ${pomo.restMinutes}m`}
            </span>
          </div>
        </div>

        {/* Large thumb controls */}
        <div className="mt-6 flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => void pomo.handleReset()}
            aria-label="Reset session"
            className="ios-chrome flex h-12 w-12 items-center justify-center rounded-full border border-rule bg-paper-2 text-ink-3 transition-transform active:scale-90"
          >
            <RotateCcw size={18} />
          </button>

          <button
            type="button"
            data-testid="mobile-pomodoro-start-pause"
            onClick={() => void pomo.handlePrimaryAction(unlockPomodoroAudio)}
            className={cn(
              "ios-chrome inline-flex h-[52px] min-w-[164px] items-center justify-center gap-2 rounded-full px-7 text-[16px] font-semibold shadow-paper-1 transition-transform active:scale-95",
              pomo.status === "running"
                ? "border border-rule-2 bg-paper-2 text-ink"
                : pomo.phase === "rest"
                  ? "bg-emerald-700 text-white"
                  : "bg-ink text-paper",
            )}
          >
            {pomo.status === "running" ? (
              <>
                <Pause size={16} className="fill-current" />
                Pause
              </>
            ) : pomo.status === "paused" ? (
              <>
                <Play size={16} className="fill-current" />
                Resume
              </>
            ) : (
              <>
                <Play size={16} className="fill-current" />
                {pomo.phase === "rest" ? "Start Rest" : "Start Focus"}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void pomo.handleSkip()}
            aria-label={
              pomo.phase === "work" ? "Switch to rest" : "Switch to focus"
            }
            className="ios-chrome flex h-12 w-12 items-center justify-center rounded-full border border-rule bg-paper-2 text-ink-3 transition-transform active:scale-90"
          >
            <SkipForward size={18} />
          </button>
        </div>

        {/* Lock screen controls activation (iOS Media Session) */}
        {pomo.status === "running" && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={() => {
                unlockPomodoroAudio();
                toast.success("Lock Screen countdown & controls active");
              }}
              className="ios-chrome inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-rule bg-paper-2 px-3.5 text-[12.5px] font-medium text-ink-2 active:scale-95"
            >
              <Lock size={12} className="text-accent-2" />
              Sync to iPhone Lock Screen
            </button>
          </div>
        )}

        {/* Presets */}
        <div className="mt-5 border-t border-rule/70 pt-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESETS.map((p) => {
                const active =
                  pomo.workMinutes === p.work && pomo.restMinutes === p.rest;
                return (
                  <button
                    key={p.label}
                    type="button"
                    disabled={pomo.status === "running"}
                    onClick={() => void pomo.applyDurations(p.work, p.rest)}
                    className={cn(
                      "ios-chrome min-h-[36px] rounded-full border px-3.5 font-mono text-[12px] transition-colors disabled:opacity-45",
                      active
                        ? "border-accent/50 bg-accent-tint font-semibold text-accent-2"
                        : "border-rule bg-paper-2 text-ink-3",
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              disabled={pomo.status === "running"}
              onClick={() => setCustomOpen((v) => !v)}
              className="ios-chrome min-h-[36px] px-2 text-[13px] font-medium text-accent-2 disabled:opacity-40"
            >
              Custom
            </button>
          </div>

          {customOpen && pomo.status !== "running" && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-rule bg-paper-2 p-2.5">
              <label className="flex flex-1 items-center gap-1.5 text-[12px] text-ink-3">
                Work
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={workDraft}
                  onChange={(e) => setWorkDraft(e.target.value)}
                  className="w-16 rounded-lg border border-rule bg-paper px-2 py-1 text-center font-mono text-ink outline-none"
                />
              </label>
              <label className="flex flex-1 items-center gap-1.5 text-[12px] text-ink-3">
                Rest
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={restDraft}
                  onChange={(e) => setRestDraft(e.target.value)}
                  className="w-16 rounded-lg border border-rule bg-paper px-2 py-1 text-center font-mono text-ink outline-none"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  void pomo.applyDurations(
                    Number(workDraft) || 25,
                    Number(restDraft) || 5,
                  );
                  setCustomOpen(false);
                }}
                className="min-h-[38px] rounded-lg bg-ink px-3.5 text-[13px] font-semibold text-paper"
              >
                Set
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Today & 14-day Stats Card */}
      <IosInsetGroup title="Activity">
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-paper-2/80 p-3 text-center">
              <div className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
                Today
              </div>
              <div className="mt-0.5 font-display text-[22px] font-semibold tabular-nums text-ink">
                {pomo.completedToday}
              </div>
            </div>
            <div className="rounded-xl bg-paper-2/80 p-3 text-center">
              <div className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
                Minutes
              </div>
              <div className="mt-0.5 font-display text-[22px] font-semibold tabular-nums text-ink">
                {formatDuration(pomo.minutesToday)}
              </div>
            </div>
            <div className="rounded-xl bg-paper-2/80 p-3 text-center">
              <div className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
                All Time
              </div>
              <div className="mt-0.5 font-display text-[22px] font-semibold tabular-nums text-ink">
                {pomo.history?.totalSessions ?? pomo.completedToday}
              </div>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-ink-4">
              <span>Last 14 days</span>
              {pomo.history && pomo.history.totalMinutes > 0 && (
                <span>{formatDuration(pomo.history.totalMinutes)} total</span>
              )}
            </div>
            <div className="flex h-12 items-end gap-1.5">
              {last14Days.map((day) => (
                <div
                  key={day.key}
                  title={`${day.label}: ${day.count}`}
                  className={cn(
                    "flex-1 rounded-[4px] transition-all",
                    day.count > 0 ? "bg-accent" : "bg-paper-3",
                  )}
                  style={{
                    height: `${Math.max(14, Math.round((day.count / maxBarCount) * 100))}%`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      </IosInsetGroup>

      {/* Recent Days History */}
      {pomo.history && pomo.history.days.length > 0 && (
        <IosInsetGroup title="Recent Sessions">
          {pomo.history.days.slice(0, 7).map((day, idx) => {
            const expanded = expandedDay === day.dateKey;
            return (
              <div key={day.dateKey}>
                <button
                  type="button"
                  onClick={() => setExpandedDay(expanded ? null : day.dateKey)}
                  className="ios-chrome flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left active:bg-paper-2"
                >
                  <div className="flex items-center gap-2">
                    {expanded ? (
                      <ChevronDown size={15} className="text-ink-4" />
                    ) : (
                      <ChevronRight size={15} className="text-ink-4" />
                    )}
                    <span className="text-[14.5px] font-medium text-ink">
                      {formatDateHeading(day.dateKey, pomo.todayKey)}
                    </span>
                  </div>
                  <span className="font-mono text-[12px] tabular-nums text-ink-4">
                    {day.count} · {formatDuration(day.totalMinutes)}
                  </span>
                </button>
                {expanded && (
                  <div className="space-y-1.5 border-t border-[var(--ios-hairline)] bg-paper-2/40 px-4 py-2.5">
                    {day.sessions.map((s) => (
                      <div
                        key={s._id}
                        className="flex items-center justify-between text-[12.5px] text-ink-3"
                      >
                        <span className="truncate font-mono text-[11.5px]">
                          {formatTimeRange(s.startedAt, s.completedAt)}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-4">
                          {s.durationMinutes}m
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {idx < Math.min(pomo.history!.days.length, 7) - 1 && (
                  <div className="ml-4 h-[0.5px] bg-[var(--ios-hairline)]" />
                )}
              </div>
            );
          })}
        </IosInsetGroup>
      )}

      {!hasPushOnDevice && (
        <button
          type="button"
          onClick={() => {
            if (onOpenNotifications) onOpenNotifications();
            else openSettings("notifications");
          }}
          className="ios-chrome flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-rule-2 bg-paper px-4 text-[13.5px] font-medium text-ink-2 active:bg-paper-2"
        >
          <Bell size={15} className="text-accent-2" />
          Enable iPhone push alerts for session completions
        </button>
      )}
    </div>
  );
}

/**
 * Mounted globally in mobile Dashboard so Pomodoro completion chimes, flourishes,
 * iOS Lock Screen media session, and the pull-up Pomodoro Sheet stay active on every tab.
 */
export function MobilePomodoroController() {
  const pomodoroSheetOpen = useAppStore((s) => s.pomodoroSheetOpen);
  const setPomodoroSheetOpen = useAppStore((s) => s.setPomodoroSheetOpen);
  const openSettings = useAppStore((s) => s.openSettings);

  const pomo = usePomodoroCore(false);
  const prevSnapshotRef = useRef<{
    phase: "work" | "rest";
    status: "idle" | "running" | "paused";
    timerVersion: number;
  } | null>(null);

  useEffect(() => {
    const state = pomo.state;
    if (!state) return;
    const prev = prevSnapshotRef.current;
    prevSnapshotRef.current = {
      phase: state.phase,
      status: state.status,
      timerVersion: state.timerVersion,
    };
    if (!prev || prev.timerVersion === state.timerVersion) return;

    if (
      prev.status === "running" &&
      prev.phase === "work" &&
      state.phase === "rest" &&
      state.status === "running"
    ) {
      playChime("work-done");
      triggerInkFlourish("pomodoro");
      toast.success(
        `Focus complete (#${state.completedToday} today) — starting ${state.restMinutes}m rest.`,
      );
    }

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
  }, [pomo.state]);

  const { unlockAudio } = usePomodoroMediaSession({
    status: pomo.status,
    phase: pomo.phase,
    remainingMs: pomo.remainingMs,
    totalMs: pomo.totalMs,
    completedToday: pomo.completedToday,
    onPlay: () => void pomo.handlePlay(),
    onPause: () => void pomo.handlePause(),
    onReset: () => void pomo.handleReset(),
    onSkip: () => void pomo.handleSkip(),
  });

  useEffect(() => {
    registerPomodoroAudioUnlocker(unlockAudio);
    return () => registerPomodoroAudioUnlocker(null);
  }, [unlockAudio]);

  return (
    <IosSheet
      open={pomodoroSheetOpen}
      onOpenChange={setPomodoroSheetOpen}
      title="Focus Timer"
      height="tall"
      testId="mobile-pomodoro-sheet"
    >
      <div className="p-4 pb-8">
        <MobileFocusPanel
          onOpenNotifications={() => {
            setPomodoroSheetOpen(false);
            openSettings("notifications");
          }}
        />
      </div>
    </IosSheet>
  );
}
