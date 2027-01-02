import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BookMarked,
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  FilePlus2,
  Folder,
  Globe,
  Highlighter,
  Home,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  NotebookPen,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { SerializedEditorState } from "lexical";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  defaultSidePanelTabTitle,
  useAppStore,
  type SidePanelTab,
  type SidePanelTarget,
} from "@/store";
import { Editor } from "@/components/editor/editor";
import { BookReader } from "@/components/BookReader";
import { TasksView } from "@/components/TasksView";
import { ReviewView } from "@/components/ReviewView";
import { ArchiveView } from "@/components/ArchiveView";
import { SimpleMarkdown } from "@/components/SimpleMarkdown";
import { Button } from "@/components/ui/button";
import { AutoResizeTextarea } from "@/components/ui/auto-textarea";
import { lexicalJsonFromMarkdown, previewFromContent } from "@/lib/noteContent";
import { friendlyErrorMessage } from "@/lib/errors";
import {
  askLocalAi,
  closeSideBrowser,
  getSideBrowserState,
  hideSideBrowser,
  isDesktopApp,
  navigateSideBrowser,
  openChromeBrowser,
  openExternalUrl,
  openSideBrowser,
  runSideBrowserAction,
  searchOfflineMirror,
  subscribeSideBrowserNewTab,
  subscribeSideBrowserState,
  updateSideBrowserBounds,
  type SideBrowserSnapshot,
} from "@/lib/desktop";
import {
  activeLocalAiBaseUrl,
  buildLocalAiSystemPrompt,
  isLocalAiReady,
  readLocalAiPrefs,
} from "@/lib/localAiStore";
import { cn } from "@/lib/utils";

const Whiteboard = lazy(() => import("@/components/NoteDetail/Whiteboard"));

type PanelNote = {
  _id: Id<"notes">;
  title: string;
  content: string;
  preview?: string;
  type?: "note" | "whiteboard";
  starred?: boolean;
  updatedAt: number;
};

type PanelHighlight = {
  _id: Id<"highlights">;
  title: string;
  text: string;
  note?: string;
  url: string;
  color: string;
  tags: string[];
  collectionId?: Id<"collections">;
  collectionIds?: Id<"collections">[];
  createdAt: number;
};

type PanelBook = {
  _id: Id<"books">;
  title: string;
  author?: string;
  format: "epub" | "txt" | "md";
  chapterCount: number;
  currentChapter: number;
  currentScrollPct: number;
  updatedAt: number;
};

const COLOR_BAR: Record<string, string> = {
  amber: "bg-hl-amber-ink",
  rose: "bg-hl-rose-ink",
  sage: "bg-hl-sage-ink",
  sky: "bg-hl-sky-ink",
  violet: "bg-hl-violet-ink",
};

const COLOR_SWATCH: Record<string, string> = {
  amber: "bg-hl-amber",
  rose: "bg-hl-rose",
  sage: "bg-hl-sage",
  sky: "bg-hl-sky",
  violet: "bg-hl-violet",
};

function parseSerialized(raw: string): SerializedEditorState | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as SerializedEditorState;
  } catch {
    return undefined;
  }
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

let sideAiMsgSeq = 1;
function nextSideAiId(prefix: string): string {
  return `${prefix}-${sideAiMsgSeq++}`;
}

// ─── Embedded Inline Note / Whiteboard Editor ───────────────────────────────

function SidePanelNoteEditor({
  noteId,
  onBack,
}: {
  noteId: Id<"notes">;
  onBack: () => void;
}) {
  const note = useQuery(api.notes.byId, { id: noteId });
  const updateNote = useMutation(api.notes.update);
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const hydratedIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingContentRef = useRef<string | null>(null);
  const pendingTitleRef = useRef<string | null>(null);

  useEffect(() => {
    if (!note || hydratedIdRef.current === note._id) return;
    hydratedIdRef.current = note._id;
    setTitle(note.title);
    pendingContentRef.current = null;
    pendingTitleRef.current = null;
  }, [note]);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const nextTitle = pendingTitleRef.current;
    const nextContent = pendingContentRef.current;
    if (nextTitle === null && nextContent === null) return;
    pendingTitleRef.current = null;
    pendingContentRef.current = null;
    setSaving(true);
    try {
      await updateNote({
        id: noteId,
        ...(nextTitle !== null ? { title: nextTitle } : {}),
        ...(nextContent !== null ? { content: nextContent } : {}),
      });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 1400);
    } catch {
      // Keep local edits intact.
    } finally {
      setSaving(false);
    }
  }, [noteId, updateNote]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      void flushSave();
    };
  }, [flushSave]);

  function scheduleSave(patch: { title?: string; content?: string }) {
    if (patch.title !== undefined) pendingTitleRef.current = patch.title;
    if (patch.content !== undefined) pendingContentRef.current = patch.content;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void flushSave();
    }, 1200);
  }

  if (note === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 size={18} className="animate-spin text-ink-4" />
      </div>
    );
  }
  if (note === null) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-ink-3">This note is no longer available.</p>
        <Button
          variant="outline"
          size="sm"
          onClick={onBack}
          className="text-xs"
        >
          Back to list
        </Button>
      </div>
    );
  }

  const isWhiteboard = note.type === "whiteboard";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
      <div className="flex shrink-0 items-center gap-2 border-b border-rule px-4 py-2.5">
        <button
          type="button"
          onClick={() => {
            void flushSave();
            onBack();
          }}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-ink-3 hover:bg-paper-2 hover:text-ink"
        >
          <ArrowLeft size={13} />
          <span>{isWhiteboard ? "Boards" : "Notes"}</span>
        </button>
        <input
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            scheduleSave({ title: e.target.value });
          }}
          placeholder={isWhiteboard ? "Untitled whiteboard" : "Untitled note"}
          className="min-w-0 flex-1 bg-transparent font-display text-[15px] font-medium text-ink outline-none placeholder:text-ink-4"
        />
        <span className="shrink-0 font-mono text-[10px] text-ink-4">
          {saving ? "Saving…" : savedNotice ? "Saved" : ""}
        </span>
      </div>

      {isWhiteboard ? (
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center text-xs text-ink-4">
                Loading whiteboard…
              </div>
            }
          >
            <Whiteboard
              key={note._id}
              initialContent={note.content}
              onChange={(nextJson) => scheduleSave({ content: nextJson })}
            />
          </Suspense>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          <Editor
            key={note._id}
            editorSerializedState={parseSerialized(note.content)}
            onSerializedChange={(serialized) => {
              scheduleSave({ content: JSON.stringify(serialized) });
            }}
          />
        </div>
      )}
    </div>
  );
}

// ─── Embedded Notes / Whiteboards List Pane ─────────────────────────────────

function SidePanelNotesPane({
  mode,
  selectedNoteId,
  onSelectNote,
}: {
  mode: "notes" | "whiteboards";
  selectedNoteId?: Id<"notes"> | null;
  onSelectNote: (id: Id<"notes"> | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const notesQuery = useQuery(api.notes.list, {
    search: search.trim() || undefined,
  });
  const createNote = useMutation(api.notes.create);

  const items = useMemo(
    () =>
      ((notesQuery ?? []) as PanelNote[]).filter((n) =>
        mode === "whiteboards"
          ? n.type === "whiteboard"
          : n.type !== "whiteboard",
      ),
    [mode, notesQuery],
  );

  if (selectedNoteId) {
    return (
      <SidePanelNoteEditor
        noteId={selectedNoteId}
        onBack={() => onSelectNote(null)}
      />
    );
  }

  async function handleCreate() {
    if (creating) return;
    setCreating(true);
    try {
      const id = await createNote({
        type: mode === "whiteboards" ? "whiteboard" : "note",
      });
      onSelectNote(id);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t create item."));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
      <div className="flex shrink-0 items-center gap-2 border-b border-rule px-4 py-3">
        <div className="relative flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-4"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              mode === "whiteboards" ? "Search whiteboards…" : "Search notes…"
            }
            className="h-8 w-full rounded-lg border border-rule bg-paper-2 pl-8 pr-3 text-xs text-ink outline-none placeholder:text-ink-4 focus:border-rule-2 focus:bg-paper"
          />
        </div>
        <Button
          type="button"
          size="sm"
          disabled={creating}
          onClick={() => void handleCreate()}
          className="h-8 shrink-0 gap-1 bg-ink px-2.5 text-xs text-paper hover:bg-ink-2"
        >
          <Plus size={12} /> New
        </Button>
      </div>

      <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-rule p-8 text-center">
            <p className="font-display text-sm text-ink">
              {mode === "whiteboards" ? "No whiteboards yet" : "No notes yet"}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handleCreate()}
              className="mt-3 h-7 text-xs"
            >
              Create {mode === "whiteboards" ? "whiteboard" : "note"}
            </Button>
          </div>
        ) : (
          items.map((n) => {
            const preview =
              n.type === "whiteboard"
                ? "Excalidraw whiteboard"
                : (n.preview ?? previewFromContent(n.content));
            return (
              <button
                key={n._id}
                type="button"
                onClick={() => onSelectNote(n._id)}
                className="flex w-full items-start gap-2.5 rounded-xl border border-rule/80 bg-paper p-3 text-left transition-colors hover:border-rule-2 hover:bg-paper-2/70"
              >
                {n.type === "whiteboard" ? (
                  <PenLine
                    size={14}
                    className="mt-0.5 shrink-0 text-accent-2"
                  />
                ) : (
                  <NotebookPen
                    size={14}
                    className="mt-0.5 shrink-0 text-accent-2"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-[13.5px] font-medium text-ink">
                    {n.title ||
                      (n.type === "whiteboard"
                        ? "Untitled whiteboard"
                        : "Untitled note")}
                  </div>
                  {preview && (
                    <div className="mt-0.5 line-clamp-2 text-[11.5px] text-ink-4">
                      {preview}
                    </div>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

// ─── Embedded Highlights / Bookmarks Pane ───────────────────────────────────

function SidePanelHighlightsPane({
  initialFilter = "all",
  selectedHighlightId,
  onSelectHighlight,
  onOpenInBrowser,
}: {
  initialFilter?: "all" | "inbox" | "annotated";
  selectedHighlightId?: Id<"highlights"> | null;
  onSelectHighlight: (id: Id<"highlights"> | null) => void;
  onOpenInBrowser?: (url: string) => void;
}) {
  const runningInDesktop = isDesktopApp();
  const [filter, setFilter] = useState<"all" | "inbox" | "annotated">(
    initialFilter,
  );
  const [search, setSearch] = useState("");
  const highlightsQuery = useQuery(api.highlights.list, {
    search: search.trim() || undefined,
  });
  const selected = useQuery(
    api.highlights.byId,
    selectedHighlightId ? { id: selectedHighlightId } : "skip",
  ) as PanelHighlight | null | undefined;
  const setNoteMutation = useMutation(api.highlights.setNote);
  const setColorMutation = useMutation(api.highlights.setColor);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    setNoteDraft(selected?.note ?? "");
  }, [selected?._id, selected?.note]);

  const filtered = useMemo(() => {
    const rawHighlights = (highlightsQuery ?? []) as PanelHighlight[];
    if (filter === "inbox") {
      return rawHighlights.filter(
        (h) =>
          !h.collectionId && (!h.collectionIds || h.collectionIds.length === 0),
      );
    }
    if (filter === "annotated") {
      return rawHighlights.filter((h) => Boolean(h.note?.trim()));
    }
    return rawHighlights;
  }, [filter, highlightsQuery]);

  if (selectedHighlightId) {
    if (selected === undefined) {
      return (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 size={18} className="animate-spin text-ink-4" />
        </div>
      );
    }
    if (selected === null) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm text-ink-3">Highlight not found.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onSelectHighlight(null)}
          >
            Back to highlights
          </Button>
        </div>
      );
    }

    async function handleSaveNote() {
      if (!selected || savingNote) return;
      setSavingNote(true);
      try {
        await setNoteMutation({ id: selected._id, note: noteDraft });
        toast.success("Annotation saved");
      } catch (err) {
        toast.error(friendlyErrorMessage(err, "Couldn’t save note."));
      } finally {
        setSavingNote(false);
      }
    }

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule px-4 py-2.5">
          <button
            type="button"
            onClick={() => onSelectHighlight(null)}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-ink-3 hover:bg-paper-2 hover:text-ink"
          >
            <ArrowLeft size={13} /> Highlights
          </button>
          <div className="flex items-center gap-1.5">
            {runningInDesktop && onOpenInBrowser && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenInBrowser(selected.url)}
                className="h-7 gap-1 text-[11px]"
              >
                <Globe size={11} /> Browser
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void openExternalUrl(selected.url)}
              className="h-7 gap-1 text-[11px]"
            >
              Source <ExternalLink size={11} />
            </Button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div>
            <h3 className="font-display text-lg font-medium leading-snug text-ink">
              {selected.title}
            </h3>
            <p className="mt-0.5 font-mono text-[11px] text-ink-4">
              {hostnameOf(selected.url)} ·{" "}
              {new Date(selected.createdAt).toLocaleDateString()}
            </p>
          </div>

          <blockquote className="relative rounded-xl border border-rule bg-paper-2/60 p-4 pl-5 font-quote text-[16px] leading-relaxed text-ink">
            <span
              className={cn(
                "absolute inset-y-3 left-2.5 w-[3px] rounded-full",
                COLOR_BAR[selected.color] ?? COLOR_BAR.amber,
              )}
            />
            “{selected.text}”
          </blockquote>

          {/* Color picker */}
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
              Color
            </span>
            {(["amber", "rose", "sage", "sky", "violet"] as const).map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Set color ${c}`}
                onClick={() =>
                  void setColorMutation({ id: selected._id, color: c })
                }
                className={cn(
                  "h-5 w-5 rounded-full border transition-transform hover:scale-110",
                  COLOR_SWATCH[c],
                  selected.color === c
                    ? "border-ink ring-2 ring-accent/40"
                    : "border-rule",
                )}
              />
            ))}
          </div>

          {selected.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {selected.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-rule bg-paper-2 px-2 py-0.5 font-mono text-[10.5px] text-ink-3"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {/* Editable annotation */}
          <div className="space-y-2">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-ink-4">
              Margin annotation
            </label>
            <AutoResizeTextarea
              rows={3}
              submitOnEnter={false}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Write your thoughts on this passage…"
              className="w-full rounded-xl border border-rule bg-paper-2/50 p-3 text-sm text-ink focus:border-rule-2 focus:bg-paper"
            />
            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                disabled={savingNote || noteDraft === (selected.note ?? "")}
                onClick={() => void handleSaveNote()}
                className="h-8 bg-ink px-3 text-xs text-paper hover:bg-ink-2"
              >
                {savingNote ? "Saving…" : "Save note"}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
      <div className="shrink-0 space-y-2.5 border-b border-rule px-4 py-3">
        <div className="relative">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-4"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search highlights & bookmarks…"
            className="h-8 w-full rounded-lg border border-rule bg-paper-2 pl-8 pr-3 text-xs text-ink outline-none placeholder:text-ink-4 focus:border-rule-2 focus:bg-paper"
          />
        </div>
        <div className="inline-flex rounded-lg border border-rule bg-paper-2 p-0.5 text-[11px]">
          {(
            [
              { id: "all", label: "All" },
              { id: "inbox", label: "Inbox" },
              { id: "annotated", label: "Annotated" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={cn(
                "rounded-md px-2.5 py-1 font-medium transition-colors",
                filter === tab.id
                  ? "bg-paper text-ink shadow-sm"
                  : "text-ink-3 hover:text-ink",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-rule p-8 text-center text-xs text-ink-4">
            No highlights found.
          </div>
        ) : (
          filtered.map((h) => (
            <button
              key={h._id}
              type="button"
              onClick={() => onSelectHighlight(h._id)}
              className="flex w-full items-stretch gap-3 rounded-xl border border-rule/80 bg-paper p-3 text-left transition-colors hover:border-rule-2 hover:bg-paper-2/70"
            >
              <div
                className={cn(
                  "w-[3px] shrink-0 rounded-full",
                  COLOR_BAR[h.color] ?? COLOR_BAR.amber,
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] text-ink-4">
                  {h.title} · {hostnameOf(h.url)}
                </div>
                <div className="mt-0.5 line-clamp-3 font-quote text-[13.5px] leading-snug text-ink">
                  {h.text}
                </div>
                {h.note && (
                  <div className="mt-1 line-clamp-1 text-[11px] text-ink-3">
                    Note: {h.note}
                  </div>
                )}
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

// ─── Embedded Books Pane ────────────────────────────────────────────────────

function SidePanelBooksPane({
  selectedBookId,
  onSelectBook,
}: {
  selectedBookId?: Id<"books"> | null;
  onSelectBook: (id: Id<"books"> | null) => void;
}) {
  const books = (useQuery(api.books.list) ?? []) as PanelBook[];

  if (selectedBookId) {
    return (
      <BookReader bookId={selectedBookId} onBack={() => onSelectBook(null)} />
    );
  }

  return (
    <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
      {books.length === 0 ? (
        <div className="rounded-xl border border-dashed border-rule p-8 text-center">
          <BookMarked size={22} className="mx-auto mb-2 text-ink-4" />
          <p className="font-display text-sm text-ink">No books uploaded yet</p>
          <p className="mt-1 text-xs text-ink-4">
            Upload an EPUB, TXT, or Markdown book in the Books tab to read
            side-by-side here.
          </p>
        </div>
      ) : (
        books.map((b) => {
          const pct = Math.min(
            100,
            Math.round(
              ((b.currentChapter + b.currentScrollPct) /
                Math.max(1, b.chapterCount)) *
                100,
            ),
          );
          return (
            <button
              key={b._id}
              type="button"
              onClick={() => onSelectBook(b._id)}
              className="flex w-full items-center gap-3 rounded-xl border border-rule bg-paper p-3 text-left transition-colors hover:border-rule-2 hover:bg-paper-2/70"
            >
              <div className="flex h-10 w-8 shrink-0 items-center justify-center rounded-md border border-rule bg-paper-2 text-accent-2">
                <BookMarked size={15} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-[14px] font-medium text-ink">
                  {b.title}
                </div>
                <div className="mt-0.5 flex items-center gap-2 font-mono text-[10.5px] text-ink-4">
                  {b.author && <span className="truncate">{b.author}</span>}
                  <span>·</span>
                  <span>{pct}% read</span>
                </div>
              </div>
              <ArrowUpRight size={14} className="shrink-0 text-ink-4" />
            </button>
          );
        })
      )}
    </div>
  );
}

// ─── Embedded Ask Marginalia AI Pane ────────────────────────────────────────

function SidePanelAiPane({
  onOpenNote,
}: {
  onOpenNote: (id: Id<"notes">) => void;
}) {
  const aiConfig = useQuery(api.settings.getAiConfig);
  const askLibrary = useAction(api.ai.askLibrary);
  const createNote = useMutation(api.notes.create);
  const openSettings = useAppStore((s) => s.openSettings);

  const [messages, setMessages] = useState<
    Array<{
      id: string;
      role: "user" | "assistant";
      content: string;
      model?: string;
    }>
  >([]);
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const localPrefs = readLocalAiPrefs();
  const useLocal = isDesktopApp() && isLocalAiReady(localPrefs);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  async function handleSend(textOverride?: string) {
    const clean = (textOverride ?? prompt).trim();
    if (!clean || loading) return;
    setPrompt("");
    const userMsg = {
      id: nextSideAiId("u"),
      role: "user" as const,
      content: clean,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setLoading(true);
    try {
      let answerText = "";
      let modelLabel = "";
      if (useLocal) {
        const mirrorHits = await searchOfflineMirror(clean, 8).catch(() => []);
        const { systemPrompt } = buildLocalAiSystemPrompt({ mirrorHits });
        const res = await askLocalAi({
          provider: localPrefs.provider,
          baseUrl: activeLocalAiBaseUrl(localPrefs),
          model: localPrefs.model,
          systemPrompt,
          messages: nextHistory.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        });
        answerText = res.answer;
        modelLabel = `${res.provider === "ollama" ? "Ollama" : "LM Studio"} · ${res.model}`;
      } else {
        const res = await askLibrary({
          prompt: clean,
          history: messages.map((m) => ({ role: m.role, content: m.content })),
        });
        answerText = res.answer;
        modelLabel = res.model;
      }
      setMessages((prev) => [
        ...prev,
        {
          id: nextSideAiId("a"),
          role: "assistant",
          content: answerText,
          model: modelLabel,
        },
      ]);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t get an AI response."));
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveAsNote(content: string) {
    try {
      const id = await createNote({
        title: "AI Synthesis",
        content: lexicalJsonFromMarkdown(content),
        type: "note",
      });
      toast.success("Saved as note");
      onOpenNote(id);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t save note."));
    }
  }

  const aiReady = Boolean(useLocal || aiConfig?.hasKey || aiConfig?.provider);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="space-y-4 py-6 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-accent-tint text-accent-2">
              <Sparkles size={18} />
            </div>
            <div>
              <h3 className="font-display text-base font-medium text-ink">
                Ask Marginalia
              </h3>
              <p className="mx-auto mt-1 max-w-xs text-xs text-ink-4">
                Query your highlights, notes, and books side-by-side while you
                write or read.
              </p>
            </div>
            {!aiReady && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openSettings("ai")}
                className="h-7 text-xs"
              >
                Configure AI in Settings
              </Button>
            )}
            <div className="mx-auto grid max-w-sm grid-cols-1 gap-1.5 text-left">
              {[
                "Summarize my recent highlights with key takeaways.",
                "What recurring themes connect my notes and highlights?",
                "Extract concrete action items from my library.",
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSend(q)}
                  className="rounded-xl border border-rule bg-paper-2/60 px-3 py-2 text-xs text-ink-2 transition-colors hover:border-rule-2 hover:bg-paper-2"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                "rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed",
                m.role === "user"
                  ? "ml-6 bg-paper-2 text-ink"
                  : "border border-rule bg-paper text-ink",
              )}
            >
              {m.role === "assistant" ? (
                <>
                  <SimpleMarkdown content={m.content} />
                  <div className="mt-2.5 flex items-center gap-2 border-t border-rule/60 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(m.content);
                        setCopiedId(m.id);
                        window.setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-ink-4 hover:text-ink"
                    >
                      {copiedId === m.id ? (
                        <Check size={11} />
                      ) : (
                        <Copy size={11} />
                      )}
                      {copiedId === m.id ? "Copied" : "Copy"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveAsNote(m.content)}
                      className="inline-flex items-center gap-1 text-[11px] text-ink-4 hover:text-ink"
                    >
                      <FilePlus2 size={11} /> Save note
                    </button>
                    {m.model && (
                      <span className="ml-auto font-mono text-[9.5px] text-ink-4">
                        {m.model}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <p className="m-0 whitespace-pre-wrap">{m.content}</p>
              )}
            </div>
          ))
        )}
        {loading && (
          <div className="flex items-center gap-2 text-xs text-ink-4">
            <Loader2 size={13} className="animate-spin text-accent-2" />
            Thinking across your library…
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="shrink-0 border-t border-rule bg-paper-2/40 p-3">
        <div className="flex items-end gap-2 rounded-xl border border-rule bg-paper px-3 py-2">
          <AutoResizeTextarea
            rows={1}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onSubmitKey={() => void handleSend()}
            placeholder="Ask anything about your notes & highlights…"
            className="flex-1 bg-transparent text-[13px] text-ink"
          />
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              title="Clear thread"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-4 hover:bg-paper-2 hover:text-ink"
            >
              <RotateCcw size={12} />
            </button>
          )}
          <button
            type="button"
            disabled={!prompt.trim() || loading}
            onClick={() => void handleSend()}
            aria-label="Send message"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-ink text-paper transition-opacity disabled:opacity-35"
          >
            <ArrowUp size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Embedded Native Chromium Browser Pane (Windows Desktop Only) ──────────

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  return !(
    a.right <= b.left ||
    a.left >= b.right ||
    a.bottom <= b.top ||
    a.top >= b.bottom
  );
}

function SidePanelBrowserPane({
  tabId,
  initialUrl,
  onMetaChange,
}: {
  tabId: string;
  initialUrl?: string;
  onMetaChange: (patch: { title?: string; loading?: boolean }) => void;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const openedRef = useRef(false);
  const openingRef = useRef(false);
  const lastInitialUrlRef = useRef<string | undefined>(undefined);
  const rafRef = useRef<number | null>(null);
  const onMetaChangeRef = useRef(onMetaChange);
  useEffect(() => {
    onMetaChangeRef.current = onMetaChange;
  }, [onMetaChange]);

  const storeModalOpen = useAppStore(
    (s) =>
      s.commandPaletteOpen ||
      s.settingsModalOpen ||
      s.aiDialogOpen ||
      s.pricingModalOpen ||
      s.featureAtlasOpen ||
      s.onboardingOpen ||
      s.connectExtensionModalOpen ||
      s.installDesktopModalOpen,
  );
  const sidePanelFullscreen = useAppStore((s) => s.sidePanelFullscreen);
  const sidePanelRatio = useAppStore((s) => s.sidePanelRatio);

  const createTodo = useMutation(api.todos.create);

  const [snapshot, setSnapshot] = useState<SideBrowserSnapshot>({
    tabId,
    url: initialUrl || "https://www.google.com",
    title: "Browser",
    loading: true,
    visible: false,
  });
  const [addressText, setAddressText] = useState(
    initialUrl || "https://www.google.com",
  );
  const [addressFocused, setAddressFocused] = useState(false);
  const [domOverlayBlocking, setDomOverlayBlocking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isObstructed = storeModalOpen || domOverlayBlocking;

  // Keep address bar synced with live browser navigation when not actively typing.
  useEffect(() => {
    if (!addressFocused && snapshot.url) {
      setAddressText(snapshot.url);
    }
  }, [addressFocused, snapshot.url]);

  // Subscribe to this tab's native child webview navigation / title / load events.
  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void getSideBrowserState(tabId).then((existing) => {
      if (active && existing && existing.url) {
        setSnapshot(existing);
        onMetaChangeRef.current({
          title: existing.title || hostnameOf(existing.url),
          loading: existing.loading,
        });
      }
    });
    void subscribeSideBrowserState((next) => {
      if (!active || next.tabId !== tabId) return;
      setSnapshot(next);
      onMetaChangeRef.current({
        title:
          next.title && next.title !== "Browser" && next.title !== "New Tab"
            ? next.title
            : hostnameOf(next.url),
        loading: next.loading,
      });
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [tabId]);

  // Detect any Radix modal/dialog or overlapping popover so the native child
  // WebView2 never renders above an interactive overlay.
  useEffect(() => {
    if (!isDesktopApp()) return;
    const checkOverlays = () => {
      const hasDialog = Boolean(
        document.querySelector(
          '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
        ),
      );
      if (hasDialog) {
        setDomOverlayBlocking(true);
        return;
      }
      const host = viewportRef.current;
      if (!host) {
        setDomOverlayBlocking(false);
        return;
      }
      const hostRect = host.getBoundingClientRect();
      const poppers = document.querySelectorAll<HTMLElement>(
        "[data-radix-popper-content-wrapper]",
      );
      let overlap = false;
      poppers.forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && rectsOverlap(hostRect, rect)) {
          overlap = true;
        }
      });
      setDomOverlayBlocking(overlap);
    };

    checkOverlays();
    const observer = new MutationObserver(checkOverlays);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-state", "style", "class"],
    });
    return () => observer.disconnect();
  }, []);

  const syncBounds = useCallback(
    (forceUrl?: string) => {
      if (!isDesktopApp()) return;
      const host = viewportRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const visible = !isObstructed && rect.width >= 20 && rect.height >= 20;

      if (!openedRef.current) {
        if (!visible || openingRef.current) return;
        openingRef.current = true;
        setErrorMsg(null);
        void openSideBrowser(
          tabId,
          {
            x: rect.left,
            y: rect.top,
            width: rect.width,
            height: rect.height,
          },
          forceUrl,
        )
          .then((snap) => {
            openedRef.current = true;
            lastInitialUrlRef.current = forceUrl;
            setSnapshot(snap);
            onMetaChangeRef.current({
              title:
                snap.title && snap.title !== "Browser"
                  ? snap.title
                  : hostnameOf(snap.url),
              loading: snap.loading,
            });
          })
          .catch((err) => {
            setErrorMsg(
              friendlyErrorMessage(err, "Could not open embedded browser."),
            );
          })
          .finally(() => {
            openingRef.current = false;
          });
        return;
      }

      if (forceUrl && forceUrl !== lastInitialUrlRef.current) {
        lastInitialUrlRef.current = forceUrl;
        void navigateSideBrowser(tabId, forceUrl)
          .then((snap) => setSnapshot(snap))
          .catch((err) =>
            toast.error(friendlyErrorMessage(err, "Could not open URL.")),
          );
      }

      void updateSideBrowserBounds(tabId, {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        visible,
      }).catch(() => {});
    },
    [isObstructed, tabId],
  );

  // Sync on mount, resize, divider drag, fullscreen toggle, and overlay changes.
  useEffect(() => {
    if (!isDesktopApp()) return;
    const scheduleSync = () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        syncBounds(initialUrl);
      });
    };

    scheduleSync();
    const host = viewportRef.current;
    const ro =
      typeof ResizeObserver !== "undefined" && host
        ? new ResizeObserver(scheduleSync)
        : null;
    if (ro && host) ro.observe(host);
    window.addEventListener("resize", scheduleSync);

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      ro?.disconnect();
      window.removeEventListener("resize", scheduleSync);
    };
  }, [initialUrl, sidePanelFullscreen, sidePanelRatio, syncBounds]);

  // Hide (do NOT destroy) this tab's native child webview when switching away
  // so coming back resumes the exact live page without reloading.
  useEffect(() => {
    return () => {
      void hideSideBrowser(tabId);
    };
  }, [tabId]);

  function handleNavigateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const target = addressText.trim();
    if (!target) return;
    addressInputRef.current?.blur();
    if (!openedRef.current) {
      syncBounds(target);
      return;
    }
    void navigateSideBrowser(tabId, target)
      .then((snap) => {
        setSnapshot(snap);
        setAddressText(snap.url);
      })
      .catch((err) => {
        toast.error(friendlyErrorMessage(err, "Could not open address."));
      });
  }

  async function handleSavePageToTasks() {
    const url = snapshot.url?.trim();
    if (!url) return;
    const title = snapshot.title?.trim() || hostnameOf(url);
    try {
      await createTodo({
        text: `Read: ${title}`,
        link: url,
        linkTitle: title,
      });
      toast.success("Saved page to Tasks");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save page to Tasks."));
    }
  }

  return (
    <div
      data-testid="side-panel-browser-pane"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper"
    >
      {/* Compact Browser Navigation & Address Strip */}
      <div className="flex shrink-0 items-center gap-1 border-b border-rule bg-paper-2/50 px-2.5 py-1.5">
        <button
          type="button"
          onClick={() => void runSideBrowserAction(tabId, "back")}
          title="Back"
          aria-label="Browser back"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <ArrowLeft size={13} />
        </button>
        <button
          type="button"
          onClick={() => void runSideBrowserAction(tabId, "forward")}
          title="Forward"
          aria-label="Browser forward"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <ArrowRight size={13} />
        </button>
        <button
          type="button"
          onClick={() =>
            void runSideBrowserAction(
              tabId,
              snapshot.loading ? "stop" : "reload",
            )
          }
          title={snapshot.loading ? "Stop loading" : "Reload page"}
          aria-label={snapshot.loading ? "Stop loading" : "Reload page"}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
        >
          {snapshot.loading ? <X size={13} /> : <RefreshCw size={12.5} />}
        </button>
        <button
          type="button"
          onClick={() =>
            void navigateSideBrowser(tabId, "https://www.google.com").catch(
              () => {},
            )
          }
          title="Google Home"
          aria-label="Browser home"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <Home size={12.5} />
        </button>

        <form
          onSubmit={handleNavigateSubmit}
          className="relative min-w-0 flex-1"
        >
          <Globe
            size={12}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-4"
          />
          <input
            ref={addressInputRef}
            data-testid="side-browser-url-input"
            value={addressText}
            onChange={(e) => setAddressText(e.target.value)}
            onFocus={(e) => {
              setAddressFocused(true);
              e.currentTarget.select();
            }}
            onBlur={() => setAddressFocused(false)}
            placeholder="Search Google or enter a web address…"
            className="h-7 w-full rounded-lg border border-rule bg-paper pl-7 pr-7 text-[12px] text-ink outline-none transition-colors placeholder:text-ink-4 focus:border-rule-2"
          />
          {snapshot.loading && (
            <Loader2
              size={11}
              className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 animate-spin text-accent-2"
            />
          )}
        </form>

        <button
          type="button"
          onClick={() => void handleSavePageToTasks()}
          title="Save page link to Tasks"
          aria-label="Save page link to Tasks"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <CheckSquare size={12.5} />
        </button>
        <button
          type="button"
          onClick={() =>
            void openChromeBrowser({ url: snapshot.url }).catch(() => {
              void openExternalUrl(snapshot.url);
            })
          }
          title="Open current page in Google Chrome"
          aria-label="Open in Google Chrome"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
        >
          <ExternalLink size={12.5} />
        </button>
      </div>

      {/* Native Chromium WebView2 viewport slot */}
      <div
        ref={viewportRef}
        data-testid="side-browser-viewport"
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-paper"
      >
        {errorMsg ? (
          <div className="max-w-xs space-y-3 p-6 text-center">
            <p className="font-display text-sm text-ink">{errorMsg}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                openedRef.current = false;
                syncBounds(addressText);
              }}
              className="h-8 text-xs"
            >
              Retry
            </Button>
          </div>
        ) : isObstructed ? (
          <div className="space-y-1.5 px-6 text-center">
            <Globe size={20} className="mx-auto text-ink-4" />
            <p className="m-0 font-display text-sm text-ink-2">
              {snapshot.title || "Browser"}
            </p>
            <p className="m-0 text-xs text-ink-4">
              Paused while dialog is open
            </p>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-ink-4">
            <Loader2 size={14} className="animate-spin text-accent-2" />
            <span>Loading embedded browser…</span>
          </div>
        )}
      </div>
    </div>
  );
}

function tabIconFor(target: SidePanelTarget) {
  switch (target.kind) {
    case "browser":
      return Globe;
    case "notes":
      return NotebookPen;
    case "whiteboards":
      return PenLine;
    case "highlights":
      return Highlighter;
    case "books":
      return BookMarked;
    case "tasks":
      return CheckSquare;
    case "review":
      return Sparkles;
    case "ai":
      return Sparkles;
    case "archive":
      return Archive;
    default:
      return LayoutGrid;
  }
}

// ─── Main Split Side Panel Component ────────────────────────────────────────

export function SplitSidePanel() {
  const runningInDesktop = isDesktopApp();
  const {
    sidePanelTabs,
    activeSidePanelTabId,
    sidePanelFullscreen,
    setSidePanelOpen,
    toggleSidePanelFullscreen,
    addSidePanelTab,
    closeSidePanelTab,
    setActiveSidePanelTab,
    updateSidePanelTabTarget,
    updateSidePanelTabMeta,
  } = useAppStore();

  const activeTab: SidePanelTab = useMemo(
    () =>
      sidePanelTabs.find((t) => t.id === activeSidePanelTabId) ??
      sidePanelTabs[0] ?? {
        id: "t1",
        target: { kind: "home" },
      },
    [activeSidePanelTabId, sidePanelTabs],
  );
  const sidePanelTarget = activeTab.target;

  const setActiveTarget = useCallback(
    (target: SidePanelTarget, title?: string) => {
      updateSidePanelTabTarget(activeTab.id, target, title);
    },
    [activeTab.id, updateSidePanelTabTarget],
  );

  // Open `target="_blank"` links from any embedded browser tab in a new side-panel tab.
  useEffect(() => {
    if (!runningInDesktop) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void subscribeSideBrowserNewTab(({ url }) => {
      if (!active || !url) return;
      addSidePanelTab({ kind: "browser", url }, { activate: true });
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [addSidePanelTab, runningInDesktop]);

  function handleCloseTab(tab: SidePanelTab) {
    if (runningInDesktop && tab.target.kind === "browser") {
      void closeSideBrowser(tab.id);
    }
    closeSidePanelTab(tab.id);
  }

  function handleOpenTarget(
    target: SidePanelTarget,
    opts?: { newTab?: boolean; title?: string },
  ) {
    if (opts?.newTab) {
      addSidePanelTab(target, { title: opts.title, activate: true });
      return;
    }
    setActiveTarget(target, opts?.title);
  }

  const [query, setQuery] = useState("");
  const [browserUrlDraft, setBrowserUrlDraft] = useState("");

  const rawNotesQuery = useQuery(
    api.notes.list,
    sidePanelTarget.kind === "home" ? {} : "skip",
  );
  const rawHighlightsQuery = useQuery(
    api.highlights.list,
    sidePanelTarget.kind === "home" ? {} : "skip",
  );
  const rawBooksQuery = useQuery(
    api.books.list,
    sidePanelTarget.kind === "home" ? {} : "skip",
  );
  const notes = useMemo(
    () => (rawNotesQuery ?? []) as PanelNote[],
    [rawNotesQuery],
  );
  const highlights = useMemo(
    () => (rawHighlightsQuery ?? []) as PanelHighlight[],
    [rawHighlightsQuery],
  );
  const books = useMemo(
    () => (rawBooksQuery ?? []) as PanelBook[],
    [rawBooksQuery],
  );
  const todos = useQuery(
    api.todos.list,
    sidePanelTarget.kind === "home" ? {} : "skip",
  );
  const collections = useQuery(
    api.collections.list,
    sidePanelTarget.kind === "home" ? {} : "skip",
  );

  function openEmbeddedBrowser(url?: string, newTab = false) {
    handleOpenTarget(
      {
        kind: "browser",
        ...(url?.trim() ? { url: url.trim() } : {}),
      },
      { newTab },
    );
  }

  const needle = query.trim().toLowerCase();
  const textNotes = useMemo(
    () => notes.filter((n) => n.type !== "whiteboard"),
    [notes],
  );
  const whiteboards = useMemo(
    () => notes.filter((n) => n.type === "whiteboard"),
    [notes],
  );
  const openTaskCount = useMemo(
    () => (todos ?? []).filter((t) => !t.done).length,
    [todos],
  );

  const panelTiles = useMemo(
    () =>
      [
        ...(runningInDesktop
          ? [
              {
                id: "browser",
                label: "Browser",
                subtitle: "Embedded web",
                icon: Globe,
                target: { kind: "browser" } as SidePanelTarget,
              },
            ]
          : []),
        {
          id: "notes",
          label: "Notes",
          subtitle: `${textNotes.length} notes`,
          icon: NotebookPen,
          target: { kind: "notes" } as SidePanelTarget,
        },
        {
          id: "whiteboards",
          label: "Whiteboards",
          subtitle: `${whiteboards.length} boards`,
          icon: PenLine,
          target: { kind: "whiteboards" } as SidePanelTarget,
        },
        {
          id: "highlights",
          label: "Highlights",
          subtitle: `${highlights.length} saved`,
          icon: Highlighter,
          target: { kind: "highlights", filter: "all" } as SidePanelTarget,
        },
        {
          id: "books",
          label: "Books",
          subtitle: `${books.length} books`,
          icon: BookMarked,
          target: { kind: "books" } as SidePanelTarget,
        },
        {
          id: "tasks",
          label: "Tasks & Reminders",
          subtitle: `${openTaskCount} open`,
          icon: CheckSquare,
          target: { kind: "tasks", tab: "tasks" } as SidePanelTarget,
        },
        {
          id: "review",
          label: "Daily Review",
          subtitle: "Anki & passages",
          icon: Sparkles,
          target: { kind: "review", tab: "anki" } as SidePanelTarget,
        },
        {
          id: "ai",
          label: "Ask Marginalia",
          subtitle: "Side-by-side AI",
          icon: Sparkles,
          target: { kind: "ai" } as SidePanelTarget,
        },
        {
          id: "archive",
          label: "Archive",
          subtitle: "Deleted items",
          icon: Archive,
          target: { kind: "archive" } as SidePanelTarget,
        },
      ].filter(
        (tile) =>
          !needle ||
          tile.label.toLowerCase().includes(needle) ||
          tile.subtitle.toLowerCase().includes(needle),
      ),
    [
      books.length,
      highlights.length,
      needle,
      openTaskCount,
      runningInDesktop,
      textNotes.length,
      whiteboards.length,
    ],
  );

  const matchedNotes = useMemo(() => {
    const sorted = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!needle) return sorted.slice(0, 4);
    return sorted
      .filter(
        (n) =>
          (n.title || "").toLowerCase().includes(needle) ||
          (n.preview ?? "").toLowerCase().includes(needle),
      )
      .slice(0, 6);
  }, [needle, notes]);

  const matchedHighlights = useMemo(() => {
    if (!needle) return highlights.slice(0, 4);
    return highlights
      .filter(
        (h) =>
          h.text.toLowerCase().includes(needle) ||
          h.title.toLowerCase().includes(needle) ||
          (h.note ?? "").toLowerCase().includes(needle),
      )
      .slice(0, 6);
  }, [highlights, needle]);

  const matchedBooks = useMemo(() => {
    if (!needle) return books.slice(0, 3);
    return books
      .filter(
        (b) =>
          b.title.toLowerCase().includes(needle) ||
          (b.author ?? "").toLowerCase().includes(needle),
      )
      .slice(0, 4);
  }, [books, needle]);

  const matchedCollections = useMemo(() => {
    if (!needle) return [];
    return (collections ?? []).filter((c) =>
      c.name.toLowerCase().includes(needle),
    );
  }, [collections, needle]);

  const headerTitle =
    sidePanelTarget.kind === "home"
      ? "Side Panel"
      : sidePanelTarget.kind === "browser"
        ? "Browser"
        : sidePanelTarget.kind === "notes"
          ? "Notes"
          : sidePanelTarget.kind === "whiteboards"
            ? "Whiteboards"
            : sidePanelTarget.kind === "highlights"
              ? "Highlights"
              : sidePanelTarget.kind === "books"
                ? "Books"
                : sidePanelTarget.kind === "tasks"
                  ? "Tasks & Reminders"
                  : sidePanelTarget.kind === "review"
                    ? "Daily Review"
                    : sidePanelTarget.kind === "ai"
                      ? "Ask Marginalia"
                      : "Archive";

  return (
    <section
      aria-label="Split side panel"
      data-testid="split-side-panel"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper"
    >
      {/* Browser-Style Multi-Tab Bar */}
      <div className="flex h-10 shrink-0 items-end justify-between gap-1 border-b border-rule bg-paper-2/70 px-1.5 pt-1">
        <div
          role="tablist"
          aria-label="Side panel tabs"
          className="noscroll flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto"
        >
          {sidePanelTabs.map((tab) => {
            const isActive = tab.id === activeTab.id;
            const Icon = tabIconFor(tab.target);
            const label = tab.title || defaultSidePanelTabTitle(tab.target);
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                data-testid={`side-panel-tab-${tab.id}`}
                onAuxClick={(e) => {
                  if (e.button === 1 && sidePanelTabs.length > 1) {
                    e.preventDefault();
                    handleCloseTab(tab);
                  }
                }}
                onClick={() => setActiveSidePanelTab(tab.id)}
                title={label}
                className={cn(
                  "group relative flex h-[31px] max-w-[168px] min-w-[84px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg border border-b-0 px-2.5 text-[11.5px] transition-colors",
                  isActive
                    ? "border-rule bg-paper font-medium text-ink shadow-[0_-1px_3px_rgba(30,18,8,0.04)]"
                    : "border-transparent bg-transparent text-ink-3 hover:bg-paper-3/60 hover:text-ink",
                )}
              >
                {tab.loading && tab.target.kind === "browser" ? (
                  <Loader2
                    size={12}
                    className="shrink-0 animate-spin text-accent-2"
                  />
                ) : (
                  <Icon
                    size={12}
                    className={cn(
                      "shrink-0",
                      isActive ? "text-accent-2" : "text-ink-4",
                    )}
                  />
                )}
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {sidePanelTabs.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Close ${label} tab`}
                    data-testid={`side-panel-tab-close-${tab.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseTab(tab);
                    }}
                    className={cn(
                      "flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-4 transition-opacity hover:bg-paper-3 hover:text-ink",
                      isActive
                        ? "opacity-75 hover:opacity-100"
                        : "opacity-0 group-hover:opacity-80",
                    )}
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => addSidePanelTab({ kind: "home" })}
            data-testid="side-panel-new-tab-button"
            title="New tab"
            aria-label="Open new side panel tab"
            className="mb-0.5 ml-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            <Plus size={13.5} />
          </button>
        </div>

        <div className="mb-1 flex shrink-0 items-center gap-0.5 pl-1">
          <button
            type="button"
            onClick={toggleSidePanelFullscreen}
            data-testid="side-panel-fullscreen-button"
            aria-label={
              sidePanelFullscreen
                ? "Restore split screen"
                : "Expand side panel to full workspace"
            }
            title={
              sidePanelFullscreen
                ? "Restore split screen"
                : "Full-screen side panel"
            }
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md transition-colors",
              sidePanelFullscreen
                ? "bg-accent-tint text-accent-2"
                : "text-ink-3 hover:bg-paper-3 hover:text-ink",
            )}
          >
            {sidePanelFullscreen ? (
              <Minimize2 size={13} />
            ) : (
              <Maximize2 size={13} />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSidePanelOpen(false)}
            data-testid="side-panel-close-button"
            aria-label="Close side panel"
            title="Close side panel (Ctrl+\\)"
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Compact section header for non-home, non-browser tabs so users can jump back to Panels */}
      {sidePanelTarget.kind !== "home" &&
        sidePanelTarget.kind !== "browser" && (
          <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-rule/80 bg-paper px-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTarget({ kind: "home" })}
                data-testid="side-panel-home-button"
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
              >
                <Home size={11} />
                <span>Panels</span>
              </button>
              <span className="truncate font-display text-[12.5px] font-medium text-ink">
                · {headerTitle}
              </span>
            </div>
          </div>
        )}

      {/* Body */}
      {sidePanelTarget.kind === "home" ? (
        <div className="flex-1 space-y-6 overflow-y-auto p-4 sm:p-5">
          {/* Search Bar */}
          <div className="relative">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-4"
            />
            <input
              autoFocus
              data-testid="side-panel-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search panels, notes, highlights, books…"
              className="h-9 w-full rounded-xl border border-rule bg-paper-2/70 pl-9 pr-8 text-[13px] text-ink outline-none transition-colors placeholder:text-ink-4 focus:border-rule-2 focus:bg-paper"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Windows Desktop ONLY: Embedded Chromium Browser right inside the Side Panel */}
          {runningInDesktop &&
            (!needle ||
              "chrome browser web google internet".includes(needle)) && (
              <section className="space-y-2">
                <div className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-4">
                  Embedded Browser
                </div>
                <div className="rounded-xl border border-rule bg-paper-2/60 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rule bg-paper text-accent-2 shadow-paper-1">
                        <Globe size={16} />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-ink">
                          Web Browser
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-ink-4">
                          Opens directly inside this side panel
                        </div>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      data-testid="side-panel-browser-button"
                      onClick={() => openEmbeddedBrowser()}
                      className="h-8 shrink-0 gap-1.5 rounded-lg bg-ink px-3 text-xs text-paper hover:bg-ink-2"
                    >
                      <Globe size={12} />
                      Open
                    </Button>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      openEmbeddedBrowser(browserUrlDraft);
                      setBrowserUrlDraft("");
                    }}
                    className="mt-2.5 flex items-center gap-1.5 border-t border-rule/60 pt-2.5"
                  >
                    <input
                      value={browserUrlDraft}
                      onChange={(e) => setBrowserUrlDraft(e.target.value)}
                      placeholder="Enter a URL or search Google…"
                      className="h-7 min-w-0 flex-1 rounded-lg border border-rule bg-paper px-2.5 text-[11.5px] text-ink outline-none placeholder:text-ink-4 focus:border-rule-2"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0 px-2.5 text-[11px]"
                    >
                      Go
                    </Button>
                  </form>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {[
                      { label: "Google", url: "https://www.google.com" },
                      { label: "YouTube", url: "https://www.youtube.com" },
                      { label: "Wikipedia", url: "https://en.wikipedia.org" },
                      { label: "GitHub", url: "https://github.com" },
                    ].map((site) => (
                      <button
                        key={site.label}
                        type="button"
                        onClick={() => openEmbeddedBrowser(site.url)}
                        className="rounded-md border border-rule bg-paper px-2 py-0.5 text-[11px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
                      >
                        {site.label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            )}

          {/* Panel Launcher Grid */}
          {panelTiles.length > 0 && (
            <section className="space-y-2">
              <div className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-4">
                Panels
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(138px,1fr))] gap-2">
                {panelTiles.map((tile) => {
                  const Icon = tile.icon;
                  return (
                    <button
                      key={tile.id}
                      type="button"
                      data-testid={`side-panel-tile-${tile.id}`}
                      onClick={(e) =>
                        handleOpenTarget(tile.target, {
                          newTab: e.ctrlKey || e.metaKey,
                        })
                      }
                      className="group flex items-start gap-2.5 rounded-xl border border-rule bg-paper p-3 text-left transition-all hover:border-rule-2 hover:bg-paper-2/70 active:scale-[0.99]"
                    >
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-paper-2 text-accent-2 transition-colors group-hover:bg-accent-tint">
                        <Icon size={14} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12.5px] font-medium text-ink">
                          {tile.label}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10px] text-ink-4">
                          {tile.subtitle}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Recent / Matched Individual Notes & Whiteboards */}
          {matchedNotes.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-4">
                  {needle ? "Matching Notes" : "Recent Notes & Boards"}
                </span>
                {!needle && (
                  <button
                    type="button"
                    onClick={() => setActiveTarget({ kind: "notes" })}
                    className="text-[11px] text-accent-2 hover:underline"
                  >
                    See all
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {matchedNotes.map((n) => (
                  <button
                    key={n._id}
                    type="button"
                    onClick={(e) =>
                      handleOpenTarget(
                        {
                          kind:
                            n.type === "whiteboard" ? "whiteboards" : "notes",
                          noteId: n._id,
                        },
                        {
                          newTab: e.ctrlKey || e.metaKey,
                          title:
                            n.title ||
                            (n.type === "whiteboard"
                              ? "Untitled board"
                              : "Untitled note"),
                        },
                      )
                    }
                    className="flex w-full items-center gap-2.5 rounded-xl border border-rule/80 bg-paper px-3 py-2.5 text-left transition-colors hover:border-rule-2 hover:bg-paper-2/70"
                  >
                    {n.type === "whiteboard" ? (
                      <PenLine size={13} className="shrink-0 text-accent-2" />
                    ) : (
                      <NotebookPen
                        size={13}
                        className="shrink-0 text-accent-2"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-display text-[13px] font-medium text-ink">
                        {n.title ||
                          (n.type === "whiteboard"
                            ? "Untitled whiteboard"
                            : "Untitled note")}
                      </div>
                      {n.preview && (
                        <div className="truncate text-[11px] text-ink-4">
                          {n.preview}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Recommended / Matched Highlights */}
          {matchedHighlights.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-4">
                  {needle ? "Matching Highlights" : "Recommended Highlights"}
                </span>
                {!needle && (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveTarget({ kind: "highlights", filter: "all" })
                    }
                    className="text-[11px] text-accent-2 hover:underline"
                  >
                    See all
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {matchedHighlights.map((h) => (
                  <button
                    key={h._id}
                    type="button"
                    onClick={(e) =>
                      handleOpenTarget(
                        {
                          kind: "highlights",
                          highlightId: h._id,
                        },
                        {
                          newTab: e.ctrlKey || e.metaKey,
                          title: h.title || "Highlight",
                        },
                      )
                    }
                    className="flex w-full items-stretch gap-2.5 rounded-xl border border-rule/80 bg-paper p-2.5 text-left transition-colors hover:border-rule-2 hover:bg-paper-2/70"
                  >
                    <div
                      className={cn(
                        "w-[3px] shrink-0 rounded-full",
                        COLOR_BAR[h.color] ?? COLOR_BAR.amber,
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[10.5px] text-ink-4">
                        {h.title}
                      </div>
                      <div className="mt-0.5 line-clamp-2 font-quote text-[13px] leading-snug text-ink">
                        “{h.text}”
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Books */}
          {matchedBooks.length > 0 && (
            <section className="space-y-2">
              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-4">
                {needle ? "Matching Books" : "Continue Reading"}
              </span>
              <div className="space-y-1.5">
                {matchedBooks.map((b) => (
                  <button
                    key={b._id}
                    type="button"
                    onClick={(e) =>
                      handleOpenTarget(
                        { kind: "books", bookId: b._id },
                        {
                          newTab: e.ctrlKey || e.metaKey,
                          title: b.title || "Book",
                        },
                      )
                    }
                    className="flex w-full items-center gap-2.5 rounded-xl border border-rule/80 bg-paper px-3 py-2.5 text-left transition-colors hover:border-rule-2 hover:bg-paper-2/70"
                  >
                    <BookMarked size={13} className="shrink-0 text-accent-2" />
                    <span className="min-w-0 flex-1 truncate font-display text-[13px] font-medium text-ink">
                      {b.title}
                    </span>
                    <ArrowUpRight size={12} className="shrink-0 text-ink-4" />
                  </button>
                ))}
              </div>
            </section>
          )}

          {matchedCollections.length > 0 && (
            <section className="space-y-2">
              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-4">
                Collections
              </span>
              <div className="flex flex-wrap gap-1.5">
                {matchedCollections.map((c) => (
                  <button
                    key={c._id}
                    type="button"
                    onClick={() =>
                      setActiveTarget({ kind: "highlights", filter: "all" })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink-2 hover:border-rule-2 hover:bg-paper-2"
                  >
                    <Folder size={12} className="text-accent-2" />
                    {c.name}
                  </button>
                ))}
              </div>
            </section>
          )}

          {needle &&
            panelTiles.length === 0 &&
            matchedNotes.length === 0 &&
            matchedHighlights.length === 0 &&
            matchedBooks.length === 0 &&
            matchedCollections.length === 0 && (
              <div className="py-12 text-center text-xs text-ink-4">
                No panels or items matching “{query}”.
              </div>
            )}
        </div>
      ) : sidePanelTarget.kind === "browser" && runningInDesktop ? (
        <SidePanelBrowserPane
          key={activeTab.id}
          tabId={activeTab.id}
          initialUrl={sidePanelTarget.url}
          onMetaChange={(patch) => updateSidePanelTabMeta(activeTab.id, patch)}
        />
      ) : sidePanelTarget.kind === "notes" ? (
        <SidePanelNotesPane
          key={activeTab.id}
          mode="notes"
          selectedNoteId={sidePanelTarget.noteId}
          onSelectNote={(noteId) => setActiveTarget({ kind: "notes", noteId })}
        />
      ) : sidePanelTarget.kind === "whiteboards" ? (
        <SidePanelNotesPane
          key={activeTab.id}
          mode="whiteboards"
          selectedNoteId={sidePanelTarget.noteId}
          onSelectNote={(noteId) =>
            setActiveTarget({ kind: "whiteboards", noteId })
          }
        />
      ) : sidePanelTarget.kind === "highlights" ? (
        <SidePanelHighlightsPane
          key={activeTab.id}
          initialFilter={sidePanelTarget.filter}
          selectedHighlightId={sidePanelTarget.highlightId}
          onSelectHighlight={(highlightId) =>
            setActiveTarget({
              kind: "highlights",
              filter: sidePanelTarget.filter ?? "all",
              highlightId,
            })
          }
          onOpenInBrowser={
            runningInDesktop
              ? (url) => openEmbeddedBrowser(url, true)
              : undefined
          }
        />
      ) : sidePanelTarget.kind === "books" ? (
        <SidePanelBooksPane
          key={activeTab.id}
          selectedBookId={sidePanelTarget.bookId}
          onSelectBook={(bookId) => setActiveTarget({ kind: "books", bookId })}
        />
      ) : sidePanelTarget.kind === "tasks" ? (
        <TasksView
          key={activeTab.id}
          embedded
          initialTab={sidePanelTarget.tab}
        />
      ) : sidePanelTarget.kind === "review" ? (
        <ReviewView
          key={activeTab.id}
          embedded
          initialTab={sidePanelTarget.tab}
        />
      ) : sidePanelTarget.kind === "ai" ? (
        <SidePanelAiPane
          key={activeTab.id}
          onOpenNote={(noteId) =>
            handleOpenTarget({ kind: "notes", noteId }, { newTab: true })
          }
        />
      ) : (
        <ArchiveView key={activeTab.id} />
      )}
    </section>
  );
}
