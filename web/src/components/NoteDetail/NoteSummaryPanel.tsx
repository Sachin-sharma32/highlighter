import {
  Check,
  Copy,
  FilePlus2,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { SimpleMarkdown } from "@/components/SimpleMarkdown";
import { cn } from "@/lib/utils";

export function NoteSummarizeButton({
  loading,
  open,
  disabled,
  onClick,
}: {
  loading: boolean;
  open: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const title = disabled
    ? "Add text to this note to summarize"
    : open
      ? "Hide AI summary"
      : "Summarize this note with all key details";

  return (
    <button
      type="button"
      data-testid="note-summarize-button"
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={open}
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] transition-colors",
        disabled
          ? "cursor-not-allowed border-rule bg-paper-2/60 text-ink-4 opacity-55"
          : open
            ? "border-accent/40 bg-accent-tint text-ink hover:border-accent/60"
            : "border-rule bg-paper-2 text-ink-2 hover:border-ink-4 hover:text-ink",
      )}
    >
      {loading ? (
        <Loader2 size={10} className="animate-spin text-accent" />
      ) : (
        <Sparkles size={10} className={open ? "text-accent-2" : "text-ink-4"} />
      )}
      <span className="hidden sm:inline">
        {loading ? "Summarizing" : "Summarize"}
      </span>
    </button>
  );
}

/**
 * Zero-layout-shift overlay drawer docked to the right margin of the note pane.
 * Floats cleanly over the note (like a marginalia sidecar) so the editor text
 * and scroll position never move when opening or generating a summary.
 */
export function NoteSummaryPanel({
  open,
  loading,
  summary,
  model,
  error,
  hasAiKey,
  savingNote,
  onRegenerate,
  onSaveAsNote,
  onConfigureAi,
  onClose,
}: {
  open: boolean;
  loading: boolean;
  summary: string | null;
  model: string | null;
  error: string | null;
  hasAiKey: boolean;
  savingNote: boolean;
  onRegenerate: () => void;
  onSaveAsNote: () => void;
  onConfigureAi: () => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  if (!open) return null;

  async function handleCopy() {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failures.
    }
  }

  return (
    <aside
      role="complementary"
      aria-label="AI Summary"
      data-testid="note-summary-panel"
      className="animate-slide-in-right absolute inset-y-0 right-0 z-40 flex w-full flex-col border-l border-rule-2 bg-paper/95 shadow-paper-2 backdrop-blur-md sm:w-[360px] lg:w-[400px]"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-accent-2">
            <Sparkles size={11} />
            Summary
          </span>
          {model && !loading && (
            <span className="truncate font-mono text-[10px] text-ink-4">
              {model}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close summary (Esc)"
          aria-label="Close summary"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          <X size={13} />
        </button>
      </div>

      {/* Scrollable summary body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className="flex flex-col gap-3 py-2">
            <div className="flex items-center gap-2 text-xs text-ink-3">
              <Loader2 size={13} className="animate-spin text-accent" />
              Distilling every detail from this note…
            </div>
            <div className="space-y-2 pt-1">
              <div className="h-3 w-2/3 animate-pulse rounded bg-paper-3" />
              <div className="h-2.5 w-full animate-pulse rounded bg-paper-3/80" />
              <div className="h-2.5 w-11/12 animate-pulse rounded bg-paper-3/80" />
              <div className="h-2.5 w-4/5 animate-pulse rounded bg-paper-3/80" />
              <div className="mt-3 h-3 w-1/3 animate-pulse rounded bg-paper-3" />
              <div className="h-2.5 w-full animate-pulse rounded bg-paper-3/80" />
              <div className="h-2.5 w-5/6 animate-pulse rounded bg-paper-3/80" />
            </div>
          </div>
        ) : error ? (
          <div className="space-y-2.5 rounded-lg border border-rule bg-paper-2 p-3 text-xs text-ink-2">
            <p className="text-rose-600">{error}</p>
            {!hasAiKey && (
              <button
                type="button"
                onClick={onConfigureAi}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-rule bg-paper px-2.5 text-[11px] font-medium text-ink transition-colors hover:border-ink-4"
              >
                <Settings size={11} /> Configure AI &amp; MCP
              </button>
            )}
          </div>
        ) : summary ? (
          <SimpleMarkdown content={summary} className="text-[12.5px]" />
        ) : null}
      </div>

      {/* Footer actions */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-rule bg-paper-2/60 px-3 py-2">
        <button
          type="button"
          disabled={loading}
          onClick={onRegenerate}
          title="Regenerate summary"
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-ink-3 transition-colors hover:bg-paper-3/70 hover:text-ink disabled:opacity-50"
        >
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          Regenerate
        </button>

        {summary && !loading && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-rule bg-paper px-2.5 text-[11px] text-ink-2 transition-colors hover:border-ink-4 hover:text-ink"
            >
              {copied ? <Check size={11} /> : <Copy size={11} />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              disabled={savingNote}
              onClick={onSaveAsNote}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-ink px-2.5 text-[11px] font-medium text-paper transition-colors hover:bg-ink-2 disabled:opacity-50"
            >
              <FilePlus2 size={11} />
              {savingNote ? "Saving…" : "Save as note"}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
