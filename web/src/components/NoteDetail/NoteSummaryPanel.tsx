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
import { useState } from "react";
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
    <div
      data-testid="note-summary-panel"
      className="shrink-0 animate-fade-in border-b border-rule bg-paper-2/85 px-4 py-3 sm:px-6"
    >
      <div className="mx-auto max-w-3xl space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-accent-2">
              <Sparkles size={11} />
              AI Summary
            </span>
            {model && !loading && (
              <span className="font-mono text-[10px] text-ink-4">{model}</span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {summary && !loading && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper px-2 text-[10px] text-ink-2 transition-colors hover:border-ink-4 hover:text-ink"
                >
                  {copied ? <Check size={10} /> : <Copy size={10} />}
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  disabled={savingNote}
                  onClick={onSaveAsNote}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper px-2 text-[10px] text-ink-2 transition-colors hover:border-ink-4 hover:text-ink disabled:opacity-50"
                >
                  <FilePlus2 size={10} />
                  {savingNote ? "Saving…" : "Save as note"}
                </button>
              </>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={onRegenerate}
              title="Regenerate summary"
              className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper px-2 text-[10px] text-ink-2 transition-colors hover:border-ink-4 hover:text-ink disabled:opacity-50"
            >
              <RefreshCw size={10} className={loading ? "animate-spin" : ""} />
              <span className="hidden sm:inline">Regenerate</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close summary"
              aria-label="Close summary"
              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-3 hover:text-ink"
            >
              <X size={12} />
            </button>
          </div>
        </div>

        <div className="max-h-[38vh] overflow-y-auto pr-1">
          {loading ? (
            <div className="flex items-center gap-2 py-2 text-xs text-ink-3">
              <Loader2 size={13} className="animate-spin text-accent" />
              Distilling every detail from this note…
            </div>
          ) : error ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-paper px-3 py-2 text-xs text-ink-2">
              <span className="text-rose-600">{error}</span>
              {!hasAiKey && (
                <button
                  type="button"
                  onClick={onConfigureAi}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 text-[11px] text-ink hover:border-ink-4"
                >
                  <Settings size={11} /> Configure AI
                </button>
              )}
            </div>
          ) : summary ? (
            <SimpleMarkdown content={summary} className="text-[12.5px]" />
          ) : null}
        </div>
      </div>
    </div>
  );
}
