import { useCallback, useEffect, useState } from "react";
import {
  BookMarked,
  CheckSquare,
  Database,
  FileText,
  Highlighter,
  Plus,
  RefreshCw,
  Search,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { DesktopWindowControls } from "@/components/DesktopWindowControls";
import { BrandMark } from "@/components/BrandMark";
import { SimpleMarkdown } from "@/components/SimpleMarkdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  enqueueOfflineOutbox,
  getOfflineStorageStatus,
  isDesktopApp,
  listOfflineItems,
  searchOfflineMirror,
  type OfflineSearchHit,
  type OfflineStorageStatus,
} from "@/lib/desktop";
import { formatRelativeSyncTime } from "@/lib/desktopStorage";
import { formatCacheSize } from "@/lib/desktopFlashcards";
import { cn } from "@/lib/utils";

type FilterTab = "all" | "highlight" | "note" | "book_highlight" | "todo";

/**
 * Full-window offline fallback workspace rendered immediately when the Windows
 * desktop app is opened without internet connectivity (so Convex auth never
 * blocks the screen on "Loading…"). Automatically yields back to the live
 * Dashboard as soon as connectivity returns.
 */
export function OfflineWorkspace() {
  const desktop = isDesktopApp();
  const [status, setStatus] = useState<OfflineStorageStatus | null>(null);
  const [tab, setTab] = useState<FilterTab>("all");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<OfflineSearchHit[]>([]);
  const [selected, setSelected] = useState<OfflineSearchHit | null>(null);
  const [captureKind, setCaptureKind] = useState<"todo" | "note">("todo");
  const [captureDraft, setCaptureDraft] = useState("");
  const [savingCapture, setSavingCapture] = useState(false);

  const refreshStatus = useCallback(async () => {
    if (!desktop) return;
    const next = await getOfflineStorageStatus();
    setStatus(next);
  }, [desktop]);

  const loadItems = useCallback(async () => {
    if (!desktop) return;
    const trimmed = query.trim();
    const rows = trimmed
      ? await searchOfflineMirror(trimmed, 80)
      : tab === "all"
        ? await searchOfflineMirror("", 80)
        : await listOfflineItems(tab, 100);
    const filtered =
      trimmed && tab !== "all" ? rows.filter((r) => r.kind === tab) : rows;
    setItems(filtered);
    setSelected((prev) => {
      if (prev && filtered.some((r) => r.itemId === prev.itemId)) return prev;
      return filtered[0] ?? null;
    });
  }, [desktop, query, tab]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  async function handleQuickCapture(e: React.FormEvent) {
    e.preventDefault();
    const clean = captureDraft.trim();
    if (!clean || savingCapture) return;
    setSavingCapture(true);
    try {
      if (captureKind === "todo") {
        await enqueueOfflineOutbox("todo", { text: clean });
      } else {
        await enqueueOfflineOutbox("note", {
          title: clean.slice(0, 80),
          markdown: clean,
        });
      }
      setCaptureDraft("");
      toast.success(
        captureKind === "todo"
          ? "Saved task to local offline queue — will sync automatically when back online"
          : "Saved note to local offline queue — will sync automatically when back online",
      );
      await refreshStatus();
    } catch {
      toast.error("Could not queue offline capture.");
    } finally {
      setSavingCapture(false);
    }
  }

  function handleRetryConnection() {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      toast.message("Still offline — connect to the internet and retry.");
      return;
    }
    window.location.reload();
  }

  const pendingCount = status?.mirror.pendingOutboxCount ?? 0;

  return (
    <div
      data-testid="desktop-offline-workspace"
      className="flex h-screen w-screen flex-col overflow-hidden bg-paper font-ui text-ink"
    >
      {/* Integrated native desktop title bar */}
      <header className="flex h-[50px] shrink-0 select-none items-center border-b border-rule bg-paper-2 pl-4">
        <div className="flex items-center gap-2.5">
          <BrandMark size={26} />
          <span className="font-display text-base font-semibold tracking-tight text-ink">
            Marginalia
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 font-mono text-[10.5px] font-medium text-amber-800 dark:text-amber-200">
            <WifiOff size={11} />
            Offline Mode
          </span>
          {status?.mirror.lastSyncedAt && (
            <span className="hidden font-mono text-[10.5px] text-ink-4 sm:inline">
              Synced {formatRelativeSyncTime(status.mirror.lastSyncedAt)}
            </span>
          )}
          {pendingCount > 0 && (
            <span className="rounded-md border border-rule bg-paper px-2 py-0.5 font-mono text-[10px] text-ink-3">
              {pendingCount} queued to sync
            </span>
          )}
        </div>

        <div data-tauri-drag-region className="h-full flex-1 cursor-default" />

        <div className="flex h-full items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRetryConnection}
            className="h-7 gap-1.5 rounded-md text-xs"
          >
            <RefreshCw size={11} />
            Reconnect
          </Button>
          <DesktopWindowControls />
        </div>
      </header>

      {/* Search + Category Tabs + Mirror Summary */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-rule bg-paper-2/50 px-4 py-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-4"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your local SQLite mirror (highlights, notes, books, tasks)…"
            className="h-8 bg-paper pl-8 pr-7 text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {(
            [
              { id: "all", label: "All" },
              { id: "highlight", label: "Highlights" },
              { id: "note", label: "Notes" },
              { id: "book_highlight", label: "Books" },
              { id: "todo", label: "Tasks" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "h-7 rounded-md border px-2.5 text-[11px] font-medium transition-colors",
                tab === t.id
                  ? "border-accent/50 bg-accent-tint text-ink"
                  : "border-rule bg-paper text-ink-3 hover:text-ink",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {status && (
          <div className="hidden items-center gap-1.5 font-mono text-[10.5px] text-ink-4 lg:flex">
            <Database size={11} />
            <span>
              {status.mirror.highlightCount} highlights ·{" "}
              {status.mirror.noteCount} notes · {status.mirror.todoCount} tasks
              ({formatCacheSize(status.mirror.dbSizeBytes)})
            </span>
          </div>
        )}
      </div>

      {/* Master / Detail Local SQLite Reader */}
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[320px_1fr]">
        <div className="overflow-y-auto border-b border-rule p-2.5 md:border-b-0 md:border-r">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center text-xs text-ink-4">
              <Database size={20} className="opacity-50" />
              <p className="m-0 font-medium text-ink-3">
                {status?.mirror.lastSyncedAt
                  ? "No local matches for this filter."
                  : "Your local offline mirror hasn't synced yet."}
              </p>
              <p className="m-0 max-w-[240px] text-[11px] leading-relaxed">
                {status?.mirror.lastSyncedAt
                  ? "Try clearing your search or switching tabs."
                  : "Sign in once while online and Marginalia will keep an automatic local copy here."}
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {items.map((item) => {
                const active =
                  selected?.kind === item.kind &&
                  selected?.itemId === item.itemId;
                return (
                  <button
                    key={`${item.kind}:${item.itemId}`}
                    type="button"
                    onClick={() => setSelected(item)}
                    className={cn(
                      "flex w-full flex-col gap-0.5 rounded-md border px-3 py-2 text-left transition-colors",
                      active
                        ? "border-accent/45 bg-accent-tint/50 text-ink"
                        : "border-transparent hover:bg-paper-2",
                    )}
                  >
                    <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase text-ink-4">
                      {item.kind === "highlight" ? (
                        <Highlighter size={10} />
                      ) : item.kind === "note" ? (
                        <FileText size={10} />
                      ) : item.kind === "book_highlight" ? (
                        <BookMarked size={10} />
                      ) : (
                        <CheckSquare size={10} />
                      )}
                      <span>{item.kind.replace("_", " ")}</span>
                    </div>
                    <div className="line-clamp-1 text-xs font-medium text-ink">
                      {item.title}
                    </div>
                    {item.body && (
                      <div className="line-clamp-2 text-[11px] text-ink-3">
                        {item.body}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="overflow-y-auto p-6">
          {selected ? (
            <article className="mx-auto max-w-3xl space-y-4">
              <div className="space-y-1 border-b border-rule pb-3">
                <div className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
                  {selected.kind.replace("_", " ")}
                  {selected.subtitle ? ` · ${selected.subtitle}` : ""}
                </div>
                <h1 className="m-0 font-display text-2xl font-medium text-ink">
                  {selected.title}
                </h1>
              </div>
              {selected.kind === "note" ? (
                <SimpleMarkdown content={selected.body || "Empty note."} />
              ) : (
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
                  {selected.body || "No body content."}
                </div>
              )}
            </article>
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-ink-4">
              Select any item from your local mirror to read offline.
            </div>
          )}
        </div>
      </div>

      {/* Offline Outbox Quick Capture */}
      <form
        onSubmit={(e) => void handleQuickCapture(e)}
        className="flex shrink-0 items-center gap-2 border-t border-rule bg-paper-2 px-4 py-2.5"
      >
        <select
          aria-label="Offline capture type"
          value={captureKind}
          onChange={(e) => setCaptureKind(e.target.value as "todo" | "note")}
          className="h-8 rounded-md border border-rule bg-paper px-2 text-xs text-ink outline-none"
        >
          <option value="todo">Offline task</option>
          <option value="note">Offline note</option>
        </select>
        <Input
          value={captureDraft}
          onChange={(e) => setCaptureDraft(e.target.value)}
          placeholder="Capture a task or note offline — syncs automatically to Marginalia when back online…"
          className="h-8 flex-1 bg-paper text-xs"
        />
        <Button
          type="submit"
          size="sm"
          disabled={!captureDraft.trim() || savingCapture}
          className="h-8 gap-1 bg-ink px-3 text-xs text-paper hover:bg-ink-2"
        >
          <Plus size={12} /> Queue Offline
        </Button>
      </form>
    </div>
  );
}
