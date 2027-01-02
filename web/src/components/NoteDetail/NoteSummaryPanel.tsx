import {
  Check,
  ChevronDown,
  Copy,
  FilePlus2,
  Lightbulb,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SimpleMarkdown } from "@/components/SimpleMarkdown";
import { useIsMobile } from "@/hooks/useIsMobile";
import { IosSheet } from "@/components/mobile/IosSheet";
import { IosSegmentedControl } from "@/components/mobile/IosSegmentedControl";
import { cn } from "@/lib/utils";

export type NoteAiMode = "summary" | "layman";

export function NoteSummarizeButton({
  loading,
  open,
  activeMode,
  disabled,
  onSelectMode,
}: {
  loading: boolean;
  open: boolean;
  activeMode: NoteAiMode;
  disabled?: boolean;
  onSelectMode: (mode: NoteAiMode) => void;
}) {
  const title = disabled
    ? "Add text to this note to use AI"
    : "Summarize or explain this note";

  const label = loading
    ? activeMode === "layman"
      ? "Explaining"
      : "Summarizing"
    : open && activeMode === "layman"
      ? "Layman"
      : "Summarize";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        data-testid="note-summarize-button"
        disabled={disabled}
        title={title}
        aria-label={title}
        className={cn(
          "inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] outline-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4",
          disabled
            ? "cursor-not-allowed border-rule bg-paper-2/60 text-ink-4 opacity-55"
            : open
              ? "border-accent/40 bg-accent-tint text-ink hover:border-accent/60"
              : "border-rule bg-paper-2 text-ink-2 hover:border-ink-4 hover:text-ink",
        )}
      >
        {loading ? (
          <Loader2 size={10} className="animate-spin text-accent" />
        ) : activeMode === "layman" && open ? (
          <Lightbulb size={10} className="text-accent-2" />
        ) : (
          <Sparkles
            size={10}
            className={open ? "text-accent-2" : "text-ink-4"}
          />
        )}
        <span className="hidden sm:inline">{label}</span>
        <ChevronDown size={9} className="text-ink-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-[208px]"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <DropdownMenuItem
          data-testid="note-ai-summary-option"
          onSelect={() => onSelectMode("summary")}
          className="items-start gap-2.5 py-2"
        >
          <Sparkles size={13} className="mt-0.5 shrink-0 text-accent-2" />
          <div className="flex flex-col">
            <span className="text-xs font-medium text-ink">Summary</span>
            <span className="text-[11px] text-ink-4">
              Short TL;DR &amp; main points
            </span>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem
          data-testid="note-ai-layman-option"
          onSelect={() => onSelectMode("layman")}
          className="items-start gap-2.5 py-2"
        >
          <Lightbulb size={13} className="mt-0.5 shrink-0 text-accent-2" />
          <div className="flex flex-col">
            <span className="text-xs font-medium text-ink">
              Explain in layman
            </span>
            <span className="text-[11px] text-ink-4">
              Simple everyday language
            </span>
          </div>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Zero-layout-shift overlay drawer docked to the right margin of the note pane.
 * All actions sit at the TOP so the extension's floating bottom-right Tasks
 * button never collides with any panel controls.
 */
export function NoteSummaryPanel({
  open,
  mode,
  loading,
  summary,
  model,
  error,
  hasAiKey,
  savingNote,
  onModeChange,
  onRegenerate,
  onSaveAsNote,
  onConfigureAi,
  onClose,
}: {
  open: boolean;
  mode: NoteAiMode;
  loading: boolean;
  summary: string | null;
  model: string | null;
  error: string | null;
  hasAiKey: boolean;
  savingNote: boolean;
  onModeChange: (mode: NoteAiMode) => void;
  onRegenerate: () => void;
  onSaveAsNote: () => void;
  onConfigureAi: () => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const isMobile = useIsMobile();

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

  if (isMobile) {
    return (
      <IosSheet
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title={mode === "layman" ? "Plain Language" : "Summary"}
        subtitle={model ?? undefined}
        height="tall"
        testId="note-summary-panel"
        footer={
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={onRegenerate}
              className="ios-chrome flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-rule bg-paper text-[14px] font-medium text-ink-2 active:bg-paper-2 disabled:opacity-45"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Regenerate
            </button>
            {summary && !loading && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="ios-chrome flex h-11 items-center justify-center gap-1.5 rounded-xl border border-rule bg-paper px-4 text-[14px] font-medium text-ink-2 active:bg-paper-2"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  disabled={savingNote}
                  onClick={onSaveAsNote}
                  className="ios-chrome flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-ink text-[14px] font-semibold text-paper active:scale-95 disabled:opacity-45"
                >
                  <FilePlus2 size={14} />
                  {savingNote ? "Saving…" : "Save Note"}
                </button>
              </>
            )}
          </div>
        }
      >
        <div className="space-y-4 p-4">
          <IosSegmentedControl
            ariaLabel="AI explanation mode"
            value={mode}
            onChange={onModeChange}
            options={[
              {
                value: "summary",
                label: "Summary",
                icon: <Sparkles size={13} />,
              },
              {
                value: "layman",
                label: "Plain Language",
                icon: <Lightbulb size={13} />,
              },
            ]}
          />

          <div className="rounded-[14px] border border-rule/70 bg-[var(--ios-grouped-card)] p-4">
            {loading ? (
              <div className="space-y-3 py-2">
                <div className="flex items-center gap-2 text-[14px] text-ink-3">
                  <Loader2 size={15} className="animate-spin text-accent" />
                  {mode === "layman"
                    ? "Breaking it down in simple terms…"
                    : "Distilling the main points…"}
                </div>
                <div className="space-y-2 pt-1">
                  <div className="h-3.5 w-2/3 animate-pulse rounded bg-paper-3" />
                  <div className="h-3 w-full animate-pulse rounded bg-paper-3/80" />
                  <div className="h-3 w-11/12 animate-pulse rounded bg-paper-3/80" />
                </div>
              </div>
            ) : error ? (
              <div className="space-y-3 text-[14px]">
                <p className="m-0 text-rose-600 dark:text-rose-400">{error}</p>
                {!hasAiKey && (
                  <button
                    type="button"
                    onClick={onConfigureAi}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rule bg-paper-2 px-3.5 text-[14px] font-medium text-ink"
                  >
                    <Settings size={14} /> Configure AI &amp; MCP
                  </button>
                )}
              </div>
            ) : summary ? (
              <SimpleMarkdown
                content={summary}
                className="text-[15px] leading-relaxed"
              />
            ) : null}
          </div>
        </div>
      </IosSheet>
    );
  }

  return (
    <aside
      role="complementary"
      aria-label={mode === "layman" ? "Plain-English explanation" : "Summary"}
      data-testid="note-summary-panel"
      className="animate-slide-in-right absolute inset-y-0 right-0 z-40 flex w-full flex-col border-l border-rule-2 bg-paper/95 shadow-paper-2 backdrop-blur-md sm:w-[360px] lg:w-[400px]"
    >
      {/* Top header: mode switcher + close */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule px-3.5 py-2.5">
        <div className="inline-flex items-center rounded-lg border border-rule bg-paper-2 p-0.5">
          <button
            type="button"
            onClick={() => onModeChange("summary")}
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium outline-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4",
              mode === "summary"
                ? "bg-paper text-ink shadow-sm"
                : "text-ink-3 hover:text-ink",
            )}
          >
            <Sparkles
              size={10}
              className={mode === "summary" ? "text-accent-2" : "text-ink-4"}
            />
            Summary
          </button>
          <button
            type="button"
            onClick={() => onModeChange("layman")}
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium outline-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4",
              mode === "layman"
                ? "bg-paper text-ink shadow-sm"
                : "text-ink-3 hover:text-ink",
            )}
          >
            <Lightbulb
              size={10}
              className={mode === "layman" ? "text-accent-2" : "text-ink-4"}
            />
            Layman
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          title="Close panel (Esc)"
          aria-label="Close panel"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-4 outline-none transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4"
        >
          <X size={13} />
        </button>
      </div>

      {/* Top action toolbar — kept clear of the extension's bottom-right Tasks button */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule bg-paper-2/50 px-3.5 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loading}
            onClick={onRegenerate}
            title="Regenerate"
            className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper px-2 text-[10px] text-ink-2 outline-none transition-colors hover:border-ink-4 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4 disabled:opacity-50"
          >
            <RefreshCw size={10} className={loading ? "animate-spin" : ""} />
            Regenerate
          </button>
          {summary && !loading && (
            <>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper px-2 text-[10px] text-ink-2 outline-none transition-colors hover:border-ink-4 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4"
              >
                {copied ? <Check size={10} /> : <Copy size={10} />}
                {copied ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                disabled={savingNote}
                onClick={onSaveAsNote}
                className="inline-flex h-6 items-center gap-1 rounded-md bg-ink px-2 text-[10px] font-medium text-paper outline-none transition-colors hover:bg-ink-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4 disabled:opacity-50"
              >
                <FilePlus2 size={10} />
                {savingNote ? "Saving…" : "Save"}
              </button>
            </>
          )}
        </div>
        {model && !loading && (
          <span className="max-w-[110px] truncate font-mono text-[9.5px] text-ink-4">
            {model}
          </span>
        )}
      </div>

      {/* Scrollable body with generous bottom clearance for the floating Tasks button */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-20 pt-4">
        {loading ? (
          <div className="flex flex-col gap-3 py-1">
            <div className="flex items-center gap-2 text-xs text-ink-3">
              <Loader2 size={13} className="animate-spin text-accent" />
              {mode === "layman"
                ? "Breaking it down in simple terms…"
                : "Distilling the main points…"}
            </div>
            <div className="space-y-2 pt-1">
              <div className="h-3 w-2/3 animate-pulse rounded bg-paper-3" />
              <div className="h-2.5 w-full animate-pulse rounded bg-paper-3/80" />
              <div className="h-2.5 w-11/12 animate-pulse rounded bg-paper-3/80" />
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
    </aside>
  );
}
