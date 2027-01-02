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
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { SerializedEditorState } from "lexical";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useAppStore, type SidePanelTarget } from "@/store";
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
  getChromeProfiles,
  isDesktopApp,
  openChromeBrowser,
  openExternalUrl,
  searchOfflineMirror,
  type ChromeProfilesResponse,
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
}: {
  initialFilter?: "all" | "inbox" | "annotated";
  selectedHighlightId?: Id<"highlights"> | null;
  onSelectHighlight: (id: Id<"highlights"> | null) => void;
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
            {runningInDesktop && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  void openChromeBrowser({ url: selected.url })
                    .then((r) =>
                      toast.success(`Opened in Chrome (${r.profileName})`),
                    )
                    .catch((err) =>
                      toast.error(
                        friendlyErrorMessage(err, "Could not launch Chrome."),
                      ),
                    )
                }
                className="h-7 gap-1 text-[11px]"
              >
                <Globe size={11} /> Chrome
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

// ─── Main Split Side Panel Component ────────────────────────────────────────

export function SplitSidePanel() {
  const runningInDesktop = isDesktopApp();
  const {
    sidePanelTarget,
    sidePanelFullscreen,
    setSidePanelTarget,
    setSidePanelOpen,
    toggleSidePanelFullscreen,
  } = useAppStore();

  const [query, setQuery] = useState("");
  const [chromeInfo, setChromeInfo] = useState<ChromeProfilesResponse | null>(
    null,
  );
  const [selectedChromeProfile, setSelectedChromeProfile] = useState<
    string | null
  >(null);
  const [launchingChrome, setLaunchingChrome] = useState(false);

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

  // Load detected Chrome profiles on Windows Desktop so the Chrome button
  // shows the user's real active Chrome profile.
  useEffect(() => {
    if (!runningInDesktop) return;
    let active = true;
    void getChromeProfiles().then((info) => {
      if (!active || !info) return;
      setChromeInfo(info);
      setSelectedChromeProfile(
        info.activeProfile ?? info.profiles[0]?.directory ?? null,
      );
    });
    return () => {
      active = false;
    };
  }, [runningInDesktop]);

  async function handleLaunchChrome(profileOverride?: string) {
    if (launchingChrome) return;
    setLaunchingChrome(true);
    try {
      const targetProfile =
        profileOverride ?? selectedChromeProfile ?? undefined;
      const result = await openChromeBrowser({
        profileDirectory: targetProfile,
      });
      toast.success(`Opened Chrome (${result.profileName})`);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not launch Google Chrome."));
    } finally {
      setLaunchingChrome(false);
    }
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

  const activeChromeProfileObj =
    chromeInfo?.profiles.find((p) => p.directory === selectedChromeProfile) ??
    chromeInfo?.profiles[0] ??
    null;

  return (
    <section
      aria-label="Split side panel"
      data-testid="split-side-panel"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper"
    >
      {/* Side Panel Top Control Strip */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-rule bg-paper-2/50 px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          {sidePanelTarget.kind !== "home" ? (
            <button
              type="button"
              onClick={() => setSidePanelTarget({ kind: "home" })}
              data-testid="side-panel-home-button"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
            >
              <Home size={12} />
              <span>Panels</span>
            </button>
          ) : (
            <LayoutGrid size={13} className="ml-1 shrink-0 text-accent-2" />
          )}
          <span className="truncate font-display text-[13.5px] font-medium text-ink">
            {sidePanelTarget.kind !== "home" ? `· ${headerTitle}` : headerTitle}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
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

          {/* Windows Desktop ONLY: Real Chrome Browser with active user profile */}
          {runningInDesktop &&
            (!needle ||
              "chrome browser web".includes(needle) ||
              (activeChromeProfileObj?.name ?? "")
                .toLowerCase()
                .includes(needle)) && (
              <section className="space-y-2">
                <div className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-4">
                  Desktop Browser
                </div>
                <div className="rounded-xl border border-rule bg-paper-2/60 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rule bg-paper text-accent-2 shadow-paper-1">
                        <Globe size={16} />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-ink">
                          Open Google Chrome
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-ink-4">
                          {chromeInfo?.installed === false
                            ? "Chrome not detected"
                            : `Profile: ${activeChromeProfileObj?.name ?? "Default"}`}
                        </div>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={launchingChrome}
                      data-testid="side-panel-chrome-button"
                      onClick={() => void handleLaunchChrome()}
                      className="h-8 shrink-0 gap-1.5 rounded-lg bg-ink px-3 text-xs text-paper hover:bg-ink-2"
                    >
                      {launchingChrome ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <ExternalLink size={12} />
                      )}
                      Open
                    </Button>
                  </div>

                  {chromeInfo && chromeInfo.profiles.length > 1 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-rule/60 pt-2">
                      <span className="font-mono text-[9.5px] uppercase tracking-wider text-ink-4">
                        Profile:
                      </span>
                      {chromeInfo.profiles.slice(0, 6).map((prof) => {
                        const isSelected =
                          prof.directory === selectedChromeProfile;
                        return (
                          <button
                            key={prof.directory}
                            type="button"
                            onClick={() =>
                              setSelectedChromeProfile(prof.directory)
                            }
                            className={cn(
                              "rounded-md border px-2 py-0.5 text-[11px] transition-colors",
                              isSelected
                                ? "border-accent/50 bg-accent-tint font-medium text-accent-2"
                                : "border-rule bg-paper text-ink-3 hover:text-ink",
                            )}
                          >
                            {prof.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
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
                      onClick={() => setSidePanelTarget(tile.target)}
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
                    onClick={() => setSidePanelTarget({ kind: "notes" })}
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
                    onClick={() =>
                      setSidePanelTarget({
                        kind: n.type === "whiteboard" ? "whiteboards" : "notes",
                        noteId: n._id,
                      })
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
                      setSidePanelTarget({ kind: "highlights", filter: "all" })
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
                    onClick={() =>
                      setSidePanelTarget({
                        kind: "highlights",
                        highlightId: h._id,
                      })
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
                    onClick={() =>
                      setSidePanelTarget({ kind: "books", bookId: b._id })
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
                      setSidePanelTarget({ kind: "highlights", filter: "all" })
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
      ) : sidePanelTarget.kind === "notes" ? (
        <SidePanelNotesPane
          mode="notes"
          selectedNoteId={sidePanelTarget.noteId}
          onSelectNote={(noteId) =>
            setSidePanelTarget({ kind: "notes", noteId })
          }
        />
      ) : sidePanelTarget.kind === "whiteboards" ? (
        <SidePanelNotesPane
          mode="whiteboards"
          selectedNoteId={sidePanelTarget.noteId}
          onSelectNote={(noteId) =>
            setSidePanelTarget({ kind: "whiteboards", noteId })
          }
        />
      ) : sidePanelTarget.kind === "highlights" ? (
        <SidePanelHighlightsPane
          initialFilter={sidePanelTarget.filter}
          selectedHighlightId={sidePanelTarget.highlightId}
          onSelectHighlight={(highlightId) =>
            setSidePanelTarget({
              kind: "highlights",
              filter: sidePanelTarget.filter ?? "all",
              highlightId,
            })
          }
        />
      ) : sidePanelTarget.kind === "books" ? (
        <SidePanelBooksPane
          selectedBookId={sidePanelTarget.bookId}
          onSelectBook={(bookId) =>
            setSidePanelTarget({ kind: "books", bookId })
          }
        />
      ) : sidePanelTarget.kind === "tasks" ? (
        <TasksView embedded initialTab={sidePanelTarget.tab} />
      ) : sidePanelTarget.kind === "review" ? (
        <ReviewView embedded initialTab={sidePanelTarget.tab} />
      ) : sidePanelTarget.kind === "ai" ? (
        <SidePanelAiPane
          onOpenNote={(noteId) => setSidePanelTarget({ kind: "notes", noteId })}
        />
      ) : (
        <ArchiveView />
      )}
    </section>
  );
}
