import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation } from "convex/react";
import { notePath } from "@/lib/routes";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Headphones,
  ListChecks,
  Plus,
  SquarePen,
  Star,
  Trash2,
  FileText,
  PenLine,
} from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import { useTtsAudio } from "@/contexts/TtsAudioContext";
import { EqualizerBars } from "@/components/NoteDetail/NoteTtsDock";
import { friendlyErrorMessage } from "@/lib/errors";
import { previewFromContent } from "@/lib/noteContent";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePaneLayout } from "@/contexts/PaneLayoutContext";
import { BrandMark } from "@/components/BrandMark";
import {
  IosLargeTitle,
  IosNavBar,
  IosRootUtilities,
  useCollapsibleTitle,
} from "@/components/mobile/IosNavBar";
import { IosActionSheet } from "@/components/mobile/IosSheet";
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
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";

type NoteType = "note" | "whiteboard";

type ListNote = {
  _id: Id<"notes">;
  title: string;
  content: string;
  type?: NoteType;
  starred?: boolean;
  createdAt: number;
  updatedAt: number;
};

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

function noteTitle(n: ListNote) {
  if (n.type === "whiteboard") {
    return n.title || "Untitled whiteboard";
  }
  return n.title || "Untitled note";
}

function notePreview(n: ListNote) {
  if (n.type === "whiteboard") return "Whiteboard";
  return previewFromContent(n.content);
}

export function NotesList({
  mobileHidden = false,
}: {
  mobileHidden?: boolean;
}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { collapseListColumn } = usePaneLayout();
  const { sentinelRef, collapsed } = useCollapsibleTitle();
  const tts = useTtsAudio();
  const [mobileFilter, setMobileFilter] = useState<
    "all" | "starred" | "whiteboards"
  >("all");
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const {
    selectedNoteId,
    setSelectedNote,
    searchQuery,
    notesSort,
    notesSortDir,
    setNotesSort,
    setNotesSortDir,
    toggleNotesSortDir,
  } = useAppStore();
  const rawNotes = useQuery(api.notes.list, {
    search: searchQuery || undefined,
    sort: notesSort,
    sortDir: notesSortDir,
  });
  const notes = useMemo(() => (rawNotes ?? []) as ListNote[], [rawNotes]);

  const create = useMutation(api.notes.create);
  const remove = useMutation(api.notes.remove);
  const removeMany = useMutation(api.notes.removeMany);
  const setStarred = useMutation(api.notes.setStarred);
  const [pendingDeleteNote, setPendingDeleteNote] = useState<ListNote | null>(
    null,
  );
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<Id<"notes">>>(
    () => new Set(),
  );
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const visibleIdSet = useMemo(() => new Set(notes.map((n) => n._id)), [notes]);
  const selectedVisibleIds = useMemo(
    () => Array.from(selectedIds).filter((id) => visibleIdSet.has(id)),
    [selectedIds, visibleIdSet],
  );
  const allVisibleSelected =
    notes.length > 0 && selectedVisibleIds.length === notes.length;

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

  function toggleRowSelection(id: Id<"notes">) {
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
      setSelectedIds(new Set(notes.map((n) => n._id)));
    }
  }

  async function handleBulkDelete() {
    if (selectedVisibleIds.length === 0) return;
    setBulkDeleting(true);
    try {
      const result = await removeMany({ ids: selectedVisibleIds });
      tts.stopIfSourceMatches({ kind: "note", ids: selectedVisibleIds });
      if (selectedNoteId && selectedVisibleIds.includes(selectedNoteId)) {
        setSelectedNote(null);
        navigate("/notes");
      }
      toast.success(
        result.deletedCount === 1
          ? "1 note moved to Archive"
          : `${result.deletedCount} notes moved to Archive`,
      );
      exitSelectMode();
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t delete the selected notes. Please try again.",
        ),
      );
    } finally {
      setBulkDeleting(false);
    }
  }

  async function handleToggleStar(n: ListNote) {
    try {
      await setStarred({ id: n._id, starred: !n.starred });
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t update that note. Please try again.",
        ),
      );
    }
  }

  async function handleCreate(type: NoteType) {
    try {
      const id = await create({ type });
      setSelectedNote(id);
      navigate(notePath(id));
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

  async function handleDelete(id: Id<"notes">) {
    try {
      await remove({ id });
      tts.stopIfSourceMatches({ kind: "note", ids: [id] });
      if (selectedNoteId === id) {
        setSelectedNote(null);
        navigate("/notes");
      }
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

  const mobileFilteredNotes = useMemo(() => {
    if (mobileFilter === "starred") return notes.filter((n) => n.starred);
    if (mobileFilter === "whiteboards") {
      return notes.filter((n) => n.type === "whiteboard");
    }
    return notes;
  }, [mobileFilter, notes]);

  if (isMobile) {
    if (mobileHidden) return null;
    const sortLabel =
      notesSort === "alpha"
        ? notesSortDir === "asc"
          ? "A–Z"
          : "Z–A"
        : notesSort === "updated"
          ? "Modified"
          : "Created";

    return (
      <div
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ios-grouped-canvas)]"
        data-testid="notes-list"
      >
        <IosNavBar
          title={selectMode ? `${selectedVisibleIds.length} Selected` : "Notes"}
          collapsed={selectMode ? true : collapsed}
          transparentWhenExpanded={!selectMode}
          left={
            selectMode ? (
              <button
                type="button"
                data-testid="notes-select-all"
                onClick={toggleSelectAll}
                className="min-h-[44px] text-[15px] font-medium text-accent-2 active:opacity-60"
              >
                {allVisibleSelected ? "None" : "All"}
              </button>
            ) : (
              <BrandMark size={24} />
            )
          }
          right={
            selectMode ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="notes-bulk-delete"
                  disabled={selectedVisibleIds.length === 0 || bulkDeleting}
                  onClick={() => setBulkDeleteOpen(true)}
                  className="min-h-[44px] text-[15px] font-medium text-red-600 disabled:opacity-35 dark:text-red-400"
                >
                  Delete
                </button>
                <button
                  type="button"
                  data-testid="notes-select-cancel"
                  onClick={exitSelectMode}
                  className="min-h-[44px] text-[15px] font-semibold text-accent-2"
                >
                  Done
                </button>
              </div>
            ) : (
              <IosRootUtilities />
            )
          }
        />

        <div
          data-ios-scroll-root
          className="ios-scroll pb-ios-tabbar min-h-0 flex-1 overflow-y-auto"
        >
          {!selectMode && (
            <IosLargeTitle
              title="Notes"
              showSearch
              searchPlaceholder="Search notes & library…"
              sentinelRef={sentinelRef}
            />
          )}

          {!selectMode && (
            <div className="flex items-center justify-between gap-2 px-4 pb-3">
              <div className="noscroll flex items-center gap-1.5 overflow-x-auto">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "starred", label: "Starred" },
                    { id: "whiteboards", label: "Boards" },
                  ] as const
                ).map((pill) => {
                  const active = mobileFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setMobileFilter(pill.id)}
                      className={cn(
                        "ios-chrome shrink-0 rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors active:scale-95",
                        active
                          ? "bg-ink text-paper shadow-sm"
                          : "border border-rule/70 bg-[var(--ios-grouped-card)] text-ink-3",
                      )}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  data-testid="notes-sort-button"
                  onClick={() => setSortSheetOpen(true)}
                  className="ios-chrome inline-flex h-[32px] items-center gap-1 rounded-full border border-rule/70 bg-[var(--ios-grouped-card)] px-2.5 text-[12px] font-medium text-ink-2 active:opacity-65"
                >
                  <ArrowUpDown size={12} className="text-ink-4" />
                  <span>{sortLabel}</span>
                </button>
                {notes.length > 0 && (
                  <button
                    type="button"
                    data-testid="notes-select-mode"
                    aria-label="Select multiple notes"
                    onClick={() => setSelectMode(true)}
                    className="ios-chrome flex h-[32px] w-[32px] items-center justify-center rounded-full border border-rule/70 bg-[var(--ios-grouped-card)] text-ink-3 active:opacity-65"
                  >
                    <ListChecks size={14} />
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="px-4 pb-16">
            {mobileFilteredNotes.length === 0 ? (
              <div className="rounded-[16px] border border-dashed border-rule-2 bg-[var(--ios-grouped-card)] px-6 py-12 text-center">
                <p className="m-0 font-display text-[17px] font-medium text-ink">
                  {mobileFilter === "starred"
                    ? "No starred notes"
                    : mobileFilter === "whiteboards"
                      ? "No whiteboards yet"
                      : "Your notebook is empty"}
                </p>
                <p className="mt-1 text-[13px] text-ink-4">
                  {mobileFilter === "all"
                    ? "Tap the compose button below to start writing or sketching."
                    : "Switch back to All to see your other notes."}
                </p>
                {mobileFilter === "all" && (
                  <button
                    type="button"
                    onClick={() => void handleCreate("note")}
                    className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-ink px-5 text-[14px] font-semibold text-paper active:scale-95"
                  >
                    <SquarePen size={15} /> New Note
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)] shadow-[0_1px_2px_rgba(30,18,8,0.03)]">
                {mobileFilteredNotes.map((n, idx) => {
                  const isChecked = selectedIds.has(n._id);
                  const isPlaying =
                    tts.source?.kind === "note" &&
                    tts.source.noteId === n._id &&
                    tts.status !== "idle";
                  return (
                    <IosSwipeRow
                      key={n._id}
                      disabled={selectMode}
                      leftAction={{
                        label: n.starred ? "Unstar" : "Star",
                        icon: (
                          <Star
                            size={16}
                            className={n.starred ? undefined : "fill-current"}
                          />
                        ),
                        bgClassName: "bg-amber-500",
                        onTrigger: () => void handleToggleStar(n),
                      }}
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
                        data-starred={n.starred ? "true" : undefined}
                        className={cn(
                          "relative",
                          selectMode && isChecked && "bg-accent-tint/55",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (selectMode) {
                              toggleRowSelection(n._id);
                              return;
                            }
                            setSelectedNote(n._id);
                            navigate(notePath(n._id));
                          }}
                          className="ios-chrome flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors active:bg-paper-2/90"
                        >
                          {selectMode && (
                            <span
                              aria-hidden="true"
                              className={cn(
                                "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                                isChecked
                                  ? "border-accent bg-accent text-paper"
                                  : "border-ink-4/70 bg-paper",
                              )}
                            >
                              {isChecked && <Check size={12} strokeWidth={3} />}
                            </span>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="flex min-w-0 items-center gap-1.5">
                                {n.starred && (
                                  <Star
                                    size={12}
                                    className="shrink-0 fill-accent text-accent"
                                  />
                                )}
                                {n.type === "whiteboard" && (
                                  <PenLine
                                    size={13}
                                    className="shrink-0 text-accent-2"
                                    aria-hidden
                                  />
                                )}
                                <span className="truncate font-display text-[16px] font-semibold leading-snug text-ink">
                                  {noteTitle(n)}
                                </span>
                                {isPlaying && (
                                  <span
                                    data-testid="note-row-audio-badge"
                                    className="inline-flex shrink-0 items-center text-accent"
                                  >
                                    {tts.status === "playing" ? (
                                      <EqualizerBars className="h-2.5" />
                                    ) : (
                                      <Headphones size={12} />
                                    )}
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-4">
                                {timeAgo(
                                  notesSort === "updated"
                                    ? n.updatedAt
                                    : n.createdAt,
                                )}
                              </span>
                            </div>
                            <p className="mt-1 overflow-hidden text-[13.5px] leading-[1.42] text-ink-3 [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]">
                              {notePreview(n) || "Empty note"}
                            </p>
                          </div>
                        </button>
                        {idx < mobileFilteredNotes.length - 1 && (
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

        {!selectMode && (
          <button
            type="button"
            data-testid="new-note-button"
            aria-label="New note or whiteboard"
            onClick={() => setCreateSheetOpen(true)}
            className="ios-chrome fixed right-4 z-30 flex h-[54px] w-[54px] items-center justify-center rounded-full bg-ink text-paper shadow-[0_6px_22px_rgba(25,14,5,0.28)] transition-transform active:scale-90"
            style={{
              bottom:
                "calc(var(--ios-tabbar-height) + env(safe-area-inset-bottom, 0px) + 14px)",
            }}
          >
            <SquarePen size={22} strokeWidth={2} />
          </button>
        )}

        <IosActionSheet
          open={createSheetOpen}
          onOpenChange={setCreateSheetOpen}
          title="Create New"
          actions={[
            {
              label: "New Note",
              icon: <FileText size={18} />,
              testId: "new-note-option",
              onSelect: () => void handleCreate("note"),
            },
            {
              label: "New Whiteboard",
              icon: <PenLine size={18} />,
              testId: "new-whiteboard-option",
              onSelect: () => void handleCreate("whiteboard"),
            },
          ]}
        />

        <IosActionSheet
          open={sortSheetOpen}
          onOpenChange={setSortSheetOpen}
          title="Sort Notes"
          actions={[
            {
              label: "Date Created",
              active: notesSort === "created",
              testId: "notes-sort-created",
              onSelect: () => setNotesSort("created"),
            },
            {
              label: "Date Modified",
              active: notesSort === "updated",
              testId: "notes-sort-updated",
              onSelect: () => setNotesSort("updated"),
            },
            {
              label: "Alphabetical (A–Z)",
              active: notesSort === "alpha",
              testId: "notes-sort-alpha",
              onSelect: () => setNotesSort("alpha"),
            },
            {
              label:
                notesSort === "alpha"
                  ? notesSortDir === "asc"
                    ? "Reverse order (Z → A)"
                    : "Normal order (A → Z)"
                  : notesSortDir === "desc"
                    ? "Switch to Oldest First"
                    : "Switch to Newest First",
              onSelect: () => toggleNotesSortDir(),
            },
          ]}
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
            await handleDelete(pendingDeleteNote._id);
            setPendingDeleteNote(null);
          }}
        />
        <ConfirmDeleteDialog
          open={bulkDeleteOpen}
          title={
            selectedVisibleIds.length === 1
              ? "Move 1 note to Archive?"
              : `Move ${selectedVisibleIds.length} notes to Archive?`
          }
          description={
            selectedVisibleIds.length === 1
              ? "This note will move to Archive and can be restored before being automatically deleted."
              : `These ${selectedVisibleIds.length} notes will move to Archive and can be restored before being automatically deleted.`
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
      data-testid="notes-list"
    >
      <div className="border-b border-rule px-4 pb-2.5 pt-3.5">
        {selectMode ? (
          <div className="flex min-h-[33px] items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="notes-select-all"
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
                data-testid="notes-bulk-delete"
                disabled={selectedVisibleIds.length === 0 || bulkDeleting}
                onClick={() => setBulkDeleteOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 font-mono text-[10px] font-medium text-red-600 transition-colors hover:border-red-300 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 size={10} />
                Delete
              </button>
              <button
                type="button"
                data-testid="notes-select-cancel"
                onClick={exitSelectMode}
                className="rounded-md px-1.5 py-1 font-mono text-[10px] text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <h2 className="m-0 font-display text-[22px] font-medium tracking-tight text-ink">
              Notes
            </h2>
            <div className="flex items-center gap-1.5">
              {notes.length > 0 && (
                <button
                  type="button"
                  data-testid="notes-select-mode"
                  title="Select multiple notes"
                  aria-label="Select multiple notes"
                  onClick={() => setSelectMode(true)}
                  className="flex items-center justify-center rounded-md border border-rule bg-paper-2 px-1.5 py-1 text-ink-3 outline-none transition-colors hover:bg-paper-3/60 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink-4"
                >
                  <ListChecks size={12} />
                </button>
              )}
              <div className="flex items-center rounded-md border border-rule bg-paper-2">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    data-testid="notes-sort-button"
                    title="Sort notes"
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
                      data-testid="notes-sort-alpha"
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
                      data-testid="notes-sort-created"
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
                      data-testid="notes-sort-updated"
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
                      data-testid="notes-sort-dir-desc"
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
                      data-testid="notes-sort-dir-asc"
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
                  data-testid="notes-sort-dir-toggle"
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
                  className="flex items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 py-1 font-mono text-[10px] text-ink-3 hover:text-ink"
                >
                  <Plus size={11} /> New
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[160px]">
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
        {notes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="text-[13px] text-ink-4">No notes yet.</p>
            <button
              onClick={() => void handleCreate("note")}
              className="text-xs text-accent hover:underline"
            >
              Create your first note
            </button>
          </div>
        ) : (
          notes.map((n) => {
            const isChecked = selectedIds.has(n._id);
            return (
              <div
                key={n._id}
                data-testid="note-row"
                data-note-id={n._id}
                data-note-type={n.type ?? "note"}
                data-starred={n.starred ? "true" : undefined}
                className={cn(
                  "group flex w-full gap-2.5 border-b border-rule text-left transition-colors",
                  selectMode && isChecked
                    ? "border-l-2 border-l-accent bg-accent-tint/60"
                    : n._id === selectedNoteId && !selectMode
                      ? "border-l-2 border-l-accent bg-paper-2"
                      : n.starred
                        ? "border-l-2 border-l-transparent bg-accent-tint"
                        : "border-l-2 border-l-transparent",
                )}
              >
                <button
                  onClick={() => {
                    if (selectMode) {
                      toggleRowSelection(n._id);
                      return;
                    }
                    setSelectedNote(n._id);
                    navigate(notePath(n._id));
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
                        {n.type === "whiteboard" && (
                          <PenLine
                            size={12}
                            className="shrink-0 text-ink-4"
                            aria-hidden
                          />
                        )}
                        <span className="truncate font-display text-sm font-medium text-ink">
                          {noteTitle(n)}
                        </span>
                        {tts.source?.kind === "note" &&
                          tts.source.noteId === n._id &&
                          tts.status !== "idle" && (
                            <span
                              data-testid="note-row-audio-badge"
                              title={
                                tts.status === "playing"
                                  ? "Listening aloud"
                                  : "Audio paused"
                              }
                              className="inline-flex shrink-0 items-center text-accent"
                            >
                              {tts.status === "playing" ? (
                                <EqualizerBars className="h-2.5" />
                              ) : (
                                <Headphones size={11} />
                              )}
                            </span>
                          )}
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
                      {notePreview(n) || "Empty note"}
                    </p>
                  </div>
                </button>
                {!selectMode && (
                  <div className="flex shrink-0 flex-col items-center gap-1 py-2 pr-2">
                    <button
                      onClick={() => void handleToggleStar(n)}
                      title={n.starred ? "Unstar note" : "Star note"}
                      aria-pressed={n.starred ? true : false}
                      className={cn(
                        "flex items-center justify-center rounded p-1 transition-opacity hover:text-accent",
                        n.starred
                          ? "text-accent opacity-100"
                          : "text-ink-4 opacity-0 focus-visible:opacity-100 group-hover:opacity-100",
                      )}
                    >
                      <Star
                        size={13}
                        className={n.starred ? "fill-current" : undefined}
                      />
                    </button>
                    <button
                      onClick={() => setPendingDeleteNote(n)}
                      title="Delete note"
                      className="flex items-center justify-center rounded p-1 text-ink-4 opacity-0 transition-opacity hover:text-red-500 focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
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
          await handleDelete(pendingDeleteNote._id);
          setPendingDeleteNote(null);
        }}
      />
      <ConfirmDeleteDialog
        open={bulkDeleteOpen}
        title={
          selectedVisibleIds.length === 1
            ? "Move 1 note to Archive?"
            : `Move ${selectedVisibleIds.length} notes to Archive?`
        }
        description={
          selectedVisibleIds.length === 1
            ? "This note will move to Archive and can be restored before being automatically deleted."
            : `These ${selectedVisibleIds.length} notes will move to Archive and can be restored before being automatically deleted.`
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
