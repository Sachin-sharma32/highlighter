import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import {
  Archive,
  BookMarked,
  BookOpen,
  Check,
  CheckSquare,
  Clock,
  Folder,
  Highlighter,
  Layers,
  MoreHorizontal,
  NotebookPen,
  PenLine,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type {
  ArchiveEntityType,
  ArchiveItemKind,
  ArchiveRetentionDays,
  ArchivedListItem,
} from "../../../convex/archive";
import { Button } from "@/components/ui/button";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { friendlyErrorMessage } from "@/lib/errors";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useAppStore } from "@/store";
import { isDesktopApp } from "@/lib/desktop";
import {
  IosBackButton,
  IosLargeTitle,
  IosNavBar,
  useCollapsibleTitle,
} from "@/components/mobile/IosNavBar";
import { IosActionSheet } from "@/components/mobile/IosSheet";
import { IosSwipeBack } from "@/components/mobile/IosSwipeBack";
import { cn } from "@/lib/utils";

type CategoryFilter =
  | "all"
  | "notes"
  | "highlights"
  | "todos"
  | "collections"
  | "books"
  | "flashcards";

const CATEGORY_LABELS: Record<CategoryFilter, string> = {
  all: "All",
  notes: "Notes",
  highlights: "Highlights",
  todos: "Tasks",
  collections: "Collections",
  books: "Books",
  flashcards: "Flashcards",
};

const KIND_LABELS: Record<ArchiveItemKind, string> = {
  note: "Note",
  whiteboard: "Whiteboard",
  highlight: "Highlight",
  youtube: "YouTube clip",
  collection: "Collection",
  todo: "Task",
  book: "Book",
  bookHighlight: "Book highlight",
  flashcardDeck: "Deck",
  flashcardNote: "Flashcard",
};

const COLOR_DOT: Record<string, string> = {
  amber: "bg-hl-amber",
  rose: "bg-hl-rose",
  sage: "bg-hl-sage",
  sky: "bg-hl-sky",
  violet: "bg-hl-violet",
};

function categoryOf(entityType: ArchiveEntityType): CategoryFilter {
  if (entityType === "notes") return "notes";
  if (entityType === "highlights") return "highlights";
  if (entityType === "todos") return "todos";
  if (entityType === "collections") return "collections";
  if (entityType === "books" || entityType === "bookHighlights") return "books";
  return "flashcards";
}

function itemKey(item: { entityType: ArchiveEntityType; id: string }): string {
  return `${item.entityType}:${item.id}`;
}

function formatRelativeArchived(archivedAt: number, now: number): string {
  const diffMs = Math.max(0, now - archivedAt);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  return `${days}d ago`;
}

function formatDaysLeft(
  expiresAt: number,
  now: number,
): {
  label: string;
  urgent: boolean;
} {
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) {
    return { label: "Deletes soon", urgent: true };
  }
  const daysLeft = Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
  if (daysLeft <= 1) {
    return { label: "Deletes in <1 day", urgent: true };
  }
  return {
    label: `Deletes in ${daysLeft} days`,
    urgent: daysLeft <= 5,
  };
}

function KindIcon({ kind, color }: { kind: ArchiveItemKind; color?: string }) {
  const dotColor = color ? COLOR_DOT[color] : undefined;
  let icon: React.ReactNode;
  switch (kind) {
    case "note":
      icon = <NotebookPen size={14} />;
      break;
    case "whiteboard":
      icon = <PenLine size={14} />;
      break;
    case "highlight":
      icon = <Highlighter size={14} />;
      break;
    case "youtube":
      icon = <Play size={13} />;
      break;
    case "collection":
      icon = <Folder size={14} />;
      break;
    case "todo":
      icon = <CheckSquare size={14} />;
      break;
    case "book":
      icon = <BookMarked size={14} />;
      break;
    case "bookHighlight":
      icon = <BookOpen size={14} />;
      break;
    case "flashcardDeck":
      icon = <Layers size={14} />;
      break;
    case "flashcardNote":
      icon = <Sparkles size={14} />;
      break;
  }

  return (
    <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rule bg-paper-2 text-ink-3">
      {icon}
      {dotColor ? (
        <span
          className={cn(
            "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-paper",
            dotColor,
          )}
        />
      ) : null}
    </div>
  );
}

export function ArchiveView() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const sidePanelOpen = useAppStore((s) => s.sidePanelOpen);
  const { sentinelRef, collapsed } = useCollapsibleTitle();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const data = useQuery(api.archive.list);
  const setRetentionDays = useMutation(api.archive.setRetentionDays);
  const restoreItem = useMutation(api.archive.restore);
  const restoreMany = useMutation(api.archive.restoreMany);
  const deletePermanently = useMutation(api.archive.deletePermanently);
  const deletePermanentlyMany = useMutation(api.archive.deletePermanentlyMany);
  const emptyArchive = useMutation(api.archive.emptyArchive);

  const [category, setCategory] = useState<CategoryFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [pendingDeleteItem, setPendingDeleteItem] =
    useState<ArchivedListItem | null>(null);
  const [confirmBulkDeleteOpen, setConfirmBulkDeleteOpen] = useState(false);
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);

  const isLoading = data === undefined;
  const retentionDays: ArchiveRetentionDays = data?.retentionDays ?? 30;
  const items = useMemo(() => data?.items ?? [], [data]);
  const [now] = useState(() => Date.now());

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: items.length,
      notes: 0,
      highlights: 0,
      todos: 0,
      collections: 0,
      books: 0,
      flashcards: 0,
    };
    for (const item of items) {
      counts[categoryOf(item.entityType)] += 1;
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== "all" && categoryOf(item.entityType) !== category) {
        return false;
      }
      if (!needle) return true;
      return (
        item.title.toLowerCase().includes(needle) ||
        (item.preview?.toLowerCase().includes(needle) ?? false) ||
        (item.meta?.toLowerCase().includes(needle) ?? false) ||
        KIND_LABELS[item.kind].toLowerCase().includes(needle)
      );
    });
  }, [items, category, search]);

  const visibleSelectedItems = useMemo(
    () => filteredItems.filter((item) => selectedKeys.has(itemKey(item))),
    [filteredItems, selectedKeys],
  );

  const allVisibleSelected =
    filteredItems.length > 0 &&
    visibleSelectedItems.length === filteredItems.length;

  function toggleSelect(item: ArchivedListItem) {
    const key = itemKey(item);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    if (allVisibleSelected) {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const item of filteredItems) next.delete(itemKey(item));
        return next;
      });
    } else {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const item of filteredItems) next.add(itemKey(item));
        return next;
      });
    }
  }

  async function handleChangeRetention(days: ArchiveRetentionDays) {
    if (days === retentionDays) return;
    try {
      await setRetentionDays({ retentionDays: days });
      toast.success(`Archived items will auto-delete after ${days} days`);
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Couldn’t update auto-delete setting."),
      );
    }
  }

  async function handleRestore(item: ArchivedListItem) {
    const key = itemKey(item);
    setBusyKey(key);
    try {
      const res = await restoreItem({
        entityType: item.entityType,
        id: item.id,
      });
      setSelectedKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      if (res.restoredParent) {
        const parentLabel =
          item.entityType === "bookHighlights" ? "its book" : "its deck";
        toast.success(
          `Restored ${KIND_LABELS[item.kind].toLowerCase()} along with ${parentLabel}`,
        );
      } else {
        toast.success(`Restored “${item.title}”`);
      }
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Couldn’t restore this item. Please retry."),
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteForever(item: ArchivedListItem) {
    const key = itemKey(item);
    setBusyKey(key);
    try {
      await deletePermanently({ entityType: item.entityType, id: item.id });
      setSelectedKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      toast.success("Permanently deleted");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Couldn’t permanently delete this item."),
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBulkRestore() {
    if (visibleSelectedItems.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await restoreMany({
        items: visibleSelectedItems.map((i) => ({
          entityType: i.entityType,
          id: i.id,
        })),
      });
      setSelectedKeys(new Set());
      toast.success(
        `Restored ${res.restoredCount} item${res.restoredCount === 1 ? "" : "s"}`,
      );
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Couldn’t restore selected items."),
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkDelete() {
    if (visibleSelectedItems.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await deletePermanentlyMany({
        items: visibleSelectedItems.map((i) => ({
          entityType: i.entityType,
          id: i.id,
        })),
      });
      setSelectedKeys(new Set());
      setConfirmBulkDeleteOpen(false);
      toast.success(
        `Permanently deleted ${res.deletedCount} item${res.deletedCount === 1 ? "" : "s"}`,
      );
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "Couldn’t permanently delete selected items.",
        ),
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleEmptyArchive() {
    setBulkBusy(true);
    try {
      await emptyArchive({});
      setSelectedKeys(new Set());
      setConfirmEmptyOpen(false);
      toast.success("Archive emptied");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t empty the archive."));
    } finally {
      setBulkBusy(false);
    }
  }

  const visibleCategories: CategoryFilter[] = (
    [
      "all",
      "notes",
      "highlights",
      "todos",
      "collections",
      "books",
      "flashcards",
    ] as CategoryFilter[]
  ).filter(
    (cat) => cat === "all" || categoryCounts[cat] > 0 || category === cat,
  );

  if (isMobile) {
    return (
      <IosSwipeBack
        onBack={() => navigate("/library")}
        className="animate-ios-push min-h-0 flex-1 overflow-hidden bg-[var(--ios-grouped-canvas)]"
      >
        <div
          data-testid="archive-view"
          className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ios-grouped-canvas)]"
        >
          <IosNavBar
            title="Recently Deleted"
            collapsed={collapsed}
            transparentWhenExpanded
            left={
              <IosBackButton
                label="Library"
                onClick={() => navigate("/library")}
              />
            }
            right={
              <button
                type="button"
                aria-label="Archive options"
                onClick={() => setMobileMenuOpen(true)}
                className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full text-ink-2 active:bg-paper-2"
              >
                <MoreHorizontal size={20} />
              </button>
            }
          />

          <div
            data-ios-scroll-root
            className="ios-scroll pb-ios-tabbar min-h-0 flex-1 overflow-y-auto"
          >
            <IosLargeTitle
              title="Recently Deleted"
              subtitle={`Items auto-delete after ${retentionDays} days`}
              sentinelRef={sentinelRef}
            />

            {items.length > 0 && (
              <div className="space-y-3 px-4 pb-3">
                <div className="relative">
                  <Search
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-4"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter deleted items…"
                    data-testid="archive-search-input"
                    className="h-[38px] w-full rounded-[11px] bg-[var(--ios-fill-track)] pl-9 pr-9 text-[16px] text-ink placeholder:text-ink-4 focus:outline-none"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      aria-label="Clear filter"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-4"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>

                <div className="noscroll flex items-center gap-1.5 overflow-x-auto">
                  {visibleCategories.map((cat) => {
                    const active = category === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={cn(
                          "ios-chrome inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium active:scale-95",
                          active
                            ? "bg-ink text-paper"
                            : "border border-rule/70 bg-[var(--ios-grouped-card)] text-ink-3",
                        )}
                      >
                        <span>{CATEGORY_LABELS[cat]}</span>
                        <span className="font-mono text-[11px] opacity-75">
                          {categoryCounts[cat]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="px-4 pt-1">
              {isLoading ? (
                <div className="space-y-2.5">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-20 animate-pulse rounded-[14px] bg-[var(--ios-grouped-card)]"
                    />
                  ))}
                </div>
              ) : items.length === 0 ? (
                <div className="rounded-[16px] border border-dashed border-rule-2 bg-[var(--ios-grouped-card)] px-6 py-14 text-center">
                  <Archive size={26} className="mx-auto mb-3 text-ink-4" />
                  <h3 className="m-0 font-display text-[18px] font-medium text-ink">
                    Recently Deleted is empty
                  </h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-4">
                    Deleted notes, highlights, tasks, collections, books, and
                    decks stay here for {retentionDays} days before removal.
                  </p>
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="rounded-[16px] bg-[var(--ios-grouped-card)] px-6 py-12 text-center">
                  <p className="text-[14px] text-ink-3">No matching items</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setCategory("all");
                    }}
                    className="mt-2 text-[14px] font-medium text-accent-2"
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
                <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
                  {filteredItems.map((item, idx) => {
                    const key = itemKey(item);
                    const isBusy = busyKey === key || bulkBusy;
                    const expiry = formatDaysLeft(item.expiresAt, now);
                    return (
                      <div
                        key={key}
                        data-testid={`archive-item-${item.entityType}-${item.id}`}
                        className="relative"
                      >
                        <div className="flex items-start gap-3 px-4 py-3.5">
                          <KindIcon kind={item.kind} color={item.color} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[15px] font-medium text-ink">
                                {item.title}
                              </span>
                            </div>
                            {item.preview && (
                              <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-ink-3">
                                {item.preview}
                              </p>
                            )}
                            <div className="mt-1 flex flex-wrap items-center gap-x-1.5 font-mono text-[10.5px] text-ink-4">
                              <span>{KIND_LABELS[item.kind]}</span>
                              <span>·</span>
                              <span
                                className={
                                  expiry.urgent
                                    ? "font-medium text-hl-rose-ink"
                                    : undefined
                                }
                              >
                                {expiry.label}
                              </span>
                            </div>
                            <div className="mt-2.5 flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                data-testid={`archive-restore-${item.id}`}
                                onClick={() => void handleRestore(item)}
                                className="ios-chrome inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-rule bg-paper-2 px-3.5 text-[13px] font-medium text-ink active:bg-paper-3 disabled:opacity-45"
                              >
                                <RotateCcw size={13} />
                                Restore
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                data-testid={`archive-delete-forever-${item.id}`}
                                onClick={() => setPendingDeleteItem(item)}
                                className="ios-chrome inline-flex min-h-[34px] items-center gap-1 rounded-full px-3 text-[13px] font-medium text-red-600 active:bg-red-500/10 dark:text-red-400"
                              >
                                <Trash2 size={13} />
                                Delete
                              </button>
                            </div>
                          </div>
                        </div>
                        {idx < filteredItems.length - 1 && (
                          <div className="ml-[56px] h-[0.5px] bg-[var(--ios-hairline)]" />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <IosActionSheet
            open={mobileMenuOpen}
            onOpenChange={setMobileMenuOpen}
            title="Recently Deleted Options"
            actions={[
              {
                label: "Auto-delete after 30 days",
                active: retentionDays === 30,
                icon: <Clock size={17} />,
                testId: "archive-retention-30",
                onSelect: () => void handleChangeRetention(30),
              },
              {
                label: "Auto-delete after 60 days",
                active: retentionDays === 60,
                icon: <Clock size={17} />,
                testId: "archive-retention-60",
                onSelect: () => void handleChangeRetention(60),
              },
              ...(items.length > 0
                ? [
                    {
                      label: "Empty Recently Deleted",
                      icon: <Trash2 size={17} />,
                      destructive: true,
                      testId: "empty-archive-button",
                      onSelect: () => setConfirmEmptyOpen(true),
                    },
                  ]
                : []),
            ]}
          />

          <ConfirmDeleteDialog
            open={Boolean(pendingDeleteItem)}
            title="Delete permanently?"
            description={
              pendingDeleteItem
                ? `“${pendingDeleteItem.title}” will be permanently removed and cannot be recovered.`
                : "This item will be permanently removed and cannot be recovered."
            }
            confirmLabel="Delete forever"
            onOpenChange={(open) => !open && setPendingDeleteItem(null)}
            onConfirm={async () => {
              if (!pendingDeleteItem) return;
              const target = pendingDeleteItem;
              setPendingDeleteItem(null);
              await handleDeleteForever(target);
            }}
          />
          <ConfirmDeleteDialog
            open={confirmEmptyOpen}
            title="Empty archive?"
            description={`All ${items.length} item${items.length === 1 ? "" : "s"} in your archive will be permanently deleted. This cannot be undone.`}
            confirmLabel="Empty archive"
            onOpenChange={setConfirmEmptyOpen}
            onConfirm={handleEmptyArchive}
          />
        </div>
      </IosSwipeBack>
    );
  }

  return (
    <div
      data-testid="archive-view"
      className="flex flex-1 flex-col overflow-hidden bg-paper"
    >
      {/* Header */}
      <div
        className={cn(
          "flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-rule px-5 pb-4 pt-6 sm:px-8",
          !isMobile && !isDesktopApp() && !sidePanelOpen && "pr-14 sm:pr-16",
        )}
      >
        <div className="flex items-baseline gap-2.5">
          <h2 className="m-0 font-display text-[22px] font-medium tracking-tight text-ink">
            Archive
          </h2>
          <span className="rounded-full border border-rule bg-paper-2 px-2 py-px font-mono text-[10px] tabular-nums text-ink-4">
            {items.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Retention period switcher */}
          <div
            className="flex items-center gap-1 rounded-lg border border-rule bg-paper-2 p-0.5 text-[11px]"
            title="Automatically delete archived items after this period"
          >
            <span className="flex items-center gap-1 pl-2 pr-1 text-ink-4">
              <Clock size={11} />
              <span className="hidden sm:inline">Auto-delete:</span>
            </span>
            {([30, 60] as ArchiveRetentionDays[]).map((days) => (
              <button
                key={days}
                type="button"
                data-testid={`archive-retention-${days}`}
                onClick={() => void handleChangeRetention(days)}
                className={cn(
                  "rounded-md px-2 py-1 font-mono text-[11px] transition-all",
                  retentionDays === days
                    ? "bg-paper font-medium text-ink shadow-paper-1"
                    : "text-ink-4 hover:text-ink-2",
                )}
              >
                {days}d
              </button>
            ))}
          </div>

          {items.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={bulkBusy}
              data-testid="empty-archive-button"
              onClick={() => setConfirmEmptyOpen(true)}
              className="h-8 gap-1.5 rounded-lg border-rule text-xs text-red-600 hover:border-red-300 hover:bg-red-50/70 hover:text-red-700 dark:text-red-400 dark:hover:border-red-900/60 dark:hover:bg-red-950/30 dark:hover:text-red-300"
            >
              <Trash2 size={12} />
              Empty archive
            </Button>
          )}
        </div>
      </div>

      {/* Subtle policy & filter strip */}
      <div className="shrink-0 border-b border-rule bg-paper-2/50 px-5 py-2.5 sm:px-8">
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
            <span>
              Deleted items stay in Archive for{" "}
              <strong className="font-medium text-ink">
                {retentionDays} days
              </strong>{" "}
              before being permanently removed automatically.
            </span>
            {items.length > 0 && (
              <div className="relative w-full sm:w-60">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-4"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter archive…"
                  data-testid="archive-search-input"
                  className="h-7 w-full rounded-lg border border-rule bg-paper pl-7 pr-7 text-xs text-ink placeholder:text-ink-4 focus:border-rule-2 focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear filter"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            )}
          </div>

          {items.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {visibleCategories.map((cat) => {
                  const active = category === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={cn(
                        "flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] transition-all",
                        active
                          ? "border-accent bg-accent-tint font-medium text-ink"
                          : "border-rule bg-paper text-ink-3 hover:border-rule-2 hover:text-ink",
                      )}
                    >
                      <span>{CATEGORY_LABELS[cat]}</span>
                      <span className="font-mono text-[10px] tabular-nums text-ink-4">
                        {categoryCounts[cat]}
                      </span>
                    </button>
                  );
                })}
              </div>

              {filteredItems.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAllVisible}
                  className="font-mono text-[11px] text-ink-4 transition-colors hover:text-ink"
                >
                  {allVisibleSelected ? "Deselect all" : "Select all"}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bulk action bar */}
      {visibleSelectedItems.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-rule bg-accent-tint/60 px-5 py-2 sm:px-8">
          <span className="text-xs font-medium text-ink">
            {visibleSelectedItems.length} item
            {visibleSelectedItems.length === 1 ? "" : "s"} selected
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={bulkBusy}
              onClick={() => void handleBulkRestore()}
              className="h-7 gap-1.5 bg-paper text-xs"
            >
              <RotateCcw size={12} />
              Restore selected
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={bulkBusy}
              onClick={() => setConfirmBulkDeleteOpen(true)}
              className="h-7 gap-1.5 text-xs"
            >
              <Trash2 size={12} />
              Delete forever
            </Button>
            <button
              type="button"
              onClick={() => setSelectedKeys(new Set())}
              className="ml-1 text-xs text-ink-3 hover:text-ink"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Main list / empty state */}
      <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-8">
        {isLoading ? (
          <div className="mx-auto max-w-3xl space-y-2.5">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-20 animate-pulse rounded-xl border border-rule bg-paper-2/60"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center justify-center py-20 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-rule bg-paper-2 text-ink-4">
              <Archive size={20} />
            </div>
            <h3 className="font-display text-lg font-medium text-ink">
              Your archive is empty
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
              Anything you delete across Marginalia — notes, highlights, tasks,
              collections, books, or flashcards — moves here first so you can
              restore it anytime within {retentionDays} days.
            </p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center justify-center py-16 text-center">
            <p className="text-sm font-medium text-ink-2">
              No archived items match your filter
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setCategory("all");
              }}
              className="mt-2 text-xs text-accent-2 hover:underline"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-2">
            {filteredItems.map((item) => {
              const key = itemKey(item);
              const selected = selectedKeys.has(key);
              const isBusy = busyKey === key || bulkBusy;
              const expiry = formatDaysLeft(item.expiresAt, now);

              return (
                <div
                  key={key}
                  data-testid={`archive-item-${item.entityType}-${item.id}`}
                  className={cn(
                    "group flex items-start gap-3 rounded-xl border px-3.5 py-3 transition-all duration-150",
                    selected
                      ? "border-accent bg-accent-tint/40"
                      : "border-rule bg-paper hover:border-rule-2 hover:bg-paper-2/40",
                  )}
                >
                  {/* Selection checkbox */}
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    aria-label={`Select ${item.title}`}
                    onClick={() => toggleSelect(item)}
                    className={cn(
                      "mt-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-all",
                      selected
                        ? "border-ink bg-ink text-paper"
                        : "border-rule-2 bg-paper text-transparent opacity-60 group-hover:opacity-100",
                    )}
                  >
                    <Check size={11} strokeWidth={2.5} />
                  </button>

                  <KindIcon kind={item.kind} color={item.color} />

                  {/* Content */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-medium text-ink">
                        {item.title}
                      </span>
                      <span className="shrink-0 rounded-full border border-rule bg-paper-2 px-1.5 py-px font-mono text-[10px] text-ink-4">
                        {KIND_LABELS[item.kind]}
                      </span>
                    </div>

                    {item.preview ? (
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-3">
                        {item.preview}
                      </p>
                    ) : null}

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10.5px] text-ink-4">
                      {item.meta ? (
                        <>
                          <span className="max-w-[260px] truncate">
                            {item.meta}
                          </span>
                          <span>·</span>
                        </>
                      ) : null}
                      <span>
                        Archived {formatRelativeArchived(item.archivedAt, now)}
                      </span>
                      <span>·</span>
                      <span
                        className={cn(
                          expiry.urgent
                            ? "font-medium text-hl-rose-ink"
                            : "text-ink-4",
                        )}
                      >
                        {expiry.label}
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex shrink-0 items-center gap-1 pt-0.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleRestore(item)}
                      data-testid={`archive-restore-${item.id}`}
                      className="h-7 gap-1.5 rounded-lg border-rule bg-paper px-2.5 text-xs text-ink-2 hover:bg-paper-2 hover:text-ink"
                    >
                      <RotateCcw size={12} />
                      <span className="hidden sm:inline">Restore</span>
                    </Button>
                    <button
                      type="button"
                      disabled={isBusy}
                      title="Delete permanently"
                      aria-label={`Delete ${item.title} permanently`}
                      data-testid={`archive-delete-forever-${item.id}`}
                      onClick={() => setPendingDeleteItem(item)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-4 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Permanent single delete confirmation */}
      <ConfirmDeleteDialog
        open={Boolean(pendingDeleteItem)}
        title="Delete permanently?"
        description={
          pendingDeleteItem
            ? `“${pendingDeleteItem.title}” will be permanently removed and cannot be recovered.`
            : "This item will be permanently removed and cannot be recovered."
        }
        confirmLabel="Delete forever"
        onOpenChange={(open) => !open && setPendingDeleteItem(null)}
        onConfirm={async () => {
          if (!pendingDeleteItem) return;
          const target = pendingDeleteItem;
          setPendingDeleteItem(null);
          await handleDeleteForever(target);
        }}
      />

      {/* Permanent bulk delete confirmation */}
      <ConfirmDeleteDialog
        open={confirmBulkDeleteOpen}
        title={`Delete ${visibleSelectedItems.length} item${visibleSelectedItems.length === 1 ? "" : "s"} permanently?`}
        description="Selected items will be permanently removed and cannot be recovered."
        confirmLabel="Delete forever"
        onOpenChange={setConfirmBulkDeleteOpen}
        onConfirm={handleBulkDelete}
      />

      {/* Empty archive confirmation */}
      <ConfirmDeleteDialog
        open={confirmEmptyOpen}
        title="Empty archive?"
        description={`All ${items.length} item${items.length === 1 ? "" : "s"} in your archive will be permanently deleted. This cannot be undone.`}
        confirmLabel="Empty archive"
        onOpenChange={setConfirmEmptyOpen}
        onConfirm={handleEmptyArchive}
      />
    </div>
  );
}
