import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import {
  Check,
  ChevronDown,
  FileText,
  Folder,
  Highlighter,
  List,
  NotebookPen,
  PenLine,
  Plus,
  Scissors,
  Search,
  Star,
  StickyNote,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useAppStore } from "@/store";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { collectionPath, highlightPath, notePath } from "@/lib/routes";
import { previewFromContent } from "@/lib/noteContent";
import { formatClipTime } from "@/lib/youtube";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type SwitcherNote = {
  _id: Id<"notes">;
  title: string;
  content: string;
  type?: "note" | "whiteboard";
  starred?: boolean;
  createdAt: number;
  updatedAt: number;
};

type SwitcherHighlight = {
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
  clipStart?: number;
  clipEnd?: number;
};

type SwitcherCollection = {
  _id: Id<"collections">;
  name: string;
};

const SPECIAL_VIEWS = ["inbox", "all", "notes", "custom-notes"];

const COLOR_BAR: Record<string, string> = {
  amber: "bg-hl-amber-ink",
  rose: "bg-hl-rose-ink",
  sage: "bg-hl-sage-ink",
  sky: "bg-hl-sky-ink",
  violet: "bg-hl-violet-ink",
};

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function formatShortDate(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "2-digit" }),
  });
}

function highlightSnippet(h: SwitcherHighlight): string {
  if (h.sourceType === "youtube") {
    if (h.clipStart !== undefined && h.clipEnd !== undefined) {
      return `YouTube clip ${formatClipTime(h.clipStart)}-${formatClipTime(h.clipEnd)}`;
    }
    return "YouTube clip";
  }
  return h.text;
}

/**
 * Compact inline Notes / Highlights / Collection switcher popover rendered in
 * the top-left of NoteDetail & HighlightDetail whenever the secondary list
 * sidebar is hidden (split screen or narrow pane). Lets users browse, search,
 * filter, create, and jump directly to any note or highlight without sacrificing
 * horizontal editor/reading space to a second permanent sidebar.
 */
export function WorkspaceItemSwitcher({
  onBeforeSwitch,
  className,
}: {
  onBeforeSwitch?: () => void;
  className?: string;
}) {
  const navigate = useNavigate();
  const {
    activeCollectionId,
    activeTag,
    activeDomain,
    selectedNoteId,
    selectedHighlightId,
    lastSelectedKind,
    notesSort,
    notesSortDir,
    setSelectedNote,
    setSelectedHighlight,
  } = useAppStore();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [noteFilter, setNoteFilter] = useState<
    "all" | "starred" | "whiteboards"
  >("all");
  const [collectionSegment, setCollectionSegment] = useState<
    "all" | "highlights" | "notes"
  >("all");
  const [creating, setCreating] = useState(false);

  const isNotesView = activeCollectionId === "custom-notes";
  const isCustomCollection = !SPECIAL_VIEWS.includes(
    activeCollectionId as string,
  );
  const customCollectionId = isCustomCollection
    ? (activeCollectionId as Id<"collections">)
    : undefined;

  const collections = (useQuery(
    api.collections.list,
    isCustomCollection ? {} : "skip",
  ) ?? []) as SwitcherCollection[];

  const rawNotes = useQuery(
    api.notes.list,
    isNotesView || isCustomCollection
      ? {
          collectionId: customCollectionId,
          sort: notesSort,
          sortDir: notesSortDir,
        }
      : "skip",
  );
  const rawHighlights = useQuery(
    api.highlights.list,
    !isNotesView
      ? {
          collectionId: customCollectionId,
          filter: activeCollectionId === "notes" ? "notes" : undefined,
        }
      : "skip",
  );

  const createNote = useMutation(api.notes.create);

  const allNotes = useMemo(
    () => (rawNotes ?? []) as SwitcherNote[],
    [rawNotes],
  );

  const scopedHighlights = useMemo(() => {
    let list = (rawHighlights ?? []) as SwitcherHighlight[];
    if (activeTag) {
      list = list.filter((h) => h.tags.includes(activeTag));
    } else if (activeCollectionId === "inbox") {
      list = list.filter((h) => !h.collectionId);
    }
    if (activeDomain) {
      list = list.filter((h) => hostnameOf(h.url) === activeDomain);
    }
    return list;
  }, [activeCollectionId, activeDomain, activeTag, rawHighlights]);

  const needle = query.trim().toLowerCase();

  const filteredNotes = useMemo(() => {
    let list = allNotes;
    if (isNotesView) {
      if (noteFilter === "starred") list = list.filter((n) => n.starred);
      if (noteFilter === "whiteboards") {
        list = list.filter((n) => n.type === "whiteboard");
      }
    }
    if (!needle) return list;
    return list.filter((n) => {
      const title = (n.title || "").toLowerCase();
      const preview =
        n.type === "whiteboard"
          ? "whiteboard"
          : previewFromContent(n.content).toLowerCase();
      return title.includes(needle) || preview.includes(needle);
    });
  }, [allNotes, isNotesView, needle, noteFilter]);

  const filteredHighlights = useMemo(() => {
    if (!needle) return scopedHighlights;
    return scopedHighlights.filter(
      (h) =>
        h.text.toLowerCase().includes(needle) ||
        h.title.toLowerCase().includes(needle) ||
        (h.note ?? "").toLowerCase().includes(needle) ||
        h.tags.some((t) => t.toLowerCase().includes(needle)) ||
        hostnameOf(h.url).toLowerCase().includes(needle),
    );
  }, [needle, scopedHighlights]);

  const collectionName = isCustomCollection
    ? (collections.find((c) => c._id === customCollectionId)?.name ??
      "Collection")
    : null;

  const triggerLabel = isNotesView
    ? "Notes"
    : isCustomCollection
      ? (collectionName ?? "Collection")
      : activeDomain
        ? activeDomain
        : activeTag
          ? `#${activeTag}`
          : activeCollectionId === "inbox"
            ? "Inbox"
            : activeCollectionId === "notes"
              ? "Annotated"
              : "Highlights";

  const totalCount = isNotesView
    ? allNotes.length
    : isCustomCollection
      ? allNotes.length + scopedHighlights.length
      : scopedHighlights.length;

  async function handleCreateNote(type: "note" | "whiteboard") {
    if (creating) return;
    setCreating(true);
    try {
      onBeforeSwitch?.();
      const id = await createNote({
        type,
        collectionId: customCollectionId,
      });
      setSelectedNote(id);
      navigate(notePath(id, customCollectionId));
      setOpen(false);
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          type === "whiteboard"
            ? "Couldn’t create whiteboard."
            : "Couldn’t create note.",
        ),
      );
    } finally {
      setCreating(false);
    }
  }

  function handleSelectNote(id: Id<"notes">) {
    onBeforeSwitch?.();
    setSelectedNote(id);
    navigate(notePath(id, customCollectionId));
    setOpen(false);
  }

  function handleSelectHighlight(id: Id<"highlights">) {
    onBeforeSwitch?.();
    setSelectedHighlight(id);
    navigate(
      highlightPath(id, {
        collectionId: activeCollectionId,
        tag: activeTag,
        domain: activeDomain,
      }),
    );
    setOpen(false);
  }

  function handleOpenFullList() {
    onBeforeSwitch?.();
    setSelectedNote(null);
    setSelectedHighlight(null);
    navigate(collectionPath(activeCollectionId));
    setOpen(false);
  }

  const showCollectionHighlights =
    !isNotesView &&
    (!isCustomCollection ||
      collectionSegment === "all" ||
      collectionSegment === "highlights");
  const showCollectionNotes =
    isNotesView ||
    (isCustomCollection &&
      (collectionSegment === "all" || collectionSegment === "notes"));

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="workspace-item-switcher-trigger"
          title={`Browse all ${triggerLabel.toLowerCase()}`}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-2 text-[11.5px] font-medium text-ink-2 transition-colors hover:border-rule-2 hover:bg-paper-3 hover:text-ink",
            open && "border-rule-2 bg-paper-3 text-ink",
            className,
          )}
        >
          {isNotesView ? (
            <NotebookPen size={12} className="shrink-0 text-accent-2" />
          ) : isCustomCollection ? (
            <Folder size={12} className="shrink-0 text-accent-2" />
          ) : (
            <Highlighter size={12} className="shrink-0 text-accent-2" />
          )}
          <span className="max-w-[110px] truncate">{triggerLabel}</span>
          {totalCount > 0 && (
            <span className="font-mono text-[10px] tabular-nums text-ink-4">
              {totalCount}
            </span>
          )}
          <ChevronDown size={11} className="shrink-0 text-ink-4" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        sideOffset={6}
        data-testid="workspace-item-switcher-popover"
        className="w-[340px] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-rule-2 bg-paper p-0 shadow-paper-3"
      >
        {/* Search header */}
        <div className="border-b border-rule bg-paper-2/40 p-2.5">
          <div className="relative">
            <Search
              size={13}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-4"
            />
            <input
              autoFocus
              data-testid="workspace-item-switcher-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isNotesView
                  ? "Search all notes & whiteboards…"
                  : isCustomCollection
                    ? `Search in ${triggerLabel}…`
                    : `Search ${triggerLabel.toLowerCase()}…`
              }
              className="h-8 w-full rounded-lg border border-rule bg-paper pl-8 pr-7 text-[12.5px] text-ink outline-none placeholder:text-ink-4 focus:border-rule-2"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Filter pills + Quick New buttons */}
          {(isNotesView || isCustomCollection) && (
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {isNotesView
                  ? (
                      [
                        { id: "all", label: "All" },
                        { id: "starred", label: "Starred" },
                        { id: "whiteboards", label: "Boards" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setNoteFilter(f.id)}
                        className={cn(
                          "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                          noteFilter === f.id
                            ? "bg-ink text-paper"
                            : "text-ink-3 hover:bg-paper-2 hover:text-ink",
                        )}
                      >
                        {f.label}
                      </button>
                    ))
                  : (
                      [
                        { id: "all", label: "All" },
                        { id: "highlights", label: "Highlights" },
                        { id: "notes", label: "Notes" },
                      ] as const
                    ).map((seg) => (
                      <button
                        key={seg.id}
                        type="button"
                        onClick={() => setCollectionSegment(seg.id)}
                        className={cn(
                          "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                          collectionSegment === seg.id
                            ? "bg-ink text-paper"
                            : "text-ink-3 hover:bg-paper-2 hover:text-ink",
                        )}
                      >
                        {seg.label}
                      </button>
                    ))}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => void handleCreateNote("note")}
                  title="Create new note"
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper px-1.5 text-[10.5px] font-medium text-ink-2 transition-colors hover:border-rule-2 hover:bg-paper-2 hover:text-ink disabled:opacity-50"
                >
                  <Plus size={10} /> Note
                </button>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => void handleCreateNote("whiteboard")}
                  title="Create new whiteboard"
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper px-1.5 text-[10.5px] font-medium text-ink-2 transition-colors hover:border-rule-2 hover:bg-paper-2 hover:text-ink disabled:opacity-50"
                >
                  <PenLine size={10} /> Board
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable items list */}
        <div className="max-h-[380px] overflow-y-auto p-1.5">
          {showCollectionHighlights && filteredHighlights.length > 0 && (
            <div className="mb-1">
              {isCustomCollection && (
                <div className="px-2 py-1 font-mono text-[9.5px] uppercase tracking-wider text-ink-4">
                  Highlights ({filteredHighlights.length})
                </div>
              )}
              {filteredHighlights.map((h) => {
                const isActive =
                  selectedHighlightId === h._id &&
                  (!isCustomCollection || lastSelectedKind === "highlight");
                return (
                  <button
                    key={h._id}
                    type="button"
                    data-testid="switcher-highlight-item"
                    onClick={() => handleSelectHighlight(h._id)}
                    className={cn(
                      "flex w-full items-stretch gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                      isActive
                        ? "bg-accent-tint/70 text-ink"
                        : "hover:bg-paper-2",
                    )}
                  >
                    <div
                      className={cn(
                        "w-[3px] shrink-0 rounded-full",
                        COLOR_BAR[h.color] ?? COLOR_BAR.amber,
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-ink-4">
                        <span className="flex min-w-0 items-center gap-1 truncate">
                          {h.sourceType === "youtube" && (
                            <Scissors
                              size={10}
                              className="shrink-0 text-accent"
                            />
                          )}
                          <span className="truncate">{h.title}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[9.5px]">
                          {formatShortDate(h.createdAt)}
                        </span>
                      </div>
                      <p className="m-0 mt-0.5 line-clamp-2 font-display text-[12.5px] leading-snug text-ink">
                        {highlightSnippet(h)}
                      </p>
                      {h.note && (
                        <div className="mt-0.5 flex items-center gap-1 text-[10px] text-ink-4">
                          <StickyNote size={9} />
                          <span className="truncate">{h.note}</span>
                        </div>
                      )}
                    </div>
                    {isActive && (
                      <Check
                        size={13}
                        className="mt-1 shrink-0 text-accent-2"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {showCollectionNotes && filteredNotes.length > 0 && (
            <div>
              {isCustomCollection && (
                <div className="px-2 py-1 font-mono text-[9.5px] uppercase tracking-wider text-ink-4">
                  Notes ({filteredNotes.length})
                </div>
              )}
              {filteredNotes.map((n) => {
                const isActive =
                  selectedNoteId === n._id &&
                  (!isCustomCollection || lastSelectedKind === "note");
                const title =
                  n.title ||
                  (n.type === "whiteboard"
                    ? "Untitled whiteboard"
                    : "Untitled note");
                const preview =
                  n.type === "whiteboard"
                    ? "Whiteboard"
                    : previewFromContent(n.content);
                return (
                  <button
                    key={n._id}
                    type="button"
                    data-testid="switcher-note-item"
                    onClick={() => handleSelectNote(n._id)}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                      isActive
                        ? "bg-accent-tint/70 text-ink"
                        : "hover:bg-paper-2",
                    )}
                  >
                    {n.type === "whiteboard" ? (
                      <PenLine
                        size={13}
                        className="mt-0.5 shrink-0 text-accent-2"
                      />
                    ) : (
                      <FileText
                        size={13}
                        className="mt-0.5 shrink-0 text-ink-4"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1">
                          {n.starred && (
                            <Star
                              size={10}
                              className="shrink-0 fill-accent text-accent"
                            />
                          )}
                          <span className="truncate font-display text-[13px] font-medium text-ink">
                            {title}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[9.5px] text-ink-4">
                          {formatShortDate(
                            notesSort === "updated" ? n.updatedAt : n.createdAt,
                          )}
                        </span>
                      </div>
                      {preview && (
                        <p className="m-0 mt-0.5 truncate text-[11px] text-ink-4">
                          {preview}
                        </p>
                      )}
                    </div>
                    {isActive && (
                      <Check
                        size={13}
                        className="mt-0.5 shrink-0 text-accent-2"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {(!showCollectionHighlights || filteredHighlights.length === 0) &&
            (!showCollectionNotes || filteredNotes.length === 0) && (
              <div className="px-4 py-8 text-center text-xs text-ink-4">
                {needle
                  ? `No matches for “${query}”`
                  : `No items in ${triggerLabel.toLowerCase()} yet.`}
              </div>
            )}
        </div>

        {/* Footer action to view full list (sort / bulk select / full browsing) */}
        <div className="border-t border-rule bg-paper-2/40 p-1.5">
          <button
            type="button"
            data-testid="switcher-view-full-list"
            onClick={handleOpenFullList}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
          >
            <List size={12} />
            <span>Open full {triggerLabel.toLowerCase()} list</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
