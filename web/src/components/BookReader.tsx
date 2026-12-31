import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  List,
  Maximize2,
  Minimize2,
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
  applyBookHighlightMarks,
  findRangeForHighlight,
  getSelectionOffsetsInContainer,
  type BookHighlightColor,
  type BookHighlightLike,
} from "@/lib/bookHighlights";
import { cleanChapterHtml } from "@/lib/bookParser";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const FONT_SIZE_KEY = "marginalia.bookFontSize";
const PAGE_GAP = 64;

type BookHighlightDoc = BookHighlightLike & {
  _id: Id<"bookHighlights">;
  chapterIndex: number;
  chapterTitle: string;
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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function extractBookSpeechText(root: HTMLElement | null): string {
  if (!root) return "";
  const blocks: string[] = [];
  for (const el of Array.from(
    root.querySelectorAll("h1, h2, h3, h4, h5, h6, p, blockquote, li"),
  )) {
    // Avoid double-reading <p> nested inside <blockquote> or <li>.
    if (el.tagName === "P" && (el.closest("blockquote") || el.closest("li"))) {
      continue;
    }
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) blocks.push(text);
  }
  return blocks.join("\n\n");
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable
  );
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
  // Default to immersive full-screen reading, matching whiteboard fullscreen.
  const [isFullscreen, setIsFullscreen] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [highlightsOpen, setHighlightsOpen] = useState(false);
  const [fontSize, setFontSize] = useState<number>(readSavedFontSize);
  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(
    null,
  );
  const [editingNoteId, setEditingNoteId] =
    useState<Id<"bookHighlights"> | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  // Pagination state
  const [pageWidth, setPageWidth] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const pageViewportRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pageIndexRef = useRef(0);
  const totalPagesRef = useRef(1);
  const pageWidthRef = useRef(0);
  const progressPctRef = useRef(0);
  const restoredBookRef = useRef<string | null>(null);
  const pendingLandingRef = useRef<
    "restore" | "first" | "last" | { highlight: BookHighlightDoc }
  >("restore");

  useEffect(() => {
    pageIndexRef.current = pageIndex;
  }, [pageIndex]);
  useEffect(() => {
    totalPagesRef.current = totalPages;
  }, [totalPages]);
  useEffect(() => {
    pageWidthRef.current = pageWidth;
  }, [pageWidth]);

  // Initialize chapter index from the book's saved progress once per book.
  useEffect(() => {
    if (!book || initializedBookId === book._id) return;
    setChapterIndex(book.currentChapter ?? 0);
    progressPctRef.current = book.currentScrollPct ?? 0;
    pendingLandingRef.current = "restore";
    restoredBookRef.current = null;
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

  // Single cleaned HTML string with exactly ONE chapter title at the top and
  // zero duplicate EPUB headings or ugly orange anchor-less heading links.
  const fullChapterHtml = useMemo(() => {
    if (!chapter) return "";
    const cleanedBody = cleanChapterHtml(chapter.html, chapter.title);
    return `<h1 class="book-chapter-title">${escapeHtml(chapter.title)}</h1>${cleanedBody}`;
  }, [chapter]);

  const persistProgress = useCallback(
    (chIdx: number, pct: number, immediate = false) => {
      if (!book) return;
      const clampedPct = Math.max(0, Math.min(1, pct));
      progressPctRef.current = clampedPct;
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
      if (immediate) {
        void updateProgress({
          id: book._id,
          currentChapter: chIdx,
          currentScrollPct: clampedPct,
        });
      } else {
        progressTimerRef.current = setTimeout(() => {
          void updateProgress({
            id: book._id,
            currentChapter: chIdx,
            currentScrollPct: clampedPct,
          });
        }, 500);
      }
    },
    [book, updateProgress],
  );

  useEffect(() => {
    return () => {
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    };
  }, []);

  const applyScrollToPage = useCallback((nextPage: number, smooth = false) => {
    const vp = pageViewportRef.current;
    const width = pageWidthRef.current;
    const clamped = Math.max(
      0,
      Math.min(Math.max(0, totalPagesRef.current - 1), nextPage),
    );
    pageIndexRef.current = clamped;
    setPageIndex(clamped);
    if (vp && width > 0) {
      const targetLeft = clamped * (width + PAGE_GAP);
      vp.scrollTo({
        left: targetLeft,
        behavior: smooth ? "smooth" : "auto",
      });
    }
    return clamped;
  }, []);

  const flipToPage = useCallback(
    (nextPage: number, smooth = false, save = true) => {
      const clamped = applyScrollToPage(nextPage, smooth);
      const pct =
        totalPagesRef.current > 1 ? clamped / (totalPagesRef.current - 1) : 0;
      progressPctRef.current = pct;
      if (save) {
        persistProgress(chapterIndex, pct);
      }
    },
    [applyScrollToPage, chapterIndex, persistProgress],
  );

  const flipToRange = useCallback(
    (range: Range, smooth = false) => {
      const vp = pageViewportRef.current;
      const width = pageWidthRef.current;
      if (!vp || width <= 0) return;
      const stride = width + PAGE_GAP;
      const vpRect = vp.getBoundingClientRect();
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const absLeft = rect.left - vpRect.left + vp.scrollLeft;
      const targetPage = Math.max(
        0,
        Math.min(
          Math.max(0, totalPagesRef.current - 1),
          Math.floor((absLeft + 4) / stride),
        ),
      );
      if (targetPage !== pageIndexRef.current) {
        flipToPage(targetPage, smooth);
      }
    },
    [flipToPage],
  );

  // Build exact speech text from the rendered DOM (includes the single <h1>
  // chapter title so Kokoro highlights the title AND every word in the book).
  const getEditorRoot = useCallback(() => bodyRef.current, []);
  const getTtsContent = useCallback(
    () => extractBookSpeechText(bodyRef.current),
    [],
  );

  const handleTtsWordRange = useCallback(
    (range: Range) => {
      flipToRange(range, false);
    },
    [flipToRange],
  );

  const tts = useNoteTts({
    noteId: `${bookId}:${chapterIndex}`,
    title: "",
    content: chapter?.plainText ?? "",
    getContent: getTtsContent,
    getEditorRoot,
    onWordRange: handleTtsWordRange,
    enabled: Boolean(chapter && fullChapterHtml),
  });
  const refreshTtsDomMaps = tts.refreshDomMaps;

  // Step 1: Inject clean chapter HTML directly into bodyRef whenever chapter changes.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    body.innerHTML = fullChapterHtml;
    setSelectionDraft(null);
  }, [fullChapterHtml]);

  // Step 2: Paint saved book highlights as real <mark> elements (persists 100%
  // across refresh & coexists with Kokoro's CSS.highlights word tracking).
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || !chapter) return;
    applyBookHighlightMarks(body, chapterHighlights);
    refreshTtsDomMaps();
  }, [chapter, fullChapterHtml, chapterHighlights, refreshTtsDomMaps]);

  // Measure the single-page viewport width on mount, resize, and fullscreen toggle.
  useLayoutEffect(() => {
    const vp = pageViewportRef.current;
    if (!vp) return;
    const updateWidth = () => {
      const next = Math.floor(vp.clientWidth);
      if (next > 0 && next !== pageWidthRef.current) {
        pageWidthRef.current = next;
        setPageWidth(next);
      }
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [chapter, isFullscreen]);

  // Recalculate total paginated pages whenever content, font size, or width changes,
  // and land on the exact saved page (or highlight / first / last page).
  useLayoutEffect(() => {
    const vp = pageViewportRef.current;
    const body = bodyRef.current;
    if (!vp || !body || !chapter || pageWidth <= 0) return;

    const measure = () => {
      const stride = pageWidth + PAGE_GAP;
      const computed = Math.max(
        1,
        Math.round((body.scrollWidth + PAGE_GAP) / stride),
      );
      totalPagesRef.current = computed;
      setTotalPages(computed);

      const landing = pendingLandingRef.current;
      if (landing === "restore") {
        const key = `${book?._id ?? ""}:${chapter.index}`;
        if (restoredBookRef.current !== key) {
          restoredBookRef.current = key;
          const pct =
            chapter.index === book?.currentChapter
              ? (book.currentScrollPct ?? 0)
              : 0;
          progressPctRef.current = pct;
        }
        const target =
          computed > 1
            ? Math.round(progressPctRef.current * (computed - 1))
            : 0;
        applyScrollToPage(target, false);
      } else if (landing === "first") {
        pendingLandingRef.current = "restore";
        restoredBookRef.current = `${book?._id ?? ""}:${chapter.index}`;
        progressPctRef.current = 0;
        applyScrollToPage(0, false);
      } else if (landing === "last") {
        pendingLandingRef.current = "restore";
        restoredBookRef.current = `${book?._id ?? ""}:${chapter.index}`;
        progressPctRef.current = 1;
        applyScrollToPage(computed - 1, false);
      } else if (typeof landing === "object" && landing.highlight) {
        pendingLandingRef.current = "restore";
        restoredBookRef.current = `${book?._id ?? ""}:${chapter.index}`;
        const range = findRangeForHighlight(body, landing.highlight);
        if (range) {
          // Reset scrollLeft momentarily to measure absolute page index accurately.
          vp.scrollLeft = 0;
          const vpRect = vp.getBoundingClientRect();
          const rect = range.getBoundingClientRect();
          const target = Math.max(
            0,
            Math.min(
              computed - 1,
              Math.floor((rect.left - vpRect.left + 4) / stride),
            ),
          );
          const pct = computed > 1 ? target / (computed - 1) : 0;
          progressPctRef.current = pct;
          applyScrollToPage(target, false);
        } else {
          applyScrollToPage(0, false);
        }
      }
    };

    measure();
    // Re-measure once web fonts finish loading so page counts stay exact.
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
    };
  }, [
    applyScrollToPage,
    book?._id,
    book?.currentChapter,
    book?.currentScrollPct,
    chapter,
    fontSize,
    fullChapterHtml,
    pageWidth,
    isFullscreen,
  ]);

  const goToChapter = useCallback(
    (
      nextIndex: number,
      landing: "first" | "last" | { highlight: BookHighlightDoc } = "first",
    ) => {
      if (!book) return;
      const clamped = Math.max(
        0,
        Math.min(Math.max(0, book.chapterCount - 1), nextIndex),
      );
      setSelectionDraft(null);
      setTocOpen(false);
      pendingLandingRef.current = landing;
      setChapterIndex(clamped);
      const pct = landing === "last" ? 1 : 0;
      progressPctRef.current = pct;
      persistProgress(clamped, pct, true);
    },
    [book, persistProgress],
  );

  const handlePrevPage = useCallback(() => {
    setSelectionDraft(null);
    if (pageIndexRef.current > 0) {
      flipToPage(pageIndexRef.current - 1, false);
    } else if (chapterIndex > 0) {
      goToChapter(chapterIndex - 1, "last");
    }
  }, [chapterIndex, flipToPage, goToChapter]);

  const handleNextPage = useCallback(() => {
    setSelectionDraft(null);
    if (pageIndexRef.current < totalPagesRef.current - 1) {
      flipToPage(pageIndexRef.current + 1, false);
    } else if (book && chapterIndex < book.chapterCount - 1) {
      goToChapter(chapterIndex + 1, "first");
    }
  }, [book, chapterIndex, flipToPage, goToChapter]);

  // Keyboard shortcuts: Left/Right/PageUp/PageDown/Space to turn pages, F for
  // fullscreen, Escape to close popovers/drawers then exit fullscreen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (e.key === "Escape") {
        if (selectionDraft) setSelectionDraft(null);
        else if (tocOpen) setTocOpen(false);
        else if (highlightsOpen) setHighlightsOpen(false);
        else if (isFullscreen) setIsFullscreen(false);
        return;
      }
      if (
        (e.key === "f" || e.key === "F") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        setIsFullscreen((v) => !v);
        return;
      }
      if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        handleNextPage();
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        handlePrevPage();
      } else if (e.key === " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) handlePrevPage();
        else handleNextPage();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    handleNextPage,
    handlePrevPage,
    highlightsOpen,
    isFullscreen,
    selectionDraft,
    tocOpen,
  ]);

  function changeFontSize(delta: number) {
    // Keep reader at the same proportional spot when reflowing pages.
    pendingLandingRef.current = "restore";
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

  function handleBodyMouseUp() {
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
      top: Math.max(54, rect.top - 48),
      left: Math.max(
        110,
        Math.min(window.innerWidth - 110, rect.left + rect.width / 2),
      ),
    });
  }

  function handleBodyClick(e: React.MouseEvent<HTMLDivElement>) {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const target = e.target as HTMLElement | null;
    const mark = target?.closest("mark[data-book-hl]");
    if (mark) {
      setHighlightsOpen(true);
      setTocOpen(false);
    }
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
      <div
        className={cn(
          "flex items-center justify-center bg-paper text-sm text-ink-4",
          isFullscreen ? "fixed inset-0 z-50" : "flex-1",
        )}
      >
        Loading book…
      </div>
    );
  }

  if (book === null) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-3 bg-paper text-center",
          isFullscreen ? "fixed inset-0 z-50" : "flex-1",
        )}
      >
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
    totalPages > 1
      ? pageIndex / (totalPages - 1)
      : book.chapterCount > 0
        ? 1
        : 0;
  const bookProgressPct =
    book.chapterCount > 0
      ? Math.min(
          100,
          Math.round(((chapterIndex + chapterPct) / book.chapterCount) * 100),
        )
      : 0;
  const canGoPrev = pageIndex > 0 || chapterIndex > 0;
  const canGoNext =
    pageIndex < totalPages - 1 || chapterIndex < book.chapterCount - 1;

  return (
    <div
      data-testid="book-reader"
      className={
        isFullscreen
          ? "fixed inset-0 z-50 flex min-w-0 flex-col overflow-hidden bg-paper"
          : "relative flex min-w-0 flex-1 flex-col overflow-hidden bg-paper"
      }
    >
      {/* Slim immersive reader bar */}
      <header className="flex shrink-0 items-center gap-2 border-b border-rule px-3 py-2 sm:gap-3 sm:px-5">
        <button
          type="button"
          onClick={() => navigate("/books")}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          <ArrowLeft size={13} />
          <span className="hidden sm:inline">Books</span>
        </button>

        <div className="min-w-0 flex-1 truncate font-display text-sm font-medium text-ink">
          {book.title}
          {book.author ? (
            <span className="ml-2 hidden font-sans text-[11px] font-normal text-ink-4 md:inline">
              {book.author}
            </span>
          ) : null}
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

        {/* Kokoro Listen button */}
        <NoteListenButton
          status={tts.status}
          disabled={!chapter}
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

        {/* Fullscreen toggle (defaults to fullscreen, matches Whiteboard) */}
        <button
          type="button"
          onClick={() => setIsFullscreen((v) => !v)}
          title={isFullscreen ? "Exit fullscreen (Esc / F)" : "Fullscreen (F)"}
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
      </header>

      {/* Main paginated reading stage */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
        <div className="relative flex min-h-0 flex-1 items-stretch justify-center overflow-hidden px-4 pb-14 pt-6 sm:px-14 sm:pb-14 sm:pt-9">
          {/* Quiet left page-turn chevron */}
          <button
            type="button"
            disabled={!canGoPrev}
            onClick={handlePrevPage}
            aria-label="Previous page"
            className="hidden h-full w-10 shrink-0 items-center justify-center rounded-lg text-ink-4/60 transition-colors hover:bg-paper-2/60 hover:text-ink disabled:cursor-default disabled:opacity-0 sm:flex"
          >
            <ChevronLeft size={20} />
          </button>

          {!chapter ? (
            <div className="flex flex-1 items-center justify-center text-sm text-ink-4">
              Loading page…
            </div>
          ) : (
            <div
              ref={pageViewportRef}
              onMouseUp={handleBodyMouseUp}
              onMouseDown={() => setSelectionDraft(null)}
              onClick={handleBodyClick}
              className="relative h-full w-full max-w-[68ch] overflow-hidden"
            >
              <div
                ref={bodyRef}
                data-testid="book-chapter-body"
                style={{
                  fontSize: `${fontSize}px`,
                  width: pageWidth > 0 ? `${pageWidth}px` : "100%",
                  columnWidth: pageWidth > 0 ? `${pageWidth}px` : undefined,
                  columnGap: `${PAGE_GAP}px`,
                  columnFill: "auto",
                  height: "100%",
                  boxSizing: "border-box",
                  paddingBottom: "4px",
                }}
                className="book-reader-body selection:bg-hl-amber/80"
              />
            </div>
          )}

          {/* Quiet right page-turn chevron */}
          <button
            type="button"
            disabled={!canGoNext}
            onClick={handleNextPage}
            aria-label="Next page"
            className="hidden h-full w-10 shrink-0 items-center justify-center rounded-lg text-ink-4/60 transition-colors hover:bg-paper-2/60 hover:text-ink disabled:cursor-default disabled:opacity-0 sm:flex"
          >
            <ChevronRight size={20} />
          </button>
        </div>

        {/* Calm minimal page footer with exact tracking */}
        <footer className="flex shrink-0 flex-col bg-paper">
          <div className="h-[2px] w-full bg-paper-3">
            <div
              className="h-full bg-accent/80 transition-[width] duration-300"
              style={{ width: `${bookProgressPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-2 sm:px-6">
            <button
              type="button"
              disabled={!canGoPrev}
              onClick={handlePrevPage}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronLeft size={13} />
              <span>Prev</span>
            </button>

            <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums text-ink-4">
              <span data-testid="book-page-indicator" className="text-ink-3">
                Page {pageIndex + 1} of {totalPages}
              </span>
              <span aria-hidden="true">·</span>
              <span className="hidden sm:inline">
                Ch {chapterIndex + 1} / {book.chapterCount}
              </span>
              <span className="hidden sm:inline" aria-hidden="true">
                ·
              </span>
              <span>{bookProgressPct}%</span>
            </div>

            <button
              type="button"
              disabled={!canGoNext}
              onClick={handleNextPage}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
            >
              <span>Next</span>
              <ChevronRight size={13} />
            </button>
          </div>
        </footer>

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
          className="bottom-14"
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
                    onClick={() => goToChapter(entry.index, "first")}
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
                            bodyRef.current
                          ) {
                            const range = findRangeForHighlight(
                              bodyRef.current,
                              hl,
                            );
                            if (range) flipToRange(range, false);
                          } else {
                            goToChapter(hl.chapterIndex, { highlight: hl });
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
