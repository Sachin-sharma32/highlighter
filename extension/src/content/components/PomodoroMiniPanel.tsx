import { Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RemotePomodoroState } from "@/lib/messages";

export function formatPomodoroClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function getPomodoroRemainingMs(
  state: RemotePomodoroState | null,
  now: number,
): number {
  if (!state) return 25 * 60_000;
  const totalMs =
    (state.phase === "work" ? state.workMinutes : state.restMinutes) * 60_000;
  if (state.status === "running" && state.endsAt) {
    return Math.max(0, state.endsAt - now);
  }
  return state.remainingMs ?? totalMs;
}

export function MiniProgressRing({
  progress,
  phase,
  size = 15,
  stroke = 2,
}: {
  progress: number;
  phase: "work" | "rest";
  size?: number;
  stroke?: number;
}) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, progress));
  return (
    <svg
      width={size}
      height={size}
      className="-rotate-90 shrink-0"
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.22}
        strokeWidth={stroke}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={phase === "rest" ? "#5ea67a" : "#e38452"}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={circ * (1 - clamped)}
      />
    </svg>
  );
}

export function PomodoroMiniPanel({
  state,
  now,
  onAction,
}: {
  state: RemotePomodoroState | null;
  now: number;
  onAction: (action: "start" | "pause" | "resume" | "reset" | "skip") => void;
}) {
  const phase = state?.phase ?? "work";
  const status = state?.status ?? "idle";
  const workMinutes = state?.workMinutes ?? 25;
  const restMinutes = state?.restMinutes ?? 5;
  const totalMs = (phase === "work" ? workMinutes : restMinutes) * 60_000;
  const remainingMs = getPomodoroRemainingMs(state, now);
  const progress = totalMs > 0 ? 1 - remainingMs / totalMs : 0;
  const isRunning = status === "running";
  const isPaused = status === "paused";

  return (
    <div className="flex flex-col items-center gap-3 px-4 py-5">
      <div className="relative flex h-28 w-28 items-center justify-center">
        <MiniProgressRing
          progress={progress}
          phase={phase}
          size={112}
          stroke={5}
        />
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span
            className={cn(
              "font-mono text-[9.5px] font-medium uppercase tracking-[0.12em]",
              phase === "rest" ? "text-[oklch(44%_0.1_145)]" : "text-accent-2",
            )}
          >
            {phase === "rest" ? "Rest" : "Focus"}
          </span>
          <span className="font-mono text-[24px] font-medium leading-none tracking-tight tabular-nums text-ink">
            {formatPomodoroClock(remainingMs)}
          </span>
          <span className="mt-1 font-mono text-[9px] text-ink-4">
            {isRunning ? "Running" : isPaused ? "Paused" : "Ready"}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onAction("reset")}
          disabled={status === "idle"}
          title="Reset timer"
          className="flex h-8 w-8 items-center justify-center rounded-full border border-rule bg-paper-2 text-ink-3 transition-colors hover:border-rule-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() =>
            onAction(isRunning ? "pause" : isPaused ? "resume" : "start")
          }
          className="flex h-9 items-center gap-1.5 rounded-full bg-ink px-4 text-xs font-medium text-paper transition-colors hover:bg-ink-2 active:scale-[0.98]"
        >
          {isRunning ? (
            <>
              <Pause className="h-3.5 w-3.5" />
              Pause
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />
              {isPaused ? "Resume" : "Start"}
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => onAction("skip")}
          title={phase === "work" ? "Skip to rest" : "Back to focus"}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-rule bg-paper-2 text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
        >
          <SkipForward className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex w-full items-center justify-between border-t border-rule pt-2.5 font-mono text-[10px] text-ink-4">
        <span>
          {workMinutes}m / {restMinutes}m
        </span>
        <span>
          {state?.completedToday ?? 0} done today
          {state?.minutesToday ? ` · ${state.minutesToday}m` : ""}
        </span>
      </div>
    </div>
  );
}
