import { useState } from "react";
import {
  Check,
  Headphones,
  Loader2,
  Pause,
  Play,
  SkipForward,
  Square,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type TtsStatus =
  | "idle"
  | "loading-model"
  | "synthesizing"
  | "playing"
  | "paused"
  | "error";

const TTS_SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

function formatSpeed(speed: number): string {
  return `${Number.isInteger(speed) ? speed.toFixed(0) : speed}×`;
}

function EqualizerBars({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex h-3 items-end gap-[2px]", className)}
    >
      <span className="tts-eq-bar h-[5px] w-[2px] rounded-full bg-current" />
      <span
        className="tts-eq-bar h-[10px] w-[2px] rounded-full bg-current"
        style={{ animationDelay: "180ms" }}
      />
      <span
        className="tts-eq-bar h-[7px] w-[2px] rounded-full bg-current"
        style={{ animationDelay: "340ms" }}
      />
    </span>
  );
}

export function NoteListenButton({
  status,
  disabled,
  onClick,
  resumeLabel,
}: {
  status: TtsStatus;
  disabled?: boolean;
  onClick: () => void;
  /** Shown when playback was previously paused and persisted (e.g. "Paused"). */
  resumeLabel?: string;
}) {
  const isResumable = status === "idle" && Boolean(resumeLabel);
  const isActive = (status !== "idle" && status !== "error") || isResumable;
  const isBusy = status === "loading-model" || status === "synthesizing";

  const label =
    status === "playing"
      ? "Listening"
      : status === "paused"
        ? "Paused"
        : status === "loading-model"
          ? "Loading"
          : status === "synthesizing"
            ? "Starting"
            : resumeLabel || "Listen";

  const title = disabled
    ? "Add text to this note to listen"
    : status === "playing"
      ? "Pause narration"
      : status === "paused" || isResumable
        ? "Resume narration from where you left off"
        : "Listen aloud";

  return (
    <button
      type="button"
      data-testid="note-tts-listen"
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={isActive}
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] transition-colors",
        disabled
          ? "cursor-not-allowed border-rule bg-paper-2/60 text-ink-4 opacity-55"
          : isActive
            ? "border-accent/40 bg-accent-tint text-ink hover:border-accent/60"
            : "border-rule bg-paper-2 text-ink-2 hover:border-ink-4 hover:text-ink",
      )}
    >
      {isBusy ? (
        <Loader2 size={10} className="animate-spin text-accent" />
      ) : status === "playing" ? (
        <EqualizerBars className="h-2.5 text-accent" />
      ) : isResumable ? (
        <Pause size={10} className="text-accent" />
      ) : (
        <Headphones
          size={10}
          className={isActive ? "text-accent" : "text-ink-4"}
        />
      )}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

export function NoteTtsDock({
  status,
  paragraphIndex,
  paragraphCount,
  loadProgress,
  speed,
  backend,
  error,
  onTogglePlayPause,
  onStop,
  onNextParagraph,
  onSpeedChange,
  emotion,
  providerLabel,
  className,
}: {
  status: TtsStatus;
  paragraphIndex: number;
  paragraphCount: number;
  loadProgress: number | null;
  speed: number;
  backend: "webgpu" | "wasm" | null;
  error: string | null;
  onTogglePlayPause: () => void;
  onStop: () => void;
  onNextParagraph: () => void;
  onSpeedChange: (speed: number) => void;
  emotion?: string | null;
  providerLabel?: string | null;
  className?: string;
}) {
  const [speedOpen, setSpeedOpen] = useState(false);

  if (status === "idle") return null;

  const isBusy = status === "loading-model" || status === "synthesizing";
  const canSkipNext =
    paragraphCount > 0 &&
    paragraphIndex < paragraphCount - 1 &&
    status !== "loading-model";
  const pct =
    loadProgress !== null
      ? Math.max(0, Math.min(100, Math.round(loadProgress)))
      : null;

  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-5 z-30 flex justify-center px-3",
        className,
      )}
    >
      <div
        role="region"
        aria-label="Note audio playback controls"
        data-testid="note-tts-dock"
        className="pointer-events-auto flex max-w-full animate-fade-up items-center gap-1 rounded-full border border-rule-2 bg-paper/95 p-1.5 shadow-paper-2 backdrop-blur-md"
      >
        {/* Play / Pause */}
        <button
          type="button"
          data-testid="note-tts-play-pause"
          onClick={onTogglePlayPause}
          disabled={isBusy}
          title={
            isBusy
              ? "Preparing natural voice…"
              : status === "playing"
                ? "Pause"
                : status === "error"
                  ? "Retry playback"
                  : "Play"
          }
          aria-label={
            isBusy
              ? "Preparing voice"
              : status === "playing"
                ? "Pause"
                : status === "error"
                  ? "Retry"
                  : "Play"
          }
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-paper transition-colors hover:bg-ink-2 focus-visible:outline-accent",
            isBusy && "cursor-wait opacity-85",
          )}
        >
          {isBusy ? (
            <Loader2 size={14} className="animate-spin" />
          ) : status === "playing" ? (
            <Pause size={14} className="fill-current" />
          ) : (
            <Play size={14} className="translate-x-[0.5px] fill-current" />
          )}
        </button>

        {/* Skip to next paragraph */}
        <button
          type="button"
          data-testid="note-tts-next"
          onClick={onNextParagraph}
          disabled={!canSkipNext}
          title="Skip to next paragraph"
          aria-label="Skip to next paragraph"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
        >
          <SkipForward size={14} />
        </button>

        <span className="mx-0.5 h-4 w-px shrink-0 bg-rule" aria-hidden="true" />

        {/* Compact status / paragraph readout */}
        <div
          className="flex min-w-0 items-center gap-2 px-1.5"
          title={
            backend === "wasm"
              ? "Running locally on CPU (WebAssembly fallback)"
              : backend === "webgpu"
                ? "Running locally with WebGPU acceleration"
                : undefined
          }
        >
          {status === "loading-model" ? (
            <div className="flex items-center gap-2">
              <span className="whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.06em] text-ink-3 tabular-nums">
                {pct !== null ? `Voice ${pct}%` : "Loading…"}
              </span>
              <span className="hidden h-[3px] w-14 overflow-hidden rounded-full bg-rule sm:block">
                <span
                  className="block h-full rounded-full bg-accent transition-[width] duration-200"
                  style={{ width: `${pct ?? 12}%` }}
                />
              </span>
            </div>
          ) : status === "synthesizing" ? (
            <span className="whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.06em] text-ink-3">
              Starting…
            </span>
          ) : status === "error" ? (
            <span
              title={error || "Audio failed"}
              className="max-w-[260px] truncate text-[11px] text-red-600"
            >
              {error || "Audio failed"}
            </span>
          ) : (
            <div className="flex items-center gap-1.5">
              {status === "playing" && (
                <EqualizerBars className="hidden text-accent sm:inline-flex" />
              )}
              <span className="whitespace-nowrap font-mono text-[11px] text-ink-3 tabular-nums">
                <span className="text-ink-4">¶</span>{" "}
                {Math.min(paragraphIndex + 1, Math.max(paragraphCount, 1))}
                <span className="text-ink-4">/{paragraphCount}</span>
              </span>
              {emotion && (
                <span
                  data-testid="note-tts-emotion"
                  className="hidden rounded-full bg-accent-tint px-1.5 py-px font-mono text-[9px] capitalize text-accent-2 sm:inline"
                >
                  {emotion}
                </span>
              )}
              {providerLabel && (
                <span
                  data-testid="note-tts-provider"
                  className="hidden rounded-full border border-rule bg-paper-2 px-1.5 py-px font-mono text-[9px] text-ink-3 sm:inline"
                >
                  {providerLabel}
                </span>
              )}
            </div>
          )}
        </div>

        <span className="mx-0.5 h-4 w-px shrink-0 bg-rule" aria-hidden="true" />

        {/* Speed control */}
        <Popover open={speedOpen} onOpenChange={setSpeedOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="note-tts-speed"
              title="Playback speed"
              aria-label={`Playback speed ${formatSpeed(speed)}`}
              className="flex h-7 shrink-0 items-center justify-center rounded-full px-2 font-mono text-[11px] tabular-nums text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              {formatSpeed(speed)}
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="center"
            sideOffset={10}
            className="w-28 rounded-xl border-rule-2 bg-paper p-1 shadow-paper-2"
          >
            <div className="px-2 py-1 font-mono text-[9px] uppercase tracking-[0.08em] text-ink-4">
              Speed
            </div>
            {TTS_SPEED_OPTIONS.map((opt) => {
              const active = opt === speed;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    onSpeedChange(opt);
                    setSpeedOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between rounded-md px-2 py-1.5 font-mono text-[11px] tabular-nums transition-colors hover:bg-paper-2",
                    active ? "font-medium text-ink" : "text-ink-3",
                  )}
                >
                  <span>{formatSpeed(opt)}</span>
                  {active && <Check size={11} className="text-accent" />}
                </button>
              );
            })}
          </PopoverContent>
        </Popover>

        {/* Stop */}
        <button
          type="button"
          data-testid="note-tts-stop"
          onClick={onStop}
          title="Stop and close player"
          aria-label="Stop"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          <Square size={10} className="fill-current" />
        </button>
      </div>
    </div>
  );
}
