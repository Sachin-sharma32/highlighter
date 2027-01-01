import { useEffect, useRef, useState } from "react";
import { Check, Play, RotateCcw, Scissors, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SaveHighlightPayload } from "../../lib/messages";
import { friendlyErrorMessage } from "../../lib/errors";
import { youtubeWatchUrl, formatClipTime } from "../../lib/youtube";
import { notifyYouTubeClipSaved } from "../api";
import { extractClipTranscript } from "../youtube";
import {
  clipMarkEnd,
  clipMarkStart,
  clipSetOffset,
  resetClipState,
  useClipState,
  type ClipOffset,
} from "../clipStore";

interface ClipContext {
  videoId: string;
  title: string;
  url: string;
  duration?: number;
  channelTitle?: string;
}

interface Props {
  context: ClipContext;
  readCurrentTime: () => number;
  readDuration: () => number;
  seekTo: (t: number) => void;
  onClose: () => void;
}

const SAVE_RESET_MS = 1200;
const OFFSETS: readonly ClipOffset[] = [5, 15, 30];

type DragMode = "seek" | "start" | "end" | null;
type Tone = "muted" | "error" | "success";

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

export function YouTubeClipTrimmer({
  context,
  readCurrentTime,
  readDuration,
  seekTo,
  onClose,
}: Props) {
  const { offset, lockedStart, lockedEnd } = useClipState();
  const [playhead, setPlayhead] = useState<number>(() => readCurrentTime());
  const [duration, setDuration] = useState<number>(
    () => readDuration() || context.duration || 0,
  );
  const [note, setNote] = useState("");
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const railRef = useRef<HTMLDivElement | null>(null);
  const dragModeRef = useRef<DragMode>(null);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const t = readCurrentTime();
      const d = readDuration();
      setPlayhead((prev) => (Math.abs(prev - t) > 0.03 ? t : prev));
      if (d > 0) setDuration((prev) => (Math.abs(prev - d) > 0.1 ? d : prev));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [readCurrentTime, readDuration]);

  const safeDuration = duration > 0 ? duration : 1;
  const offsetMode = offset !== null;

  const startValue = offsetMode
    ? clamp(playhead - offset!, 0, safeDuration)
    : lockedStart;
  const endValue = offsetMode
    ? clamp(playhead + offset!, 0, safeDuration)
    : lockedEnd;

  const hasRange =
    startValue !== null && endValue !== null && endValue > startValue;
  const invalidManualRange =
    !offsetMode &&
    lockedStart !== null &&
    lockedEnd !== null &&
    lockedEnd <= lockedStart;
  const canSave = !saving && (offsetMode || hasRange);

  const selectedSeconds = hasRange
    ? Math.max(1, Math.floor(endValue! - startValue!))
    : 0;

  const playheadPct = (clamp(playhead, 0, safeDuration) / safeDuration) * 100;
  const startPct =
    startValue !== null
      ? (clamp(startValue, 0, safeDuration) / safeDuration) * 100
      : null;
  const endPct =
    endValue !== null
      ? (clamp(endValue, 0, safeDuration) / safeDuration) * 100
      : null;

  const hasAnySelection =
    offset !== null || lockedStart !== null || lockedEnd !== null;

  const statusInfo: { text: string; tone: Tone } = errorText
    ? { text: errorText, tone: "error" }
    : justSaved
      ? { text: "Saved to dashboard", tone: "success" }
      : invalidManualRange
        ? { text: "End must be after start", tone: "error" }
        : saving
          ? { text: "Saving…", tone: "muted" }
          : offsetMode
            ? { text: `±${offset}s around playhead`, tone: "muted" }
            : hasRange
              ? { text: `${selectedSeconds}s selected`, tone: "muted" }
              : lockedStart !== null
                ? { text: "Now press E for End", tone: "muted" }
                : { text: "Drag rail or pick ±buffer", tone: "muted" };

  const timeFromClientX = (clientX: number): number => {
    const rail = railRef.current;
    if (!rail) return playhead;
    const rect = rail.getBoundingClientRect();
    const pct = clamp((clientX - rect.left) / rect.width, 0, 1);
    return pct * safeDuration;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = dragModeRef.current;
    if (!mode || saving) return;
    const t = timeFromClientX(e.clientX);
    if (mode === "seek") {
      seekTo(t);
    } else if (mode === "start") {
      const cap =
        !offsetMode && lockedEnd !== null
          ? Math.max(0, lockedEnd - 1)
          : safeDuration;
      const next = clamp(t, 0, cap);
      clipMarkStart(next);
      seekTo(next);
    } else if (mode === "end") {
      const floor =
        !offsetMode && lockedStart !== null
          ? Math.min(safeDuration, lockedStart + 1)
          : 0;
      const next = clamp(t, floor, safeDuration);
      clipMarkEnd(next);
      seekTo(next);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragModeRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const startDrag = (mode: DragMode, e: React.PointerEvent<HTMLElement>) => {
    if (saving) return;
    e.preventDefault();
    e.stopPropagation();
    const rail = railRef.current;
    if (rail) {
      rail.setPointerCapture(e.pointerId);
    }
    dragModeRef.current = mode;
    setErrorText(null);
    if (mode === "seek") {
      seekTo(timeFromClientX(e.clientX));
    }
  };

  const handleMarkStart = () => {
    if (saving) return;
    setErrorText(null);
    clipMarkStart(clamp(playhead, 0, safeDuration));
  };

  const handleMarkEnd = () => {
    if (saving) return;
    setErrorText(null);
    const t = clamp(playhead, 0, safeDuration);
    if (lockedStart === null) {
      // Allow single-click intuitive flow: if End pressed before Start, mark Start too.
      clipMarkStart(Math.max(0, t - 15));
    }
    clipMarkEnd(t);
  };

  const handlePreviewClip = () => {
    if (startValue === null) return;
    seekTo(clamp(startValue, 0, safeDuration));
  };

  const handleReset = () => {
    if (saving) return;
    setErrorText(null);
    resetClipState();
  };

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setErrorText(null);

    let s: number;
    let e: number;
    if (offsetMode) {
      s = Math.floor(clamp(playhead - offset!, 0, safeDuration));
      e = Math.floor(clamp(playhead + offset!, 0, safeDuration));
    } else {
      s = Math.floor(lockedStart!);
      e = Math.floor(lockedEnd!);
    }
    e = Math.max(s + 1, e);

    let transcript: string | undefined;
    try {
      transcript = await extractClipTranscript(s, e, context.videoId);
    } catch {
      transcript = undefined;
    }

    const payload: SaveHighlightPayload = {
      url: youtubeWatchUrl(context.videoId),
      title: context.title,
      text: `YouTube clip ${formatClipTime(s)}-${formatClipTime(e)}`,
      color: "sky",
      note: note.trim() || undefined,
      sourceType: "youtube",
      youtubeVideoId: context.videoId,
      clipStart: s,
      clipEnd: e,
      youtubeChannelTitle: context.channelTitle,
      transcript,
    };

    try {
      const response = await chrome.runtime.sendMessage({
        type: "SAVE_HIGHLIGHT",
        payload,
      });
      if (!response?.ok) {
        throw new Error(response?.error ?? "Could not save clip.");
      }
      notifyYouTubeClipSaved();
      setNote("");
      setNoteExpanded(false);
      setJustSaved(true);
      resetClipState();
      window.setTimeout(() => {
        setJustSaved(false);
      }, SAVE_RESET_MS);
    } catch (error) {
      setErrorText(
        friendlyErrorMessage(
          error,
          "Couldn’t save this clip. Please try again.",
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="font-ui relative mb-3 rounded-xl border border-rule-2 bg-paper px-3 py-2.5 text-ink shadow-paper-2">
      {/* Compact single-line header */}
      <div className="flex items-center gap-2">
        <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-accent-tint px-2 font-mono text-[9px] font-semibold uppercase tracking-[0.12em] text-accent-2">
          <Scissors size={10} />
          Clip
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">
          {context.title}
        </span>
        <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-4">
          {formatClipTime(playhead)} / {formatClipTime(duration)}
        </span>
        <button
          type="button"
          aria-label="Close clipper"
          onClick={onClose}
          className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          <X size={13} />
        </button>
      </div>

      {/* Sleek interactive mini-timeline with draggable handles */}
      <div
        ref={railRef}
        onPointerDown={(e) => startDrag("seek", e)}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative mt-2.5 flex h-8 cursor-pointer touch-none select-none items-center"
      >
        {/* Base track */}
        <div className="relative h-1.5 w-full rounded-full bg-paper-3">
          {/* Selected range ribbon */}
          {startPct !== null && endPct !== null && (
            <div
              className="absolute top-0 h-full rounded-full bg-hl-amber transition-[opacity]"
              style={{
                left: `${Math.min(startPct, endPct)}%`,
                width: `${Math.max(1.5, Math.abs(endPct - startPct))}%`,
                boxShadow: "inset 0 0 0 1px oklch(62% 0.16 40 / 0.35)",
              }}
            />
          )}
        </div>

        {/* Live playhead needle */}
        <div
          className="pointer-events-none absolute top-1 h-6 w-[2px] rounded-full bg-accent"
          style={{
            left: `${playheadPct}%`,
            transform: "translateX(-50%)",
          }}
        />

        {/* Draggable Start handle */}
        {startPct !== null && (
          <button
            type="button"
            title={`Start: ${formatClipTime(startValue!)} (drag to trim)`}
            aria-label="Drag start handle"
            onPointerDown={(e) => startDrag("start", e)}
            className="absolute top-1/2 z-10 flex h-5 w-3 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-sm bg-ink text-[9px] font-bold text-paper shadow-sm transition-transform hover:scale-110"
            style={{ left: `${startPct}%` }}
          >
            <span className="h-2.5 w-[1.5px] rounded-full bg-paper/80" />
          </button>
        )}

        {/* Draggable End handle */}
        {endPct !== null && (
          <button
            type="button"
            title={`End: ${formatClipTime(endValue!)} (drag to trim)`}
            aria-label="Drag end handle"
            onPointerDown={(e) => startDrag("end", e)}
            className="absolute top-1/2 z-10 flex h-5 w-3 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-sm bg-ink text-[9px] font-bold text-paper shadow-sm transition-transform hover:scale-110"
            style={{ left: `${endPct}%` }}
          >
            <span className="h-2.5 w-[1.5px] rounded-full bg-paper/80" />
          </button>
        )}
      </div>

      {/* Unified smart control row: Start/End mark buttons + quick ±offset pills */}
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleMarkStart}
            disabled={saving}
            className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[11px] transition-colors disabled:opacity-50 ${
              !offsetMode && lockedStart !== null
                ? "border-accent/60 bg-accent-tint/60 text-ink"
                : "border-rule bg-paper-2 text-ink-2 hover:border-rule-2"
            }`}
          >
            <span className="font-mono text-[9px] uppercase tracking-wider text-ink-4">
              In
            </span>
            <span className="font-mono font-medium tabular-nums">
              {startValue !== null ? formatClipTime(startValue) : "--:--"}
            </span>
            <kbd className="rounded border border-rule bg-paper px-1 font-mono text-[9px] text-ink-4">
              Q
            </kbd>
          </button>
          <button
            type="button"
            onClick={handleMarkEnd}
            disabled={saving}
            className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[11px] transition-colors disabled:opacity-50 ${
              !offsetMode && lockedEnd !== null
                ? "border-accent/60 bg-accent-tint/60 text-ink"
                : "border-rule bg-paper-2 text-ink-2 hover:border-rule-2"
            }`}
          >
            <span className="font-mono text-[9px] uppercase tracking-wider text-ink-4">
              Out
            </span>
            <span className="font-mono font-medium tabular-nums">
              {endValue !== null ? formatClipTime(endValue) : "--:--"}
            </span>
            <kbd className="rounded border border-rule bg-paper px-1 font-mono text-[9px] text-ink-4">
              E
            </kbd>
          </button>
        </div>

        {/* Quick rolling window pills */}
        <div className="flex items-center rounded-lg border border-rule bg-paper-2 p-0.5">
          {OFFSETS.map((o) => {
            const active = o === offset;
            return (
              <button
                key={o}
                type="button"
                disabled={saving}
                onClick={() => clipSetOffset(active ? null : o)}
                className={`h-6 cursor-pointer rounded-md px-2 font-mono text-[10px] font-medium transition-colors disabled:opacity-50 ${
                  active
                    ? "bg-ink text-paper shadow-sm"
                    : "text-ink-3 hover:text-ink"
                }`}
              >
                ±{o}s
              </button>
            );
          })}
        </div>
      </div>

      {/* Expandable note input (tiny 1-line bar until used) */}
      <div className="mt-2">
        {noteExpanded || note ? (
          <textarea
            rows={2}
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => {
              if (!note.trim()) setNoteExpanded(false);
            }}
            placeholder="Why does this moment matter?"
            className="w-full resize-none rounded-lg border border-rule bg-paper-2 px-2.5 py-1.5 text-[12px] leading-snug text-ink outline-none placeholder:text-ink-4 focus:border-accent/60"
          />
        ) : (
          <button
            type="button"
            onClick={() => setNoteExpanded(true)}
            className="flex h-7 w-full cursor-pointer items-center rounded-lg border border-dashed border-rule bg-transparent px-2.5 text-left text-[11px] text-ink-4 transition-colors hover:border-rule-2 hover:bg-paper-2/60 hover:text-ink-2"
          >
            + Add note (optional)
          </button>
        )}
      </div>

      {/* Compact footer with preview jump + reset + save */}
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {hasRange && (
            <button
              type="button"
              onClick={handlePreviewClip}
              title="Jump to clip start to preview"
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-rule bg-paper-2 px-2 font-mono text-[10px] tabular-nums text-ink-2 transition-colors hover:border-ink-4 hover:text-ink"
            >
              <Play size={8} className="fill-current" />
              {selectedSeconds}s
            </button>
          )}
          <span
            className={`truncate text-[10px] ${
              statusInfo.tone === "error"
                ? "text-rose-600"
                : statusInfo.tone === "success"
                  ? "font-medium text-emerald-600"
                  : "text-ink-4"
            }`}
          >
            {statusInfo.text}
          </span>
          {hasAnySelection && (
            <button
              type="button"
              onClick={handleReset}
              disabled={saving}
              title="Reset selection (R)"
              aria-label="Reset clip selection"
              className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              <RotateCcw size={10} />
            </button>
          )}
        </div>

        <Button
          type="button"
          size="sm"
          disabled={!canSave}
          onClick={() => void handleSave()}
          className={`h-7 gap-1.5 rounded-lg px-2.5 text-[11px] font-medium ${
            justSaved ? "bg-emerald-600 text-white hover:bg-emerald-600" : ""
          }`}
        >
          {justSaved ? (
            <>
              <Check size={12} />
              Saved
            </>
          ) : (
            <>
              Save clip
              <kbd className="rounded bg-paper/20 px-1 font-mono text-[9px] text-paper/85">
                S
              </kbd>
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
