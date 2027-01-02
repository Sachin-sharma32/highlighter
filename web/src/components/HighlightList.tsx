import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation } from "convex/react";
import { highlightPath } from "@/lib/routes";
import { Check, ListChecks, Scissors, StickyNote, Trash2 } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { friendlyErrorMessage } from "@/lib/errors";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePaneLayout } from "@/contexts/PaneLayoutContext";
import {
  IosBackButton,
  IosLargeTitle,
  IosNavBar,
  useCollapsibleTitle,
} from "@/components/mobile/IosNavBar";
import { IosSwipeBack } from "@/components/mobile/IosSwipeBack";
import { IosSwipeRow } from "@/components/mobile/IosSwipeRow";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import type { Id } from "../../../convex/_generated/dataModel";
import { formatClipTime } from "@/lib/youtube";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";

type ListHighlight = {
  _id: Id<"highlights">;
  collectionId?: Id<"collections">;
  title: string;
  text: string;
  color: string;
  note?: string;
  tags: string[];
  url: string;
  createdAt: number;
  sourceType?: "web" | "youtube";
  youtubeVideoId?: string;
  clipStart?: number;
  clipEnd?: number;
};

const COLOR_BAR: Record<string, string> = {
  amber: "bg-hl-amber",
  rose: "bg-hl-rose",
  sage: "bg-hl-sage",
  sky: "bg-hl-sky",
  violet: "bg-hl-violet",
};

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function timeAgo(ts: number) {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return `${Math.floor(d / 7)}w`;
}

function collectionLabel(
  id: Id<"collections"> | "inbox" | "all" | "notes" | "custom-notes",
) {
  if (id === "inbox") return "Inbox";
  if (id === "all") return "All highlights";
  if (id === "notes") return "With notes";
  if (id === "custom-notes") return "Notes";
  return null;
}

function highlightDisplayText(highlight: ListHighlight) {
  if (highlight.sourceType === "youtube") {
    if (highlight.clipStart !== undefined && highlight.clipEnd !== undefined) {
      return `YouTube clip ${formatClipTime(highlight.clipStart)}-${formatClipTime(highlight.clipEnd)}`;
    }
    return "YouTube clip";
  }
  return highlight.text;
}

export function HighlightList({
  mobileHidden = false,
}: {
  mobileHidden?: boolean;
}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { collapseListColumn } = usePaneLayout();
  const { sentinelRef, collapsed } = useCollapsibleTitle();
  const {
    activeCollectionId,
    activeTag,
    activeDomain,
    selectedHighlightId,
    setSelectedHighlight,
    searchQuery,
  } = useAppStore();

  const isSpecial = ["inbox", "all", "notes"].includes(
    activeCollectionId as string,
  );

  const rawHighlights = useQuery(api.highlights.list, {
    collectionId: isSpecial
      ? undefined
      : (activeCollectionId as Id<"collections">),
    filter: activeCollectionId === "notes" ? "notes" : undefined,
    search: searchQuery || undefined,
  });
  const isLoading = rawHighlights === undefined;
  const highlights = (rawHighlights ?? []) as ListHighlight[];

  const remove = useMutation(api.highlights.remove);
  const removeMany = useMutation(api.highlights.removeMany);
  const [pendingDeleteId, setPendingDeleteId] =
    useState<Id<"highlights"> | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<Id<"highlights">>>(
    () => new Set(),
  );
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  let filtered = activeTag
    ? highlights.filter((h) => h.tags.includes(activeTag))
    : activeCollectionId === "inbox"
      ? highlights.filter((h) => !h.collectionId)
      : highlights;

  // Apply domain filter
  if (activeDomain) {
    filtered = filtered.filter((h) => hostnameOf(h.url) === activeDomain);
  }

  const visibleIdSet = useMemo(
    () => new Set(filtered.map((h) => h._id)),
    [filtered],
  );
  const selectedVisibleIds = useMemo(
    () => Array.from(selectedIds).filter((id) => visibleIdSet.has(id)),
    [selectedIds, visibleIdSet],
  );
  const allVisibleSelected =
    filtered.length > 0 && selectedVisibleIds.length === filtered.length;

  useEffect(() => {
    if (!selectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectMode(false);
        setSelectedIds(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectMode]);

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  function toggleRowSelection(id: Id<"highlights">) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((h) => h._id)));
    }
  }

  async function handleBulkDelete() {
    if (selectedVisibleIds.length === 0) return;
    setBulkDeleting(true);
    try {
      const result = await removeMany({ ids: selectedVisibleIds });
      if (
        selectedHighlightId &&
        selectedVisibleIds.includes(selectedHighlightId)
      ) {
        setSelectedHighlight(null);
      }
      toast.success(
        result.deletedCount === 1
          ? "1 highlight moved to Archive"
          : `${result.deletedCount} highlights moved to Archive`,
      );
      exitSelectMode();
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t delete the selected highlights. Please try again.",
        ),
      );
    } finally {
      setBulkDeleting(false);
    }
  }

  const title = activeDomain
    ? activeDomain
    : activeTag
      ? `#${activeTag}`
      : (collectionLabel(activeCollectionId) ?? "Collection");

  async function handleDelete(id: Id<"highlights">) {
    try {
      await remove({ id });
      if (selectedHighlightId === id) {
        setSelectedHighlight(null);
      }
      toast.success("Highlight moved to Archive");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t delete that highlight. Please try again.",
        ),
      );
    }
  }

  if (isMobile) {
    if (mobileHidden) return null;
    return (
      <IosSwipeBack
        onBack={() => navigate("/library")}
        className="animate-ios-push min-h-0 flex-1 overflow-hidden bg-[var(--ios-grouped-canvas)]"
      >
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ios-grouped-canvas)]"
          data-testid="highlight-list"
        >
          <IosNavBar
            title={selectMode ? `${selectedVisibleIds.length} Selected` : title}
            collapsed={selectMode ? true : collapsed}
            transparentWhenExpanded={!selectMode}
            left={
              selectMode ? (
                <button
                  type="button"
                  data-testid="highlights-select-all"
                  onClick={toggleSelectAll}
                  className="min-h-[44px] text-[15px] font-medium text-accent-2"
                >
                  {allVisibleSelected ? "None" : "All"}
                </button>
              ) : (
                <IosBackButton
                  label="Library"
                  onClick={() => navigate("/library")}
                />
              )
            }
            right={
              selectMode ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="highlights-bulk-delete"
                    disabled={selectedVisibleIds.length === 0 || bulkDeleting}
                    onClick={() => setBulkDeleteOpen(true)}
                    className="min-h-[44px] text-[15px] font-medium text-red-600 disabled:opacity-35 dark:text-red-400"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    data-testid="highlights-select-cancel"
                    onClick={exitSelectMode}
                    className="min-h-[44px] text-[15px] font-semibold text-accent-2"
                  >
                    Done
                  </button>
                </div>
              ) : filtered.length > 0 ? (
                <button
                  type="button"
                  data-testid="highlights-select-mode"
                  onClick={() => setSelectMode(true)}
                  className="min-h-[44px] text-[15px] font-medium text-accent-2 active:opacity-60"
                >
                  Select
                </button>
              ) : null
            }
          />

          <div
            data-ios-scroll-root
            className="ios-scroll pb-ios-tabbar min-h-0 flex-1 overflow-y-auto"
          >
            {!selectMode && (
              <IosLargeTitle
                title={title}
                subtitle={`${filtered.length} highlight${filtered.length === 1 ? "" : "s"}`}
                sentinelRef={sentinelRef}
              />
            )}

            <div className="px-4 pt-1">
              {isLoading ? (
                <div className="space-y-3">
                  {[0, 1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-24 animate-pulse rounded-[14px] bg-[var(--ios-grouped-card)]"
                    />
                  ))}
                </div>
              ) : filtered.length === 0 ? (
                <div className="rounded-[16px] border border-dashed border-rule-2 bg-[var(--ios-grouped-card)] px-6 py-12 text-center">
                  <p className="m-0 font-display text-[17px] font-medium text-ink">
                    Nothing marked yet
                  </p>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-4">
                    {activeCollectionId === "inbox"
                      ? "Highlights you save with the browser extension will land here."
                      : "Select text on any page with Marginalia to save highlights."}
                  </p>
                </div>
              ) : (
                <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)] shadow-[0_1px_2px_rgba(30,18,8,0.03)]">
                  {filtered.map((h, idx) => {
                    const isChecked = selectedIds.has(h._id);
                    return (
                      <IosSwipeRow
                        key={h._id}
                        disabled={selectMode}
                        rightAction={{
                          label: "Archive",
                          icon: <Trash2 size={16} />,
                          bgClassName: "bg-red-500",
                          onTrigger: () => setPendingDeleteId(h._id),
                        }}
                      >
                        <div
                          data-testid="highlight-row"
                          data-highlight-id={h._id}
                          className={cn(
                            "relative",
                            selectMode && isChecked && "bg-accent-tint/55",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (selectMode) {
                                toggleRowSelection(h._id);
                                return;
                              }
                              setSelectedHighlight(h._id);
                              navigate(
                                highlightPath(h._id, {
                                  collectionId: activeCollectionId,
                                  tag: activeTag,
                                  domain: activeDomain,
                                }),
                              );
                            }}
                            className="ios-chrome flex w-full items-stretch gap-3 px-4 py-3.5 text-left active:bg-paper-2/90"
                          >
                            {selectMode && (
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                                  isChecked
                                    ? "border-accent bg-accent text-paper"
                                    : "border-ink-4/70 bg-paper",
                                )}
                              >
                                {isChecked && (
                                  <Check size={12} strokeWidth={3} />
                                )}
                              </span>
                            )}
                            <div
                              className={`w-[3.5px] shrink-0 rounded-full ${COLOR_BAR[h.color] ?? COLOR_BAR.amber}`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="mb-1 flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-3">
                                  {h.sourceType === "youtube" && (
                                    <Scissors
                                      size={12}
                                      className="shrink-0 text-accent"
                                    />
                                  )}
                                  <span className="truncate">{h.title}</span>
                                </div>
                                <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-4">
                                  {timeAgo(h.createdAt)}
                                </span>
                              </div>
                              <p
                                data-testid="highlight-row-text"
                                className="m-0 overflow-hidden font-display text-[15.5px] leading-[1.45] text-ink [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:3]"
                              >
                                {highlightDisplayText(h)}
                              </p>
                              {h.note && (
                                <div className="mt-1.5 flex items-center gap-1 text-[11.5px] text-ink-4">
                                  <StickyNote size={11} />
                                  <span className="truncate">{h.note}</span>
                                </div>
                              )}
                            </div>
                          </button>
                          {idx < filtered.length - 1 && (
                            <div
                              aria-hidden="true"
                              className="ml-4 h-[0.5px] bg-[var(--ios-hairline)]"
                            />
                          )}
                        </div>
                      </IosSwipeRow>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <ConfirmDeleteDialog
            open={Boolean(pendingDeleteId)}
            title="Move highlight to Archive?"
            description="This highlight and its note will move to Archive and can be restored before being automatically deleted."
            confirmLabel="Move to Archive"
            onOpenChange={(open) => !open && setPendingDeleteId(null)}
            onConfirm={async () => {
              if (!pendingDeleteId) return;
              await handleDelete(pendingDeleteId);
              setPendingDeleteId(null);
            }}
          />
          <ConfirmDeleteDialog
            open={bulkDeleteOpen}
            title={
              selectedVisibleIds.length === 1
                ? "Move 1 highlight to Archive?"
                : `Move ${selectedVisibleIds.length} highlights to Archive?`
            }
            description={
              selectedVisibleIds.length === 1
                ? "This highlight and its note will move to Archive and can be restored before being automatically deleted."
                : `These ${selectedVisibleIds.length} highlights and their notes will move to Archive and can be restored before being automatically deleted.`
            }
            confirmLabel="Move to Archive"
            onOpenChange={setBulkDeleteOpen}
            onConfirm={async () => {
              await handleBulkDelete();
              setBulkDeleteOpen(false);
            }}
          />
        </div>
      </IosSwipeBack>
    );
  }

  return (
    <div
      className={`${
        mobileHidden
          ? collapseListColumn
            ? "hidden"
            : "hidden md:flex"
          : "flex"
      } ${
        collapseListColumn
          ? "w-full border-r-0"
          : "w-full border-r border-rule md:w-[300px] lg:w-[340px] xl:w-[380px]"
      } shrink-0 flex-col overflow-hidden bg-paper`}
      data-testid="highlight-list"
    >
      {/* Header */}
      <div className="border-b border-rule px-4 pb-3 pt-4">
        {selectMode ? (
          <div className="flex min-h-[33px] items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="highlights-select-all"
                onClick={toggleSelectAll}
                className="flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-2 py-1 font-mono text-[10px] text-ink-2 transition-colors hover:border-ink-4 hover:text-ink"
              >
                <span
                  className={cn(
                    "flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border transition-colors",
                    allVisibleSelected
                      ? "border-accent bg-accent text-paper"
                      : "border-ink-4/70 bg-paper",
                  )}
                >
                  {allVisibleSelected && <Check size={9} strokeWidth={3} />}
                </span>
                All
              </button>
              <span className="font-mono text-[10px] tabular-nums text-ink-3">
                {selectedVisibleIds.length} selected
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="highlights-bulk-delete"
                disabled={selectedVisibleIds.length === 0 || bulkDeleting}
                onClick={() => setBulkDeleteOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 font-mono text-[10px] font-medium text-red-600 transition-colors hover:border-red-300 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 size={10} />
                Delete
              </button>
              <button
                type="button"
                data-testid="highlights-select-cancel"
                onClick={exitSelectMode}
                className="rounded-md px-1.5 py-1 font-mono text-[10px] text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="m-0 truncate font-display text-[22px] font-medium tracking-tight text-ink">
              {title}
            </h2>
            <div className="flex shrink-0 items-center gap-1.5">
              {filtered.length > 0 && (
                <button
                  type="button"
                  data-testid="highlights-select-mode"
                  title="Select multiple highlights"
                  aria-label="Select multiple highlights"
                  onClick={() => setSelectMode(true)}
                  className="flex items-center justify-center rounded-md border border-rule bg-paper-2 px-1.5 py-1 text-ink-3 outline-none transition-colors hover:bg-paper-3/60 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink-4"
                >
                  <ListChecks size={12} />
                </button>
              )}
              <span className="rounded-full border border-rule bg-paper-2 px-2 py-px font-mono text-[10px] tabular-nums text-ink-4">
                {filtered.length}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="space-y-px p-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="space-y-2 py-3">
                <div className="flex justify-between gap-2">
                  <div className="skeleton h-2.5 w-2/5" />
                  <div className="skeleton h-2.5 w-8" />
                </div>
                <div className="skeleton h-3.5 w-full" />
                <div className="skeleton h-3.5 w-3/4" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full animate-fade-up flex-col items-center justify-center gap-5 px-8 text-center">
            {/* A page in miniature, with one marked line */}
            <div
              aria-hidden
              className="w-36 space-y-2.5 rounded-lg border border-rule bg-paper-2 p-4 shadow-paper-1"
            >
              <div className="h-1.5 w-full rounded-full bg-paper-3" />
              <div className="h-1.5 w-4/5 rounded-full bg-paper-3" />
              <div className="h-1.5 w-11/12 rounded-full bg-hl-amber" />
              <div className="h-1.5 w-3/5 rounded-full bg-paper-3" />
            </div>
            <div>
              <p className="m-0 mb-1 font-display text-[15px] text-ink-2">
                Nothing marked yet
              </p>
              <p className="m-0 text-xs leading-relaxed text-ink-4">
                {activeCollectionId === "inbox"
                  ? "Highlights you save with the extension will land here."
                  : "Select text on any page with the extension to add highlights."}
              </p>
            </div>
          </div>
        ) : (
          <div className="stagger-children">
            {filtered.map((h) => {
              const isChecked = selectedIds.has(h._id);
              return (
                <div
                  key={h._id}
                  data-testid="highlight-row"
                  data-highlight-id={h._id}
                  className={cn(
                    "group relative flex w-full gap-2.5 border-b border-rule text-left transition-colors duration-150",
                    selectMode && isChecked
                      ? "bg-accent-tint/60"
                      : h._id === selectedHighlightId && !selectMode
                        ? "bg-paper-2"
                        : "hover:bg-[color-mix(in_oklab,var(--paper),var(--paper-2)_60%)]",
                  )}
                >
                  {/* Accent rail for the selected/checked row */}
                  <span
                    className={`absolute inset-y-0 left-0 w-[2px] bg-accent transition-opacity duration-150 ${
                      (selectMode && isChecked) ||
                      (!selectMode && h._id === selectedHighlightId)
                        ? "opacity-100"
                        : "opacity-0"
                    }`}
                  />
                  <button
                    onClick={() => {
                      if (selectMode) {
                        toggleRowSelection(h._id);
                        return;
                      }
                      setSelectedHighlight(h._id);
                      navigate(
                        highlightPath(h._id, {
                          collectionId: activeCollectionId,
                          tag: activeTag,
                          domain: activeDomain,
                        }),
                      );
                    }}
                    className="flex min-w-0 flex-1 items-stretch gap-2.5 px-4 py-3 text-left"
                  >
                    {selectMode && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                          isChecked
                            ? "border-accent bg-accent text-paper"
                            : "border-ink-4/70 bg-paper",
                        )}
                      >
                        {isChecked && <Check size={10} strokeWidth={3} />}
                      </span>
                    )}
                    <div
                      className={`w-[3px] shrink-0 rounded-full ${COLOR_BAR[h.color] ?? COLOR_BAR.amber}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 truncate text-xs text-ink-3">
                          {h.sourceType === "youtube" && (
                            <Scissors
                              size={11}
                              className="shrink-0 text-accent"
                            />
                          )}
                          <span className="truncate">{h.title}</span>
                        </div>
                        <div className="shrink-0 font-mono text-[10px] tabular-nums text-ink-4">
                          {timeAgo(h.createdAt)}
                        </div>
                      </div>
                      <p
                        data-testid="highlight-row-text"
                        className="overflow-hidden font-display text-sm leading-snug text-ink [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:3]"
                      >
                        {highlightDisplayText(h)}
                      </p>
                      {h.note && (
                        <div className="mt-1.5 flex items-center gap-1 text-[10px] text-ink-4">
                          <StickyNote size={10} />
                          <span>note</span>
                        </div>
                      )}
                    </div>
                  </button>
                  {/* Quick delete button */}
                  {!selectMode && (
                    <button
                      onClick={() => setPendingDeleteId(h._id)}
                      title="Delete highlight"
                      className="flex shrink-0 items-center justify-center rounded p-1 pr-3 text-ink-4 opacity-0 transition-all duration-150 hover:text-red-500 group-hover:opacity-100"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <ConfirmDeleteDialog
        open={Boolean(pendingDeleteId)}
        title="Move highlight to Archive?"
        description="This highlight and its note will move to Archive and can be restored before being automatically deleted."
        confirmLabel="Move to Archive"
        onOpenChange={(open) => !open && setPendingDeleteId(null)}
        onConfirm={async () => {
          if (!pendingDeleteId) return;
          await handleDelete(pendingDeleteId);
          setPendingDeleteId(null);
        }}
      />
      <ConfirmDeleteDialog
        open={bulkDeleteOpen}
        title={
          selectedVisibleIds.length === 1
            ? "Move 1 highlight to Archive?"
            : `Move ${selectedVisibleIds.length} highlights to Archive?`
        }
        description={
          selectedVisibleIds.length === 1
            ? "This highlight and its note will move to Archive and can be restored before being automatically deleted."
            : `These ${selectedVisibleIds.length} highlights and their notes will move to Archive and can be restored before being automatically deleted.`
        }
        confirmLabel="Move to Archive"
        onOpenChange={setBulkDeleteOpen}
        onConfirm={async () => {
          await handleBulkDelete();
          setBulkDeleteOpen(false);
        }}
      />
    </div>
  );
}
