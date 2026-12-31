import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  List,
  Minus,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useNoteTts } from "@/hooks/useNoteTts";
import {
  NoteListenButton,
  NoteTtsDock,
} from "@/components/NoteDetail/NoteTtsDock";
import {
  BOOK_HIGHLIGHT_COLORS,
  clearBookHighlights,
  createRangeFromOffsets,
  getSelectionOffsetsInContainer,
  paintBookHighlights,
  type BookHighlightColor,
} from "@/lib/bookHighlights";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const FONT_SIZE_KEY = "marginalia.bookFontSize";

type BookHighlightDoc = {
  _id: Id<"bookHighlights">;
  chapterIndex: number;
  chapterTitle: string;
  text: string;
  startOffset: number;
  endOffset: number;
  color: string;
  note?: string;
  createdAt: number;
};

type SelectionDraft = {
  text: string;
  startOffset: number;
  endOffset: number;
  top: number;
  left: number;
};

function readSavedFontSize(): number {
  try {
    const raw = Number(localStorage.getItem(FONT_SIZE_KEY));
    if (Number.isFinite(raw) && raw >= 14 && raw <= 26) return raw;
  } catch {
    // Ignore storage failures.
  }
  return 18;
}

export function BookReader({ bookId }: { bookId: Id<"books"> }) {
  const navigate = useNavigate();
  const book = useQuery(api.books.byId, { id: bookId });
  const rawHighlights = useQuery(api.books.listHighlights, { bookId });
  const bookHighlights = useMemo(
    () => (rawHighlights ?? []) as BookHighlightDoc[],
    [rawHighlights],
  );

  const updateProgress = useMutation(api.books.updateProgress);
  const addHighlight = useMutation(api.books.addHighlight);
  const updateHighlightNote = useMutation(api.books.updateHighlightNote);
  const updateHighlightColor = useMutation(api.books.updateHighlightColor);
  const removeHighlight = useMutation(api.books.removeHighlight);

  const [chapterIndex, setChapterIndex] = useState(0);
  const [initializedBookId, setInitializedBookId] = useState<string | null>(
    null,
  );
  const [tocOpen, setTocOpen] = useState(false);
  const [highlightsOpen, setHighlightsOpen] = useState(false);
  const [fontSize, setFontSize] = useState<number>(readSavedFontSize);
  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(
    null,
  );
  const [editingNoteId, setEditingNoteId] =
    useState<Id<"bookHighlights"> | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [pendingScrollOffset, setPendingScrollOffset] = useState<number | null>(
    null,
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoredScrollRef = useRef<string | null>(null);

  // Initialize chapter index from the book's saved progress once per book.
  useEffect(() => {
    if (!book || initializedBookId === book._id) return;
    setChapterIndex(book.currentChapter ?? 0);
    setInitializedBookId(book._id);
  }, [book, initializedBookId]);

  const chapter = useQuery(
    api.books.getChapter,
    book ? { bookId, index: chapterIndex } : "skip",
  );

  const chapterHighlights = useMemo(
    () => bookHighlights.filter((h) => h.chapterIndex === chapterIndex),
    [bookHighlights, chapterIndex],
  );

  // Restore saved scroll position when reopening a book on its last chapter.
  useEffect(() => {
    if (!book || !chapter || !scrollRef.current) return;
    if (pendingScrollOffset !== null && bodyRef.current) {
      const range = createRangeFromOffsets(
        bodyRef.current,
        pendingScrollOffset,
        pendingScrollOffset + 1,
      );
      if (range) {
        const rect = range.getBoundingClientRect();
        const scrollerRect = scrollRef.current.getBoundingClientRect();
        scrollRef.current.scrollBy({
          top: rect.top - scrollerRect.top - 120,
          behavior: "smooth",
        });
      }
      setPendingScrollOffset(null);
      return;
    }

    const key = `${book._id}:${chapter.index}`;
    if (restoredScrollRef.current === key) return;
    restoredScrollRef.current = key;

    if (chapter.index === book.currentChapter && book.currentScrollPct > 0.01) {
      const maxScroll = Math.max(
        0,
        scrollRef.current.scrollHeight - scrollRef.current.clientHeight,
      );
      scrollRef.current.scrollTop = book.currentScrollPct * maxScroll;
    } else {
      scrollRef.current.scrollTop = 0;
    }
  }, [book, chapter, pendingScrollOffset]);

  // Paint saved book highlights for the current chapter non-destructively.
  useEffect(() => {
    if (!chapter) {
      clearBookHighlights();
      return;
    }
    paintBookHighlights(bodyRef.current, chapterHighlights);
    return () => {
      clearBookHighlights();
    };
  }, [chapter, chapterHighlights]);

  // Clean up any pending progress debounce timer on unmount.
  useEffect(() => {
    return () => {
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    };
  }, []);

  // Build paragraph text for Kokoro TTS directly from the chapter HTML so
  // word-by-word highlighting matches the rendered DOM cleanly.
  const ttsContent = useMemo(() => {
    if (!chapter) return "";
    const doc = new DOMParser().parseFromString(chapter.html, "text/html");
    const blocks: string[] = [];
    for (const el of Array.from(
      doc.body.querySelectorAll("h1, h2, h3, h4, p, blockquote, li"),
    )) {
      // Avoid double-reading <p> inside <blockquote> or <li>.
      if (el.tagName === "P" && (el.closest("blockquote") || el.closest("li")))
        continue;
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text) blocks.push(text);
    }
    return blocks.length > 0 ? blocks.join("\n\n") : chapter.plainText;
  }, [chapter]);

  const getEditorRoot = useCallback(() => bodyRef.current, []);

  const tts = useNoteTts({
    noteId: `${bookId}:${chapterIndex}`,
    title: chapter?.title ?? "",
    content: ttsContent,
    getEditorRoot,
    enabled: Boolean(chapter && ttsContent.trim()),
  });

  // Escape closes drawers and selection popover cleanly.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (selectionDraft) setSelectionDraft(null);
      else if (tocOpen) setTocOpen(false);
      else if (highlightsOpen) setHighlightsOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [highlightsOpen, selectionDraft, tocOpen]);

  function changeFontSize(delta: number) {
    setFontSize((prev) => {
      const next = Math.max(14, Math.min(26, prev + delta));
      try {
        localStorage.setItem(FONT_SIZE_KEY, String(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }

  function handleScroll() {
    const el = scrollRef.current;
    if (!el || !book) return;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const pct = Math.max(0, Math.min(1, el.scrollTop / maxScroll));

    if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    progressTimerRef.current = setTimeout(() => {
      void updateProgress({
        id: book._id,
        currentChapter: chapterIndex,
        currentScrollPct: pct,
      });
    }, 900);
  }

  function goToChapter(nextIndex: number, scrollOffset?: number) {
    if (!book) return;
    const clamped = Math.max(
      0,
      Math.min(Math.max(0, book.chapterCount - 1), nextIndex),
    );
    setSelectionDraft(null);
    setTocOpen(false);
    if (scrollOffset !== undefined) {
      setPendingScrollOffset(scrollOffset);
    }
    setChapterIndex(clamped);
    void updateProgress({
      id: book._id,
      currentChapter: clamped,
      currentScrollPct: 0,
    });
  }

  function handleTextMouseUp() {
    const container = bodyRef.current;
    if (!container) return;
    const info = getSelectionOffsetsInContainer(container);
    if (!info) {
      setSelectionDraft(null);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    setSelectionDraft({
      ...info,
      top: Math.max(56, rect.top - 48),
      left: Math.max(
        110,
        Math.min(window.innerWidth - 110, rect.left + rect.width / 2),
      ),
    });
  }

  async function saveBookHighlight(color: BookHighlightColor) {
    if (!selectionDraft || !chapter) return;
    try {
      await addHighlight({
        bookId,
        chapterIndex,
        chapterTitle: chapter.title,
        text: selectionDraft.text,
        startOffset: selectionDraft.startOffset,
        endOffset: selectionDraft.endOffset,
        color,
      });
      window.getSelection()?.removeAllRanges();
      setSelectionDraft(null);
      toast.success("Highlight saved to this book");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save highlight."));
    }
  }

  async function handleSaveNote(id: Id<"bookHighlights">) {
    try {
      await updateHighlightNote({ id, note: noteDraft });
      setEditingNoteId(null);
      setNoteDraft("");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save note."));
    }
  }

  async function handleColorChange(
    id: Id<"bookHighlights">,
    color: BookHighlightColor,
  ) {
    try {
      await updateHighlightColor({ id, color });
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Could not update highlight color."),
      );
    }
  }

  async function handleDeleteHighlight(id: Id<"bookHighlights">) {
    try {
      await removeHighlight({ id });
      toast.success("Book highlight removed");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not delete highlight."));
    }
  }

  if (book === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center bg-paper text-sm text-ink-4">
        Loading book…
      </div>
    );
  }

  if (book === null) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-paper text-center">
        <p className="text-sm text-ink-3">This book could not be found.</p>
        <button
          type="button"
          onClick={() => navigate("/books")}
          className="text-xs text-accent hover:underline"
        >
          Back to Books
        </button>
      </div>
    );
  }

  const chapterPct =
    book.chapterCount > 0
      ? Math.round(((chapterIndex + 1) / book.chapterCount) * 100)
      : 0;

  return (
    <div
      data-testid="book-reader"
      className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-paper"
    >
      {/* Clean reader toolbar */}
      <div className="flex shrink-0 items-center gap-2 border-b border-rule px-3 py-2 sm:gap-3 sm:px-5">
        <button
          type="button"
          onClick={() => navigate("/books")}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          <ArrowLeft size={13} />
          <span className="hidden sm:inline">Books</span>
        </button>

        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-sm font-medium text-ink">
            {book.title}
          </div>
          <div className="truncate font-mono text-[10px] text-ink-4">
            {chapter?.title ?? `Chapter ${chapterIndex + 1}`}
            {book.author ? ` · ${book.author}` : ""}
          </div>
        </div>

        {/* Font size stepper */}
        <div className="hidden items-center rounded-full border border-rule bg-paper-2 sm:flex">
          <button
            type="button"
            onClick={() => changeFontSize(-1)}
            title="Smaller text"
            aria-label="Decrease font size"
            className="flex h-[22px] w-6 items-center justify-center rounded-l-full text-ink-3 hover:text-ink"
          >
            <Minus size={10} />
          </button>
          <span className="px-1 font-mono text-[9.5px] tabular-nums text-ink-3">
            {fontSize}
          </span>
          <button
            type="button"
            onClick={() => changeFontSize(1)}
            title="Larger text"
            aria-label="Increase font size"
            className="flex h-[22px] w-6 items-center justify-center rounded-r-full text-ink-3 hover:text-ink"
          >
            <Plus size={10} />
          </button>
        </div>

        {/* Kokoro Listen button (same component as notes!) */}
        <NoteListenButton
          status={tts.status}
          disabled={!ttsContent.trim()}
          onClick={() => tts.togglePlayPause()}
        />

        {/* Table of contents toggle */}
        <button
          type="button"
          onClick={() => {
            setTocOpen((v) => !v);
            setHighlightsOpen(false);
          }}
          className={cn(
            "inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] transition-colors",
            tocOpen
              ? "border-accent/40 bg-accent-tint text-ink"
              : "border-rule bg-paper-2 text-ink-2 hover:border-ink-4 hover:text-ink",
          )}
          title="Table of contents"
        >
          <List size={10} />
          <span className="hidden md:inline">Contents</span>
        </button>

        {/* Dedicated book highlights drawer toggle */}
        <button
          type="button"
          data-testid="book-highlights-toggle"
          onClick={() => {
            setHighlightsOpen((v) => !v);
            setTocOpen(false);
          }}
          className={cn(
            "inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] transition-colors",
            highlightsOpen
              ? "border-accent/40 bg-accent-tint text-ink"
              : "border-rule bg-paper-2 text-ink-2 hover:border-ink-4 hover:text-ink",
          )}
          title="Highlights in this book"
        >
          <Highlighter size={10} className="text-accent-2" />
          <span className="font-mono text-[10px] tabular-nums">
            {bookHighlights.length}
          </span>
        </button>
      </div>

      {/* Subtle reading progress hairline */}
      <div className="h-[2px] w-full shrink-0 bg-paper-3">
        <div
          className="h-full bg-accent transition-[width] duration-300"
          style={{ width: `${chapterPct}%` }}
        />
      </div>

      {/* Scrollable book reading canvas */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          onMouseUp={handleTextMouseUp}
          onMouseDown={() => setSelectionDraft(null)}
          className="flex-1 overflow-y-auto bg-paper"
        >
          {!chapter ? (
            <div className="flex h-full items-center justify-center text-sm text-ink-4">
              Loading chapter…
            </div>
          ) : (
            <article className="mx-auto max-w-[66ch] px-6 pb-36 pt-10 sm:px-10 sm:pt-14">
              <header className="mb-8 space-y-2 border-b border-rule pb-6 text-center">
                <p className="m-0 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">
                  Chapter {chapter.index + 1} of {book.chapterCount}
                </p>
                <h1 className="m-0 font-display text-2xl font-medium leading-tight tracking-tight text-ink sm:text-[28px]">
                  {chapter.title}
                </h1>
              </header>

              <div
                ref={bodyRef}
                data-testid="book-chapter-body"
                style={{ fontSize: `${fontSize}px` }}
                className="book-reader-body selection:bg-hl-amber/80"
                dangerouslySetInnerHTML={{ __html: chapter.html }}
              />

              {/* Chapter navigation footer */}
              <footer className="mt-16 flex items-center justify-between gap-4 border-t border-rule pt-6">
                <button
                  type="button"
                  disabled={chapterIndex <= 0}
                  onClick={() => goToChapter(chapterIndex - 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-paper-2 px-3 py-2 text-xs text-ink-2 transition-colors hover:border-ink-4 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ChevronLeft size={13} />
                  Previous chapter
                </button>
                <span className="hidden font-mono text-[10px] tabular-nums text-ink-4 sm:inline">
                  {chapterIndex + 1} / {book.chapterCount}
                </span>
                <button
                  type="button"
                  disabled={chapterIndex >= book.chapterCount - 1}
                  onClick={() => goToChapter(chapterIndex + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-2 text-xs font-medium text-paper transition-colors hover:bg-ink-2 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  Next chapter
                  <ChevronRight size={13} />
                </button>
              </footer>
            </article>
          )}
        </div>

        {/* Floating Kokoro audio dock */}
        <NoteTtsDock
          status={tts.status}
          paragraphIndex={tts.paragraphIndex}
          paragraphCount={tts.paragraphCount}
          loadProgress={tts.loadProgress}
          speed={tts.speed}
          backend={tts.backend}
          error={tts.error}
          onTogglePlayPause={tts.togglePlayPause}
          onStop={tts.stop}
          onNextParagraph={tts.nextParagraph}
          onSpeedChange={tts.setSpeed}
        />

        {/* Table of contents slide-over drawer */}
        {tocOpen && (
          <aside className="animate-slide-in-right absolute inset-y-0 right-0 z-40 flex w-full flex-col border-l border-rule-2 bg-paper/95 shadow-paper-2 backdrop-blur-md sm:w-[320px]">
            <div className="flex shrink-0 items-center justify-between border-b border-rule px-4 py-3">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                Contents ({book.toc.length})
              </span>
              <button
                type="button"
                onClick={() => setTocOpen(false)}
                className="flex h-6 w-6 items-center justify-center rounded-md text-ink-4 hover:bg-paper-2 hover:text-ink"
              >
                <X size={13} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2 pb-20">
              {book.toc.map((entry) => {
                const active = entry.index === chapterIndex;
                return (
                  <button
                    key={entry.index}
                    type="button"
                    onClick={() => goToChapter(entry.index)}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors",
                      active
                        ? "bg-accent-tint font-medium text-ink"
                        : "text-ink-3 hover:bg-paper-2 hover:text-ink",
                    )}
                  >
                    <span className="mt-0.5 shrink-0 font-mono text-[10px] tabular-nums text-ink-4">
                      {entry.index + 1}.
                    </span>
                    <span className="line-clamp-2 leading-snug">
                      {entry.title}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        {/* Dedicated Book Highlights slide-over drawer */}
        {highlightsOpen && (
          <aside
            data-testid="book-highlights-drawer"
            className="animate-slide-in-right absolute inset-y-0 right-0 z-40 flex w-full flex-col border-l border-rule-2 bg-paper/95 shadow-paper-2 backdrop-blur-md sm:w-[360px]"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-rule px-4 py-3">
              <div className="flex items-center gap-2">
                <Highlighter size={12} className="text-accent-2" />
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-3">
                  Book Highlights ({bookHighlights.length})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setHighlightsOpen(false)}
                className="flex h-6 w-6 items-center justify-center rounded-md text-ink-4 hover:bg-paper-2 hover:text-ink"
              >
                <X size={13} />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3 pb-20">
              {bookHighlights.length === 0 ? (
                <div className="py-10 text-center">
                  <p className="text-xs text-ink-3">No book highlights yet.</p>
                  <p className="mt-1 text-[11px] text-ink-4">
                    Select any passage while reading to save a highlight just
                    for this book.
                  </p>
                </div>
              ) : (
                bookHighlights.map((hl) => {
                  const colorInfo =
                    BOOK_HIGHLIGHT_COLORS.find((c) => c.id === hl.color) ??
                    BOOK_HIGHLIGHT_COLORS[0]!;
                  const isEditing = editingNoteId === hl._id;
                  return (
                    <div
                      key={hl._id}
                      className="rounded-xl border border-rule bg-paper p-3 shadow-paper-1"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setHighlightsOpen(false);
                          if (
                            hl.chapterIndex === chapterIndex &&
                            bodyRef.current &&
                            scrollRef.current
                          ) {
                            const range = createRangeFromOffsets(
                              bodyRef.current,
                              hl.startOffset,
                              hl.endOffset,
                            );
                            if (range) {
                              const rect = range.getBoundingClientRect();
                              const scrollerRect =
                                scrollRef.current.getBoundingClientRect();
                              scrollRef.current.scrollBy({
                                top: rect.top - scrollerRect.top - 120,
                                behavior: "smooth",
                              });
                            }
                          } else {
                            goToChapter(hl.chapterIndex, hl.startOffset);
                          }
                        }}
                        className="w-full text-left"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[9.5px] uppercase tracking-[0.06em] text-ink-4">
                            Ch {hl.chapterIndex + 1} · {hl.chapterTitle}
                          </span>
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/10"
                            style={{ backgroundColor: colorInfo.swatch }}
                          />
                        </div>
                        <blockquote
                          className="m-0 border-l-2 pl-2.5 font-display text-[13px] leading-snug text-ink"
                          style={{ borderColor: colorInfo.swatch }}
                        >
                          {hl.text}
                        </blockquote>
                      </button>

                      {isEditing ? (
                        <div className="mt-2 space-y-1.5">
                          <textarea
                            rows={2}
                            autoFocus
                            value={noteDraft}
                            onChange={(e) => setNoteDraft(e.target.value)}
                            placeholder="Add a note on this passage…"
                            className="w-full resize-none rounded-md border border-rule bg-paper-2 px-2 py-1.5 text-[11.5px] text-ink outline-none focus:border-accent"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1">
                              {BOOK_HIGHLIGHT_COLORS.map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() =>
                                    void handleColorChange(hl._id, c.id)
                                  }
                                  title={`Change color to ${c.label}`}
                                  aria-label={`Change color to ${c.label}`}
                                  className={cn(
                                    "h-4 w-4 rounded-full border transition-transform hover:scale-110",
                                    hl.color === c.id
                                      ? "scale-110 border-ink ring-1 ring-ink/30"
                                      : "border-black/15",
                                  )}
                                  style={{ backgroundColor: c.swatch }}
                                />
                              ))}
                            </div>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNoteId(null);
                                  setNoteDraft("");
                                }}
                                className="rounded px-2 py-0.5 text-[10px] text-ink-3 hover:bg-paper-2"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSaveNote(hl._id)}
                                className="rounded bg-ink px-2 py-0.5 text-[10px] font-medium text-paper hover:bg-ink-2"
                              >
                                Save
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-2 flex items-center justify-between gap-2 border-t border-rule pt-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNoteId(hl._id);
                              setNoteDraft(hl.note ?? "");
                            }}
                            className="min-w-0 flex-1 truncate text-left text-[11px] text-ink-3 hover:text-ink"
                          >
                            {hl.note ? hl.note : "+ Add note"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteHighlight(hl._id)}
                            title="Delete highlight"
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-4 hover:bg-paper-2 hover:text-red-500"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Floating highlighter color picker above selected book text */}
      {selectionDraft && (
        <div
          data-testid="book-highlight-toolbar"
          onMouseDown={(e) => e.preventDefault()}
          className="fixed z-50 flex -translate-x-1/2 animate-fade-in items-center gap-1.5 rounded-full border border-rule-2 bg-paper/95 px-2.5 py-1.5 shadow-paper-2 backdrop-blur-md"
          style={{ top: selectionDraft.top, left: selectionDraft.left }}
        >
          {BOOK_HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => void saveBookHighlight(c.id)}
              title={`Highlight ${c.label}`}
              aria-label={`Highlight ${c.label}`}
              className="h-5 w-5 rounded-full border border-black/15 transition-transform hover:scale-110"
              style={{ backgroundColor: c.swatch }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
