import { useCallback, useEffect, useState } from "react";
import {
  BookMarked,
  CheckSquare,
  Database,
  FileText,
  Highlighter,
  Plus,
  Search,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  formatRelativeSyncTime,
  OFFLINE_MIRROR_SYNCED_EVENT,
  OPEN_OFFLINE_LIBRARY_EVENT,
} from "@/lib/desktopStorage";
import { formatCacheSize } from "@/lib/desktopFlashcards";
import { cn } from "@/lib/utils";

type FilterTab = "all" | "highlight" | "note" | "book_highlight" | "todo";

export function OfflineBanner() {
  const runningInDesktop = isDesktopApp();
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [status, setStatus] = useState<OfflineStorageStatus | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);

  const [tab, setTab] = useState<FilterTab>("all");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<OfflineSearchHit[]>([]);
  const [selected, setSelected] = useState<OfflineSearchHit | null>(null);
  const [captureKind, setCaptureKind] = useState<"todo" | "note">("todo");
  const [captureDraft, setCaptureDraft] = useState("");
  const [savingCapture, setSavingCapture] = useState(false);

  const refreshStatus = useCallback(async () => {
    if (!runningInDesktop) return;
    const next = await getOfflineStorageStatus();
    setStatus(next);
  }, [runningInDesktop]);

  useEffect(() => {
    if (!runningInDesktop) return;
    void refreshStatus();

    const onOnline = () => {
      setOnline(true);
      void refreshStatus();
    };
    const onOffline = () => {
      setOnline(false);
      void refreshStatus();
    };
    const onOpenViewer = () => {
      setViewerOpen(true);
      void refreshStatus();
    };
    const onSynced = () => void refreshStatus();

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener(OPEN_OFFLINE_LIBRARY_EVENT, onOpenViewer);
    window.addEventListener(OFFLINE_MIRROR_SYNCED_EVENT, onSynced);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener(OPEN_OFFLINE_LIBRARY_EVENT, onOpenViewer);
      window.removeEventListener(OFFLINE_MIRROR_SYNCED_EVENT, onSynced);
    };
  }, [refreshStatus, runningInDesktop]);

  useEffect(() => {
    if (!viewerOpen || !runningInDesktop) return;
    let active = true;
    const load = async () => {
      const trimmed = query.trim();
      const rows = trimmed
        ? await searchOfflineMirror(trimmed, 60)
        : tab === "all"
          ? await searchOfflineMirror("", 60)
          : await listOfflineItems(tab, 80);
      if (!active) return;
      const filtered =
        trimmed && tab !== "all" ? rows.filter((r) => r.kind === tab) : rows;
      setItems(filtered);
      setSelected((prev) => {
        if (prev && filtered.some((r) => r.itemId === prev.itemId)) return prev;
        return filtered[0] ?? null;
      });
    };
    void load();
    return () => {
      active = false;
    };
  }, [query, runningInDesktop, tab, viewerOpen]);

  if (!runningInDesktop) return null;

  const pendingOutbox = status?.mirror.pendingOutboxCount ?? 0;
  const showStrip = !online || pendingOutbox > 0;

  async function handleQuickOfflineCapture(e: React.FormEvent) {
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
          ? "Saved task to local offline queue — will sync when online"
          : "Saved note to local offline queue — will sync when online",
      );
      await refreshStatus();
    } catch {
      toast.error("Could not queue offline capture.");
    } finally {
      setSavingCapture(false);
    }
  }

  return (
    <>
      {showStrip && (
        <div
          data-testid="desktop-offline-banner"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-center gap-2">
            <WifiOff size={13} className="shrink-0" />
            <span className="font-medium">
              {!online
                ? "Offline mode"
                : `${pendingOutbox} offline capture${pendingOutbox === 1 ? "" : "s"} waiting to sync`}
            </span>
            {status?.mirror.lastSyncedAt && (
              <span className="font-mono text-[10.5px] opacity-80">
                · Local SQLite mirror synced{" "}
                {formatRelativeSyncTime(status.mirror.lastSyncedAt)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setViewerOpen(true)}
            className="inline-flex h-6 items-center gap-1.5 rounded-md border border-amber-600/35 bg-paper px-2.5 text-[11px] font-medium text-ink transition-colors hover:bg-paper-2"
          >
            <Database size={11} />
            Browse Offline Library
          </button>
        </div>
      )}

      <Dialog open={viewerOpen} onOpenChange={setViewerOpen}>
        <DialogContent className="flex h-[78vh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 border-b border-rule px-5 py-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <DialogTitle className="flex items-center gap-2 font-display text-lg">
                  <Database size={16} className="text-accent" />
                  Local Offline Mirror (SQLite FTS5)
                </DialogTitle>
                <DialogDescription className="mt-0.5 text-xs text-ink-3">
                  {status
                    ? `${status.mirror.highlightCount} highlights · ${status.mirror.noteCount} notes · ${status.mirror.bookHighlightCount} book quotes · ${status.mirror.todoCount} tasks · ${formatCacheSize(status.mirror.dbSizeBytes)} on disk`
                    : "Search and read your synced Marginalia library completely offline."}
                </DialogDescription>
              </div>
              <span className="shrink-0 rounded-md border border-rule bg-paper-2 px-2 py-0.5 font-mono text-[10px] text-ink-3">
                {status?.mirror.lastSyncedAt
                  ? `Synced ${formatRelativeSyncTime(status.mirror.lastSyncedAt)}`
                  : "Not synced yet"}
              </span>
            </div>
          </DialogHeader>

          {/* Search + Tabs */}
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-rule bg-paper-2/50 px-4 py-2.5">
            <div className="relative min-w-[200px] flex-1">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-4"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Instant local full-text search…"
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
          </div>

          {/* Master / detail offline reader */}
          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[290px_1fr]">
            <div className="overflow-y-auto border-b border-rule p-2 md:border-b-0 md:border-r">
              {items.length === 0 ? (
                <div className="px-3 py-8 text-center text-xs text-ink-4">
                  No local matches yet.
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
                          "flex w-full flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left transition-colors",
                          active
                            ? "border-accent/45 bg-accent-tint/50 text-ink"
                            : "border-transparent hover:bg-paper-2",
                        )}
                      >
                        <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-ink-4">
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

            <div className="overflow-y-auto p-5">
              {selected ? (
                <article className="space-y-3">
                  <div className="space-y-1 border-b border-rule pb-3">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
                      {selected.kind.replace("_", " ")}
                      {selected.subtitle ? ` · ${selected.subtitle}` : ""}
                    </div>
                    <h3 className="m-0 font-display text-xl font-medium text-ink">
                      {selected.title}
                    </h3>
                  </div>
                  <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
                    {selected.body || "No body content."}
                  </div>
                </article>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-ink-4">
                  Select an item to read offline.
                </div>
              )}
            </div>
          </div>

          {/* Offline Outbox quick capture strip */}
          <form
            onSubmit={(e) => void handleQuickOfflineCapture(e)}
            className="flex shrink-0 items-center gap-2 border-t border-rule bg-paper-2 px-4 py-2.5"
          >
            <select
              aria-label="Offline capture type"
              value={captureKind}
              onChange={(e) =>
                setCaptureKind(e.target.value as "todo" | "note")
              }
              className="h-8 rounded-md border border-rule bg-paper px-2 text-xs text-ink outline-none"
            >
              <option value="todo">Offline task</option>
              <option value="note">Offline note</option>
            </select>
            <Input
              value={captureDraft}
              onChange={(e) => setCaptureDraft(e.target.value)}
              placeholder="Capture a thought offline — auto-syncs to Marginalia when back online…"
              className="h-8 flex-1 bg-paper text-xs"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!captureDraft.trim() || savingCapture}
              className="h-8 gap-1 bg-ink px-3 text-xs text-paper hover:bg-ink-2"
            >
              <Plus size={12} /> Queue
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
