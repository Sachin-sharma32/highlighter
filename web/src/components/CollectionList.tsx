import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation } from "convex/react";
import { highlightPath, notePath } from "@/lib/routes";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  FileText,
  ListChecks,
  MoreHorizontal,
  PenLine,
  Plus,
  Scissors,
  StickyNote,
  Trash2,
} from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { friendlyErrorMessage } from "@/lib/errors";
import { previewFromContent } from "@/lib/noteContent";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePaneLayout } from "@/contexts/PaneLayoutContext";
import {
  IosBackButton,
  IosLargeTitle,
  IosNavBar,
  useCollapsibleTitle,
} from "@/components/mobile/IosNavBar";
import { IosActionSheet } from "@/components/mobile/IosSheet";
import { IosSegmentedControl } from "@/components/mobile/IosSegmentedControl";
import { IosSwipeBack } from "@/components/mobile/IosSwipeBack";
import { IosSwipeRow } from "@/components/mobile/IosSwipeRow";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import type { Id } from "../../../convex/_generated/dataModel";
import { formatClipTime } from "@/lib/youtube";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";

type NoteType = "note" | "whiteboard";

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

type ListNote = {
  _id: Id<"notes">;
  title: string;
  content: string;
  type?: NoteType;
  createdAt: number;
  updatedAt: number;
};

type Collection = {
  _id: Id<"collections">;
  name: string;
};

const COLOR_BAR: Record<string, string> = {
  amber: "bg-hl-amber",
  rose: "bg-hl-rose",
  sage: "bg-hl-sage",
  sky: "bg-hl-sky",
  violet: "bg-hl-violet",
};

const TOKEN_RE = /(\d+(?:\.\d+)+|\d+|\s+|[^\d\s]+)/g;
const NUMERIC_TOKEN_RE = /^\d+(?:\.\d+)*$/;
const STARTS_WITH_LETTER_RE = /^\p{L}/u;
const STARTS_WITH_DIGIT_RE = /^\d/;

function leadBucket(text: string): number {
  if (STARTS_WITH_LETTER_RE.test(text)) return 0;
  if (STARTS_WITH_DIGIT_RE.test(text)) return 1;
  return 2;
}

function compareNumericTokens(a: string, b: string): number {
  const aDots = (a.match(/\./g) ?? []).length;
  const bDots = (b.match(/\./g) ?? []).length;
  if (aDots > 1 || bDots > 1) {
    const aParts = a.split(".").map(Number);
    const bParts = b.split(".").map(Number);
    const len = Math.max(aParts.length, bParts.length);
    for (let i = 0; i < len; i++) {
      const av = aParts[i] ?? 0;
      const bv = bParts[i] ?? 0;
      if (av !== bv) return av - bv;
    }
    return a.length - b.length;
  }
  const aNum = parseFloat(a);
  const bNum = parseFloat(b);
  if (aNum !== bNum) return aNum - bNum;
  return a.length - b.length;
}

function compareTitles(rawA: string, rawB: string): number {
  const a = rawA.trim();
  const b = rawB.trim();
  const bucketDiff = leadBucket(a) - leadBucket(b);
  if (bucketDiff !== 0) return bucketDiff;

  const aTokens = a.match(TOKEN_RE) ?? [];
  const bTokens = b.match(TOKEN_RE) ?? [];
  const len = Math.min(aTokens.length, bTokens.length);
  for (let i = 0; i < len; i++) {
    const at = aTokens[i];
    const bt = bTokens[i];
    const aIsNum = NUMERIC_TOKEN_RE.test(at);
    const bIsNum = NUMERIC_TOKEN_RE.test(bt);
    if (aIsNum && bIsNum) {
      const diff = compareNumericTokens(at, bt);
      if (diff !== 0) return diff;
      continue;
    }
    if (aIsNum !== bIsNum) {
      const subDiff = leadBucket(at) - leadBucket(bt);
      if (subDiff !== 0) return subDiff;
    }
    const strDiff = at.localeCompare(bt, undefined, { sensitivity: "base" });
    if (strDiff !== 0) return strDiff;
  }
  if (aTokens.length !== bTokens.length) return aTokens.length - bTokens.length;
  return a.localeCompare(b);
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

function highlightDisplayText(h: ListHighlight) {
  if (h.sourceType === "youtube") {
    if (h.clipStart !== undefined && h.clipEnd !== undefined) {
      return `YouTube clip ${formatClipTime(h.clipStart)}-${formatClipTime(h.clipEnd)}`;
    }
    return "YouTube clip";
  }
  return h.text;
}

function SectionLabel({ label }: { label: string }) {
  return (
    <div className="border-b border-rule bg-paper-2 px-4 py-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
      {label}
    </div>
  );
}

function describeSelection(hCount: number, nCount: number): string {
  const parts: string[] = [];
  if (hCount > 0) {
    parts.push(`${hCount} ${hCount === 1 ? "highlight" : "highlights"}`);
  }
  if (nCount > 0) {
    parts.push(`${nCount} ${nCount === 1 ? "note" : "notes"}`);
  }
  return parts.join(" and ");
}

export function CollectionList({
  mobileHidden = false,
}: {
  mobileHidden?: boolean;
}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { collapseListColumn } = usePaneLayout();
  const { sentinelRef, collapsed } = useCollapsibleTitle();
  const [mobileSegment, setMobileSegment] = useState<
    "all" | "highlights" | "notes"
  >("all");
  const [mobileCreateOpen, setMobileCreateOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const {
    activeCollectionId,
    selectedHighlightId,
    selectedNoteId,
    lastSelectedKind,
    setSelectedHighlight,
    setSelectedNote,
    searchQuery,
    notesSort,
    notesSortDir,
    setNotesSort,
    setNotesSortDir,
    toggleNotesSortDir,
  } = useAppStore();

  const collectionId = activeCollectionId as Id<"collections">;
  const collections = (useQuery(api.collections.list) ?? []) as Collection[];
  const collectionName =
    collections.find((c) => c._id === collectionId)?.name ?? "Collection";

  const rawHighlights = useQuery(api.highlights.list, {
    collectionId,
    search: searchQuery || undefined,
  });
  const rawNotes = useQuery(api.notes.list, {
    collectionId,
    search: searchQuery || undefined,
    sort: notesSort,
    sortDir: notesSortDir,
  });

  const highlights = useMemo(() => {
    const list = [...((rawHighlights ?? []) as ListHighlight[])];
    if (notesSort === "alpha") {
      const factor = notesSortDir === "desc" ? -1 : 1;
      list.sort((a, b) => compareTitles(a.title, b.title) * factor);
    } else {
      const factor = notesSortDir === "asc" ? 1 : -1;
      list.sort((a, b) => (a.createdAt - b.createdAt) * factor);
    }
    return list;
  }, [rawHighlights, notesSort, notesSortDir]);

  const notes = useMemo(() => (rawNotes ?? []) as ListNote[], [rawNotes]);

  const removeHighlight = useMutation(api.highlights.remove);
  const removeManyHighlights = useMutation(api.highlights.removeMany);
  const removeNote = useMutation(api.notes.remove);
  const removeManyNotes = useMutation(api.notes.removeMany);
  const createNote = useMutation(api.notes.create);

  const [pendingDeleteHighlight, setPendingDeleteHighlight] =
    useState<Id<"highlights"> | null>(null);
  const [pendingDeleteNote, setPendingDeleteNote] = useState<ListNote | null>(
    null,
  );
  const [selectMode, setSelectMode] = useState(false);
  const [selectedHighlightIds, setSelectedHighlightIds] = useState<
    Set<Id<"highlights">>
  >(() => new Set());
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<Id<"notes">>>(
    () => new Set(),
  );
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const visibleHighlightIds = useMemo(
    () => new Set(highlights.map((h) => h._id)),
    [highlights],
  );
  const visibleNoteIds = useMemo(
    () => new Set(notes.map((n) => n._id)),
    [notes],
  );
  const selectedVisibleHighlights = useMemo(
    () =>
      Array.from(selectedHighlightIds).filter((id) =>
        visibleHighlightIds.has(id),
      ),
    [selectedHighlightIds, visibleHighlightIds],
  );
  const selectedVisibleNotes = useMemo(
    () => Array.from(selectedNoteIds).filter((id) => visibleNoteIds.has(id)),
    [selectedNoteIds, visibleNoteIds],
  );

  const total = highlights.length + notes.length;
  const selectedTotal =
    selectedVisibleHighlights.length + selectedVisibleNotes.length;
  const allVisibleSelected = total > 0 && selectedTotal === total;

  useEffect(() => {
    setSelectMode(false);
    setSelectedHighlightIds(new Set());
    setSelectedNoteIds(new Set());
  }, [collectionId]);

  useEffect(() => {
    if (!selectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectMode(false);
        setSelectedHighlightIds(new Set());
        setSelectedNoteIds(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectMode]);

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedHighlightIds(new Set());
    setSelectedNoteIds(new Set());
  }

  function toggleHighlightSelection(id: Id<"highlights">) {
    setSelectedHighlightIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleNoteSelection(id: Id<"notes">) {
    setSelectedNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (allVisibleSelected) {
      setSelectedHighlightIds(new Set());
      setSelectedNoteIds(new Set());
    } else {
      setSelectedHighlightIds(new Set(highlights.map((h) => h._id)));
      setSelectedNoteIds(new Set(notes.map((n) => n._id)));
    }
  }

  async function handleBulkDelete() {
    if (selectedTotal === 0) return;
    setBulkDeleting(true);
    try {
      const [hRes, nRes] = await Promise.all([
        selectedVisibleHighlights.length > 0
          ? removeManyHighlights({ ids: selectedVisibleHighlights })
          : Promise.resolve({ deletedCount: 0 }),
        selectedVisibleNotes.length > 0
          ? removeManyNotes({ ids: selectedVisibleNotes })
          : Promise.resolve({ deletedCount: 0 }),
      ]);
      if (
        selectedHighlightId &&
        selectedVisibleHighlights.includes(selectedHighlightId)
      ) {
        setSelectedHighlight(null);
      }
      if (selectedNoteId && selectedVisibleNotes.includes(selectedNoteId)) {
        setSelectedNote(null);
      }
      toast.success(
        `Moved ${describeSelection(hRes.deletedCount, nRes.deletedCount)} to Archive`,
      );
      exitSelectMode();
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t delete the selected items. Please try again.",
        ),
      );
    } finally {
      setBulkDeleting(false);
    }
  }

  async function handleDeleteHighlight(id: Id<"highlights">) {
    try {
      await removeHighlight({ id });
      if (selectedHighlightId === id) setSelectedHighlight(null);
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

  async function handleCreate(type: NoteType) {
    try {
      const id = await createNote({ type, collectionId });
      setSelectedNote(id);
      navigate(notePath(id, collectionId));
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          type === "whiteboard"
            ? "We couldn’t create that whiteboard. Please try again."
            : "We couldn’t create that note. Please try again.",
        ),
      );
    }
  }

  async function handleDeleteNote(id: Id<"notes">) {
    try {
      await removeNote({ id });
      if (selectedNoteId === id) setSelectedNote(null);
      toast.success("Note moved to Archive");
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t delete that note. Please try again.",
        ),
      );
    }
  }

  if (isMobile) {
    if (mobileHidden) return null;
    const showHighlights =
      mobileSegment === "all" || mobileSegment === "highlights";
    const showNotes = mobileSegment === "all" || mobileSegment === "notes";

    return (
      <IosSwipeBack
        onBack={() => navigate("/library")}
        className="animate-ios-push min-h-0 flex-1 overflow-hidden bg-[var(--ios-grouped-canvas)]"
      >
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ios-grouped-canvas)]"
          data-testid="collection-list"
        >
          <IosNavBar
            title={selectMode ? `${selectedTotal} Selected` : collectionName}
            collapsed={selectMode ? true : collapsed}
            transparentWhenExpanded={!selectMode}
            left={
              selectMode ? (
                <button
                  type="button"
                  data-testid="collection-select-all"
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
                    data-testid="collection-bulk-delete"
                    disabled={selectedTotal === 0 || bulkDeleting}
                    onClick={() => setBulkDeleteOpen(true)}
                    className="min-h-[44px] text-[15px] font-medium text-red-600 disabled:opacity-35 dark:text-red-400"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    data-testid="collection-select-cancel"
                    onClick={exitSelectMode}
                    className="min-h-[44px] text-[15px] font-semibold text-accent-2"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    data-testid="new-note-button"
                    aria-label="New note or whiteboard"
                    onClick={() => setMobileCreateOpen(true)}
                    className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full text-accent-2 active:bg-paper-2"
                  >
                    <Plus size={20} strokeWidth={2.2} />
                  </button>
                  <button
                    type="button"
                    aria-label="Collection options"
                    onClick={() => setMobileMoreOpen(true)}
                    className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full text-ink-2 active:bg-paper-2"
                  >
                    <MoreHorizontal size={20} />
                  </button>
                </div>
              )
            }
          />

          <div
            data-ios-scroll-root
            className="ios-scroll pb-ios-tabbar min-h-0 flex-1 overflow-y-auto"
          >
            {!selectMode && (
              <IosLargeTitle
                title={collectionName}
                subtitle={`${total} item${total === 1 ? "" : "s"}`}
                sentinelRef={sentinelRef}
              />
            )}

            {!selectMode && highlights.length > 0 && notes.length > 0 && (
              <div className="px-4 pb-3">
                <IosSegmentedControl
                  ariaLabel="Filter collection items"
                  value={mobileSegment}
                  onChange={setMobileSegment}
                  options={[
                    { value: "all", label: "All", badge: total },
                    {
                      value: "highlights",
                      label: "Highlights",
                      badge: highlights.length,
                    },
                    { value: "notes", label: "Notes", badge: notes.length },
                  ]}
                />
              </div>
            )}

            <div className="space-y-5 px-4 pt-1">
              {total === 0 ? (
                <div className="rounded-[16px] border border-dashed border-rule-2 bg-[var(--ios-grouped-card)] px-6 py-12 text-center">
                  <p className="m-0 font-display text-[17px] font-medium text-ink">
                    Nothing in this collection yet
                  </p>
                  <p className="mt-1.5 text-[13.5px] text-ink-4">
                    Assign highlights or create a note inside {collectionName}.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCreate("note")}
                    className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-ink px-5 text-[14px] font-semibold text-paper active:scale-95"
                  >
                    <Plus size={15} /> New Note
                  </button>
                </div>
              ) : (
                <>
                  {showHighlights && highlights.length > 0 && (
                    <section className="space-y-1.5">
                      <h3 className="m-0 px-1 font-ui text-[12px] font-medium uppercase tracking-[0.06em] text-ink-4">
                        Highlights ({highlights.length})
                      </h3>
                      <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
                        {highlights.map((h, idx) => {
                          const isChecked = selectedHighlightIds.has(h._id);
                          return (
                            <IosSwipeRow
                              key={h._id}
                              disabled={selectMode}
                              rightAction={{
                                label: "Archive",
                                icon: <Trash2 size={16} />,
                                bgClassName: "bg-red-500",
                                onTrigger: () =>
                                  setPendingDeleteHighlight(h._id),
                              }}
                            >
                              <div
                                data-testid="highlight-row"
                                data-highlight-id={h._id}
                                className={cn(
                                  selectMode &&
                                    isChecked &&
                                    "bg-accent-tint/55",
                                )}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (selectMode) {
                                      toggleHighlightSelection(h._id);
                                      return;
                                    }
                                    setSelectedHighlight(h._id);
                                    navigate(
                                      highlightPath(h._id, { collectionId }),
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
                                      <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-3">
                                        {h.sourceType === "youtube" && (
                                          <Scissors
                                            size={12}
                                            className="shrink-0 text-accent"
                                          />
                                        )}
                                        <span className="truncate">
                                          {h.title}
                                        </span>
                                      </span>
                                      <span className="shrink-0 font-mono text-[11px] text-ink-4">
                                        {timeAgo(h.createdAt)}
                                      </span>
                                    </div>
                                    <p className="m-0 overflow-hidden font-display text-[15.5px] leading-[1.45] text-ink [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:3]">
                                      {highlightDisplayText(h)}
                                    </p>
                                  </div>
                                </button>
                                {idx < highlights.length - 1 && (
                                  <div className="ml-4 h-[0.5px] bg-[var(--ios-hairline)]" />
                                )}
                              </div>
                            </IosSwipeRow>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {showNotes && notes.length > 0 && (
                    <section className="space-y-1.5">
                      <h3 className="m-0 px-1 font-ui text-[12px] font-medium uppercase tracking-[0.06em] text-ink-4">
                        Notes ({notes.length})
                      </h3>
                      <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
                        {notes.map((n, idx) => {
                          const isChecked = selectedNoteIds.has(n._id);
                          const title =
                            n.title ||
                            (n.type === "whiteboard"
                              ? "Untitled whiteboard"
                              : "Untitled note");
                          const preview =
                            n.type === "whiteboard"
                              ? "Whiteboard"
                              : previewFromContent(n.content) || "Empty note";
                          return (
                            <IosSwipeRow
                              key={n._id}
                              disabled={selectMode}
                              rightAction={{
                                label: "Archive",
                                icon: <Trash2 size={16} />,
                                bgClassName: "bg-red-500",
                                onTrigger: () => setPendingDeleteNote(n),
                              }}
                            >
                              <div
                                data-testid="note-row"
                                data-note-id={n._id}
                                data-note-type={n.type ?? "note"}
                                className={cn(
                                  selectMode &&
                                    isChecked &&
                                    "bg-accent-tint/55",
                                )}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (selectMode) {
                                      toggleNoteSelection(n._id);
                                      return;
                                    }
                                    setSelectedNote(n._id);
                                    navigate(notePath(n._id, collectionId));
                                  }}
                                  className="ios-chrome flex w-full items-start gap-3 px-4 py-3.5 text-left active:bg-paper-2/90"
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
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-baseline justify-between gap-2">
                                      <span className="flex min-w-0 items-center gap-1.5">
                                        {n.type === "whiteboard" ? (
                                          <PenLine
                                            size={13}
                                            className="shrink-0 text-accent-2"
                                          />
                                        ) : (
                                          <FileText
                                            size={13}
                                            className="shrink-0 text-ink-4"
                                          />
                                        )}
                                        <span className="truncate font-display text-[16px] font-semibold text-ink">
                                          {title}
                                        </span>
                                      </span>
                                      <span className="shrink-0 font-mono text-[11px] text-ink-4">
                                        {timeAgo(
                                          notesSort === "updated"
                                            ? n.updatedAt
                                            : n.createdAt,
                                        )}
                                      </span>
                                    </div>
                                    <p className="mt-1 overflow-hidden text-[13.5px] leading-[1.42] text-ink-3 [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]">
                                      {preview}
                                    </p>
                                  </div>
                                </button>
                                {idx < notes.length - 1 && (
                                  <div className="ml-4 h-[0.5px] bg-[var(--ios-hairline)]" />
                                )}
                              </div>
                            </IosSwipeRow>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          </div>

          <IosActionSheet
            open={mobileCreateOpen}
            onOpenChange={setMobileCreateOpen}
            title={`Add to ${collectionName}`}
            actions={[
              {
                label: "New Note",
                icon: <FileText size={17} />,
                testId: "new-note-option",
                onSelect: () => void handleCreate("note"),
              },
              {
                label: "New Whiteboard",
                icon: <PenLine size={17} />,
                testId: "new-whiteboard-option",
                onSelect: () => void handleCreate("whiteboard"),
              },
            ]}
          />

          <IosActionSheet
            open={mobileMoreOpen}
            onOpenChange={setMobileMoreOpen}
            title="Collection Options"
            actions={[
              ...(total > 0
                ? [
                    {
                      label: "Select Items",
                      icon: <ListChecks size={17} />,
                      testId: "collection-select-mode",
                      onSelect: () => setSelectMode(true),
                    },
                  ]
                : []),
              {
                label: "Sort: Date Created",
                active: notesSort === "created",
                icon: <ArrowUpDown size={16} />,
                onSelect: () => setNotesSort("created"),
              },
              {
                label: "Sort: Date Modified",
                active: notesSort === "updated",
                icon: <ArrowUpDown size={16} />,
                onSelect: () => setNotesSort("updated"),
              },
              {
                label: "Sort: Alphabetical",
                active: notesSort === "alpha",
                icon: <ArrowUpDown size={16} />,
                onSelect: () => setNotesSort("alpha"),
              },
              {
                label: "Reverse Sort Direction",
                icon: <ArrowUpDown size={16} />,
                onSelect: () => toggleNotesSortDir(),
              },
            ]}
          />

          <ConfirmDeleteDialog
            open={Boolean(pendingDeleteHighlight)}
            title="Move highlight to Archive?"
            description="This highlight and its note will move to Archive and can be restored before being automatically deleted."
            confirmLabel="Move to Archive"
            onOpenChange={(open) => !open && setPendingDeleteHighlight(null)}
            onConfirm={async () => {
              if (!pendingDeleteHighlight) return;
              await handleDeleteHighlight(pendingDeleteHighlight);
              setPendingDeleteHighlight(null);
            }}
          />
          <ConfirmDeleteDialog
            open={Boolean(pendingDeleteNote)}
            title={
              pendingDeleteNote?.type === "whiteboard"
                ? "Move whiteboard to Archive?"
                : "Move note to Archive?"
            }
            description={`This ${pendingDeleteNote?.type === "whiteboard" ? "whiteboard" : "note"} will move to Archive and can be restored before being automatically deleted.`}
            confirmLabel="Move to Archive"
            onOpenChange={(open) => !open && setPendingDeleteNote(null)}
            onConfirm={async () => {
              if (!pendingDeleteNote) return;
              await handleDeleteNote(pendingDeleteNote._id);
              setPendingDeleteNote(null);
            }}
          />
          <ConfirmDeleteDialog
            open={bulkDeleteOpen}
            title={
              selectedTotal === 1
                ? "Move 1 item to Archive?"
                : `Move ${selectedTotal} items to Archive?`
            }
            description={`${describeSelection(
              selectedVisibleHighlights.length,
              selectedVisibleNotes.length,
            )} will move to Archive and can be restored before being automatically deleted.`}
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
      data-testid="collection-list"
    >
      <div className="border-b border-rule px-4 pb-2.5 pt-3.5">
        {selectMode ? (
          <div className="flex min-h-[33px] items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="collection-select-all"
                onClick={toggleSelectAll}
                className="flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-2 py-1 font-mono text-[10px] text-ink-2 outline-none transition-colors hover:border-ink-4 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink-4"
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
                {selectedTotal} selected
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="collection-bulk-delete"
                disabled={selectedTotal === 0 || bulkDeleting}
                onClick={() => setBulkDeleteOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 font-mono text-[10px] font-medium text-red-600 transition-colors hover:border-red-300 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 size={10} />
                Delete
              </button>
              <button
                type="button"
                data-testid="collection-select-cancel"
                onClick={exitSelectMode}
                className="rounded-md px-1.5 py-1 font-mono text-[10px] text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <h2 className="m-0 min-w-0 truncate font-display text-[22px] font-medium tracking-tight text-ink">
              {collectionName}
            </h2>
            <div className="flex shrink-0 items-center gap-1.5">
              {total > 0 && (
                <button
                  type="button"
                  data-testid="collection-select-mode"
                  title="Select multiple items"
                  aria-label="Select multiple items"
                  onClick={() => setSelectMode(true)}
                  className="flex items-center justify-center rounded-md border border-rule bg-paper-2 px-1.5 py-1 text-ink-3 outline-none transition-colors hover:bg-paper-3/60 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink-4"
                >
                  <ListChecks size={12} />
                </button>
              )}
              <div className="flex items-center rounded-md border border-rule bg-paper-2">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    data-testid="collection-sort-button"
                    title="Sort items"
                    className="flex items-center gap-1 rounded-l-md px-2 py-1 font-mono text-[10px] text-ink-3 outline-none transition-colors hover:bg-paper-3/60 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink-4"
                  >
                    {notesSort === "alpha"
                      ? notesSortDir === "asc"
                        ? "A–Z"
                        : "Z–A"
                      : notesSort === "updated"
                        ? "Modified"
                        : "Created"}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="min-w-[184px]"
                    onCloseAutoFocus={(e) => e.preventDefault()}
                  >
                    <DropdownMenuItem
                      data-testid="collection-sort-alpha"
                      onSelect={() => setNotesSort("alpha")}
                    >
                      <Check
                        size={14}
                        className={cn(
                          "mr-2",
                          notesSort === "alpha" ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span className="flex-1">Alphabetical</span>
                      <span className="ml-2 font-mono text-[10px] text-ink-4">
                        {notesSort === "alpha" && notesSortDir === "desc"
                          ? "Z–A"
                          : "A–Z"}
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      data-testid="collection-sort-created"
                      onSelect={() => setNotesSort("created")}
                    >
                      <Check
                        size={14}
                        className={cn(
                          "mr-2",
                          notesSort === "created" ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span className="flex-1">Date created</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      data-testid="collection-sort-updated"
                      onSelect={() => setNotesSort("updated")}
                    >
                      <Check
                        size={14}
                        className={cn(
                          "mr-2",
                          notesSort === "updated" ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span className="flex-1">Date modified</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() =>
                        setNotesSortDir(notesSort === "alpha" ? "asc" : "desc")
                      }
                    >
                      <Check
                        size={14}
                        className={cn(
                          "mr-2",
                          (
                            notesSort === "alpha"
                              ? notesSortDir === "asc"
                              : notesSortDir === "desc"
                          )
                            ? "opacity-100"
                            : "opacity-0",
                        )}
                      />
                      {notesSort === "alpha"
                        ? "A → Z (letters first)"
                        : "Newest first"}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        setNotesSortDir(notesSort === "alpha" ? "desc" : "asc")
                      }
                    >
                      <Check
                        size={14}
                        className={cn(
                          "mr-2",
                          (
                            notesSort === "alpha"
                              ? notesSortDir === "desc"
                              : notesSortDir === "asc"
                          )
                            ? "opacity-100"
                            : "opacity-0",
                        )}
                      />
                      {notesSort === "alpha" ? "Z → A" : "Oldest first"}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <button
                  type="button"
                  data-testid="collection-sort-dir-toggle"
                  onClick={toggleNotesSortDir}
                  title={
                    notesSort === "alpha"
                      ? notesSortDir === "asc"
                        ? "A–Z (click for Z–A)"
                        : "Z–A (click for A–Z)"
                      : notesSortDir === "desc"
                        ? "Newest first (click for oldest first)"
                        : "Oldest first (click for newest first)"
                  }
                  aria-label="Toggle sort order"
                  className="flex items-center justify-center rounded-r-md border-l border-rule px-1.5 py-1 text-ink-3 outline-none transition-colors hover:bg-paper-3/60 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink-4"
                >
                  {notesSortDir === "asc" ? (
                    <ArrowUp size={11} />
                  ) : (
                    <ArrowDown size={11} />
                  )}
                </button>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  data-testid="new-note-button"
                  title="New"
                  className="flex items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 py-1 font-mono text-[10px] text-ink-3 outline-none transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink-4"
                >
                  <Plus size={11} /> New
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="min-w-[160px]"
                  onCloseAutoFocus={(e) => e.preventDefault()}
                >
                  <DropdownMenuItem
                    data-testid="new-note-option"
                    onSelect={() => void handleCreate("note")}
                  >
                    <FileText size={14} className="mr-2" />
                    Note
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="new-whiteboard-option"
                    onSelect={() => void handleCreate("whiteboard")}
                  >
                    <PenLine size={14} className="mr-2" />
                    Whiteboard
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {total === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="text-[13px] text-ink-4">Nothing here yet.</p>
            <p className="text-xs text-ink-4">
              Assign highlights or notes to this collection to see them here.
            </p>
          </div>
        ) : (
          <>
            {highlights.length > 0 && <SectionLabel label="Highlights" />}
            {highlights.map((h) => {
              const isChecked = selectedHighlightIds.has(h._id);
              const isSelected =
                !selectMode &&
                lastSelectedKind === "highlight" &&
                h._id === selectedHighlightId;
              return (
                <div
                  key={h._id}
                  data-testid="highlight-row"
                  data-highlight-id={h._id}
                  className={cn(
                    "group flex w-full gap-2.5 border-b border-rule text-left transition-colors",
                    selectMode && isChecked
                      ? "border-l-2 border-l-accent bg-accent-tint/60"
                      : isSelected
                        ? "border-l-2 border-l-accent bg-paper-2"
                        : "border-l-2 border-l-transparent",
                  )}
                >
                  <button
                    onClick={() => {
                      if (selectMode) {
                        toggleHighlightSelection(h._id);
                        return;
                      }
                      setSelectedHighlight(h._id);
                      navigate(highlightPath(h._id, { collectionId }));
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
                      className={`w-[3px] shrink-0 rounded-sm ${COLOR_BAR[h.color] ?? COLOR_BAR.amber}`}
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
                        <div className="shrink-0 font-mono text-[10px] text-ink-4">
                          {timeAgo(h.createdAt)}
                        </div>
                      </div>
                      <p className="overflow-hidden font-display text-sm leading-snug text-ink [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:3]">
                        {highlightDisplayText(h)}
                      </p>
                      {h.note && (
                        <div className="mt-1 flex items-center gap-1 text-ink-4">
                          <StickyNote size={10} />
                        </div>
                      )}
                    </div>
                  </button>
                  {!selectMode && (
                    <button
                      onClick={() => setPendingDeleteHighlight(h._id)}
                      title="Delete highlight"
                      className="flex shrink-0 items-center justify-center rounded p-1 pr-3 text-ink-4 opacity-0 transition-opacity hover:text-red-500 group-hover:opacity-100"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              );
            })}

            {notes.length > 0 && <SectionLabel label="Notes" />}
            {notes.map((n) => {
              const isChecked = selectedNoteIds.has(n._id);
              const isSelected =
                !selectMode &&
                lastSelectedKind === "note" &&
                n._id === selectedNoteId;
              const title =
                n.title ||
                (n.type === "whiteboard"
                  ? "Untitled whiteboard"
                  : "Untitled note");
              const preview =
                n.type === "whiteboard"
                  ? "Whiteboard"
                  : previewFromContent(n.content) || "Empty note";
              return (
                <div
                  key={n._id}
                  data-testid="note-row"
                  data-note-id={n._id}
                  data-note-type={n.type ?? "note"}
                  className={cn(
                    "group flex w-full gap-2.5 border-b border-rule text-left transition-colors",
                    selectMode && isChecked
                      ? "border-l-2 border-l-accent bg-accent-tint/60"
                      : isSelected
                        ? "border-l-2 border-l-accent bg-paper-2"
                        : "border-l-2 border-l-transparent",
                  )}
                >
                  <button
                    onClick={() => {
                      if (selectMode) {
                        toggleNoteSelection(n._id);
                        return;
                      }
                      setSelectedNote(n._id);
                      navigate(notePath(n._id, collectionId));
                    }}
                    className="flex min-w-0 flex-1 items-start gap-2.5 px-4 py-3 text-left"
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
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          {n.type === "whiteboard" ? (
                            <PenLine
                              size={12}
                              className="shrink-0 text-ink-4"
                              aria-hidden
                            />
                          ) : (
                            <FileText
                              size={12}
                              className="shrink-0 text-ink-4"
                              aria-hidden
                            />
                          )}
                          <span className="truncate font-display text-sm font-medium text-ink">
                            {title}
                          </span>
                        </span>
                        <span
                          className="shrink-0 font-mono text-[10px] text-ink-4"
                          title={
                            notesSort === "updated" ? "Last edited" : "Created"
                          }
                        >
                          {timeAgo(
                            notesSort === "updated" ? n.updatedAt : n.createdAt,
                          )}
                        </span>
                      </div>
                      <p className="overflow-hidden text-xs leading-snug text-ink-3 [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]">
                        {preview}
                      </p>
                    </div>
                  </button>
                  {!selectMode && (
                    <button
                      onClick={() => setPendingDeleteNote(n)}
                      title="Delete note"
                      className="flex shrink-0 items-center justify-center rounded p-1 pr-3 text-ink-4 opacity-0 transition-opacity hover:text-red-500 group-hover:opacity-100"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>

      <ConfirmDeleteDialog
        open={Boolean(pendingDeleteHighlight)}
        title="Move highlight to Archive?"
        description="This highlight and its note will move to Archive and can be restored before being automatically deleted."
        confirmLabel="Move to Archive"
        onOpenChange={(open) => !open && setPendingDeleteHighlight(null)}
        onConfirm={async () => {
          if (!pendingDeleteHighlight) return;
          await handleDeleteHighlight(pendingDeleteHighlight);
          setPendingDeleteHighlight(null);
        }}
      />
      <ConfirmDeleteDialog
        open={Boolean(pendingDeleteNote)}
        title={
          pendingDeleteNote?.type === "whiteboard"
            ? "Move whiteboard to Archive?"
            : "Move note to Archive?"
        }
        description={`This ${pendingDeleteNote?.type === "whiteboard" ? "whiteboard" : "note"} will move to Archive and can be restored before being automatically deleted.`}
        confirmLabel="Move to Archive"
        onOpenChange={(open) => !open && setPendingDeleteNote(null)}
        onConfirm={async () => {
          if (!pendingDeleteNote) return;
          await handleDeleteNote(pendingDeleteNote._id);
          setPendingDeleteNote(null);
        }}
      />
      <ConfirmDeleteDialog
        open={bulkDeleteOpen}
        title={
          selectedTotal === 1
            ? "Move 1 item to Archive?"
            : `Move ${selectedTotal} items to Archive?`
        }
        description={`${describeSelection(
          selectedVisibleHighlights.length,
          selectedVisibleNotes.length,
        )} will move to Archive and can be restored before being automatically deleted.`}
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
