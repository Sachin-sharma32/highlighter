import type { ReactNode } from "react";
import {
  ArrowLeft,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FilePlus2,
  Globe,
  Layers,
  Link,
  Share2,
  Trash2,
} from "lucide-react";
import { IconBtn } from "./IconBtn";

export function DetailToolbar({
  positionLabel,
  sourceHref,
  hasPrevious,
  hasNext,
  creatingNote,
  alwaysShowBack = false,
  leftSlot,
  reserveRightSpace = false,
  onBack,
  onPrevious,
  onNext,
  onCopy,
  onShare,
  onCopyLink,
  onPromoteToNote,
  onCreateTask,
  onCreateFlashcard,
  onOpenInSideBrowser,
  onDelete,
}: {
  positionLabel?: string;
  sourceHref: string;
  hasPrevious: boolean;
  hasNext: boolean;
  creatingNote?: boolean;
  alwaysShowBack?: boolean;
  leftSlot?: ReactNode;
  reserveRightSpace?: boolean;
  onBack?: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onCopy: () => void;
  onShare: () => void;
  onCopyLink: () => void;
  onPromoteToNote: () => void;
  onCreateTask?: () => void;
  onCreateFlashcard?: () => void;
  onOpenInSideBrowser?: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      className={`flex min-h-[44px] shrink-0 flex-wrap items-center gap-1 border-b border-rule px-3 py-1.5 sm:px-5 ${
        reserveRightSpace ? "pr-14 sm:pr-14" : ""
      }`}
    >
      {leftSlot ? (
        <div className="mr-1 shrink-0">{leftSlot}</div>
      ) : (
        onBack && (
          <button
            onClick={onBack}
            aria-label="Back to list"
            title="Back to list"
            className={`mr-0.5 flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink ${
              alwaysShowBack ? "" : "md:hidden"
            }`}
          >
            <ArrowLeft size={15} />
          </button>
        )
      )}
      <IconBtn
        onClick={onPrevious}
        disabled={!hasPrevious}
        title="Previous (K)"
      >
        <ChevronLeft size={13} />
      </IconBtn>
      <IconBtn onClick={onNext} disabled={!hasNext} title="Next (J)">
        <ChevronRight size={13} />
      </IconBtn>
      {positionLabel && (
        <span className="ml-1.5 font-mono text-[10.5px] tabular-nums text-ink-4">
          {positionLabel}
        </span>
      )}

      <div className="flex-1" />

      <button
        type="button"
        disabled={creatingNote}
        onClick={onPromoteToNote}
        title="Create a full note from this highlight"
        className="mr-1 inline-flex h-7 items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-2.5 text-[11px] font-medium text-ink-2 transition-colors hover:border-rule-2 hover:bg-paper-3 hover:text-ink disabled:opacity-50"
      >
        <FilePlus2 size={12} />
        <span className="hidden sm:inline">
          {creatingNote ? "Creating…" : "Send to note"}
        </span>
      </button>

      {onCreateTask && (
        <IconBtn onClick={onCreateTask} title="Turn into task">
          <CheckSquare size={13} />
        </IconBtn>
      )}
      {onCreateFlashcard && (
        <IconBtn onClick={onCreateFlashcard} title="Add to Anki deck">
          <Layers size={13} />
        </IconBtn>
      )}

      <IconBtn onClick={onCopy} title="Copy quote (C)">
        <Copy size={13} />
      </IconBtn>
      <IconBtn onClick={onCopyLink} title="Copy source link">
        <Link size={13} />
      </IconBtn>
      <IconBtn onClick={onShare} title="Share highlight">
        <Share2 size={13} />
      </IconBtn>
      {onOpenInSideBrowser && (
        <IconBtn
          onClick={onOpenInSideBrowser}
          title="Open source in side-panel browser"
        >
          <Globe size={13} />
        </IconBtn>
      )}
      <a
        href={sourceHref}
        target="_blank"
        rel="noopener noreferrer"
        title="Open source page"
        aria-label="Open source page"
        className="flex h-7 w-7 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
      >
        <ExternalLink size={13} />
      </a>
      <button
        onClick={onDelete}
        title="Delete highlight"
        aria-label="Delete highlight"
        className="flex h-7 w-7 items-center justify-center rounded-md text-ink-4 transition-all duration-150 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 active:scale-95"
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}
