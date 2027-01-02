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
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Headphones,
  Highlighter,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  Moon,
  Pause,
  Plus,
  Sun,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  useTtsAudio,
  type TtsViewAttachment,
} from "@/contexts/TtsAudioContext";
import { formatChars, type TtsEngine } from "@/lib/tts/cloudTts";
import { buildCleanBookChapterHtml } from "@/lib/tts/bookSpeech";
import {
  applyAppearanceSettings,
  readStoredAppearance,
  safeWriteAppearance,
  type AppTheme,
} from "@/lib/appearance";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePaneLayout } from "@/contexts/PaneLayoutContext";
import { isDesktopApp } from "@/lib/desktop";
import { useAppStore } from "@/store";
import {
  EqualizerBars,
  NoteListenButton,
} from "@/components/NoteDetail/NoteTtsDock";
import { IosBackButton } from "@/components/mobile/IosNavBar";
import { IosActionSheet, IosSheet } from "@/components/mobile/IosSheet";
import { IosInsetGroup } from "@/components/mobile/IosInsetGroup";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import {
  BOOK_HIGHLIGHT_COLORS,
  applyBookHighlightMarks,
  applyBookmarkMarker,
  createRangeFromOffsets,
  findRangeForBookmark,
  findRangeForHighlight,
  getFirstVisibleWordBookmark,
  getSelectionOffsetsInContainer,
  getWordBookmarkAtPoint,
  type BookBookmarkLike,
  type BookHighlightColor,
  type BookHighlightLike,
} from "@/lib/bookHighlights";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { BookmarkRibbon } from "@/components/BookmarkRibbon";
import { PaperDogEar } from "@/components/PaperDogEar";

const FONT_SIZE_KEY = "marginalia.bookFontSize";
const PAGE_GAP = 64;

type BookHighlightDoc = BookHighlightLike & {
  _id: Id<"bookHighlights">;
  chapterIndex: number;
  chapterTitle: string;
  note?: string;
  createdAt: number;
};

type BookBookmarkDoc = BookBookmarkLike & {
  chapterIndex: number;
  chapterTitle: string;
  pageHint?: number;
  updatedAt: number;
};

type SelectionDraft = {
  text: string;
  startOffset: number;
  endOffset: number;
  top: number;
  left: number;
};

type PendingLeaveAction =
  | { type: "books" }
  | { type: "click"; target: HTMLElement }
  | null;

function readSavedFontSize(): number {
  try {
    const raw = Number(localStorage.getItem(FONT_SIZE_KEY));
    if (Number.isFinite(raw) && raw >= 14 && raw <= 26) return raw;
  } catch {
    // Ignore storage failures.
  }
  return 18;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable
  );
}

function makeSnippetAround(
  fullText: string,
  start: number,
  end: number,
): string {
  const snipStart = Math.max(0, start - 36);
  const snipEnd = Math.min(fullText.length, end + 44);
  const raw = fullText.slice(snipStart, snipEnd).replace(/\s+/g, " ").trim();
  return `${snipStart > 0 ? "…" : ""}${raw}${snipEnd < fullText.length ? "…" : ""}`;
}

export function BookReader({
  bookId,
  onBack,
}: {
  bookId: Id<"books">;
  onBack?: () => void;
}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { inSidePanel } = usePaneLayout();
  const sidePanelOpen = useAppStore((s) => s.sidePanelOpen);
  const reserveWebToggleSpace =
    !isMobile && !inSidePanel && !isDesktopApp() && !sidePanelOpen;
  const [mobileChromeVisible, setMobileChromeVisible] = useState(true);
  const [mobileAppearanceOpen, setMobileAppearanceOpen] = useState(false);
  const [mobileTheme, setMobileTheme] = useState<AppTheme>(
    () => readStoredAppearance().theme,
  );
  const touchSwipeStartRef = useRef<{
    x: number;
    y: number;
    time: number;
  } | null>(null);
  const openSettings = useAppStore((s) => s.openSettings);
  const tts = useTtsAudio();
  const saveTtsConfig = useMutation(api.tts.saveConfig);
  const book = useQuery(api.books.byId, { id: bookId });
  const rawHighlights = useQuery(api.books.listHighlights, { bookId });
  const bookHighlights = useMemo(
    () => (rawHighlights ?? []) as BookHighlightDoc[],
    [rawHighlights],
  );

  const updateProgress = useMutation(api.books.updateProgress);
  const setBookmark = useMutation(api.books.setBookmark);
  const clearBookmark = useMutation(api.books.clearBookmark);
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
  const [bookmarkMenuOpen, setBookmarkMenuOpen] = useState(false);
  const [pickingBookmark, setPickingBookmark] = useState(false);
  const [fontSize, setFontSize] = useState<number>(readSavedFontSize);
  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(
    null,
  );
  const [editingNoteId, setEditingNoteId] =
    useState<Id<"bookHighlights"> | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  // Leave reminder state (guard leaving book or closing tab without bookmark).
  const [bookmarkReminderNeeded, setBookmarkReminderNeeded] = useState(false);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<PendingLeaveAction>(null);
  const bypassLeaveGuardRef = useRef(false);

  // Pagination & tactile page-turn animation state
  const [pageWidth, setPageWidth] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [turnAnim, setTurnAnim] = useState<{
    dir: "next" | "prev";
    key: number;
  } | null>(null);
  const turnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const turnCounterRef = useRef(0);

  const pageViewportRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTtsResumeRef = useRef<{
    chapter: number;
    paragraph: number;
    chunk: number;
  } | null>(null);
  const pageIndexRef = useRef(0);
  const totalPagesRef = useRef(1);
  const pageWidthRef = useRef(0);
  const progressPctRef = useRef(0);
  const restoredBookRef = useRef<string | null>(null);
  const savedBookChapterRef = useRef<number>(0);
  const savedBookScrollPctRef = useRef<number>(0);
  const pendingLandingRef = useRef<
    | "restore"
    | "first"
    | "last"
    | { highlight: BookHighlightDoc }
    | { bookmark: BookBookmarkDoc }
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

  // Initialize chapter index from live audio (if THIS book is currently playing)
  // or from the book's saved progress once per book.
  useEffect(() => {
    if (!book || initializedBookId === book._id) return;
    const activeForThisBook =
      tts.source?.kind === "book" &&
      tts.source.bookId === book._id &&
      tts.status !== "idle"
        ? tts.source
        : null;
    const savedChapter = activeForThisBook
      ? activeForThisBook.chapterIndex
      : (book.currentChapter ?? 0);
    const savedPct = activeForThisBook ? 0 : (book.currentScrollPct ?? 0);
    savedBookChapterRef.current = savedChapter;
    savedBookScrollPctRef.current = savedPct;
    setChapterIndex(savedChapter);
    progressPctRef.current = savedPct;
    pendingLandingRef.current = "restore";
    restoredBookRef.current = null;
    setBookmarkReminderNeeded(false);
    setInitializedBookId(book._id);
  }, [book, initializedBookId, tts.source, tts.status]);

  const chapter = useQuery(
    api.books.getChapter,
    book ? { bookId, index: chapterIndex } : "skip",
  );

  const chapterHighlights = useMemo(
    () => bookHighlights.filter((h) => h.chapterIndex === chapterIndex),
    [bookHighlights, chapterIndex],
  );

  const savedBookmark = (book?.bookmark ?? null) as BookBookmarkDoc | null;
  const chapterBookmark = useMemo(
    () =>
      savedBookmark && savedBookmark.chapterIndex === chapterIndex
        ? savedBookmark
        : null,
    [savedBookmark, chapterIndex],
  );

  // Single cleaned HTML string with exactly ONE chapter title at the top and
  // zero duplicate EPUB headings or nested blockquote bars.
  const chapterHtml = chapter?.html;
  const chapterTitle = chapter?.title;
  const fullChapterHtml = useMemo(() => {
    if (chapterHtml === undefined || chapterTitle === undefined) return "";
    return buildCleanBookChapterHtml(chapterHtml, chapterTitle);
  }, [chapterHtml, chapterTitle]);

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
      if (turnTimerRef.current) clearTimeout(turnTimerRef.current);
    };
  }, []);

  const triggerTurnAnim = useCallback((dir: "next" | "prev") => {
    if (turnTimerRef.current) clearTimeout(turnTimerRef.current);
    turnCounterRef.current += 1;
    setTurnAnim({ dir, key: turnCounterRef.current });
    turnTimerRef.current = setTimeout(() => {
      setTurnAnim(null);
    }, 380);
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
    (
      nextPage: number,
      opts?: { animate?: boolean; save?: boolean; markUnread?: boolean },
    ) => {
      const prev = pageIndexRef.current;
      const clamped = applyScrollToPage(nextPage, false);
      if (opts?.animate && clamped !== prev) {
        triggerTurnAnim(clamped > prev ? "next" : "prev");
      }
      const pct =
        totalPagesRef.current > 1 ? clamped / (totalPagesRef.current - 1) : 0;
      progressPctRef.current = pct;
      if (opts?.save !== false) {
        persistProgress(chapterIndex, pct);
      }
      if (opts?.markUnread && clamped !== prev) {
        setBookmarkReminderNeeded(true);
      }
    },
    [applyScrollToPage, chapterIndex, persistProgress, triggerTurnAnim],
  );

  const flipToRange = useCallback(
    (range: Range, animate = false) => {
      const vp = pageViewportRef.current;
      const width = pageWidthRef.current;
      if (!vp || width <= 0) return;
      const stride = width + PAGE_GAP;
      const vpRect = vp.getBoundingClientRect();
      const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const absLeft = rect.left - vpRect.left + vp.scrollLeft;
      const targetPage = Math.max(
        0,
        Math.min(
          Math.max(0, totalPagesRef.current - 1),
          Math.floor((absLeft + 8) / stride),
        ),
      );
      if (targetPage !== pageIndexRef.current) {
        flipToPage(targetPage, { animate });
      }
    },
    [flipToPage],
  );

  const isThisBookActive =
    tts.source?.kind === "book" &&
    tts.source.bookId === bookId &&
    tts.status !== "idle";
  const isThisChapterActive =
    isThisBookActive &&
    tts.source?.kind === "book" &&
    tts.source.chapterIndex === chapterIndex;
  const thisChapterTtsStatus = isThisChapterActive ? tts.status : "idle";
  const otherPlayingTitle =
    !isThisChapterActive && tts.source && tts.status !== "idle"
      ? tts.source.kind === "book"
        ? `${tts.source.bookTitle} · Ch ${tts.source.chapterIndex + 1}`
        : tts.source.title
      : undefined;

  // Scoped to THIS book only — listening to an unrelated note or different book
  // does not suppress the manual reading bookmark reminder for this book.
  const isThisBookAudioPausedOrActive = useMemo(
    () =>
      isThisBookActive ||
      (book?.ttsChunk !== undefined && book?.ttsChapter !== undefined),
    [book?.ttsChapter, book?.ttsChunk, isThisBookActive],
  );

  const {
    registerView: registerTtsView,
    unregisterView: unregisterTtsView,
    refreshViewDomMaps: refreshTtsViewDomMaps,
    focusCurrentWord: focusTtsCurrentWord,
    clearJumpRequest: clearTtsJumpRequest,
    playBookChapter: playTtsBookChapter,
  } = tts;

  // Attach this book chapter's rendered DOM to the global audio engine while
  // visible so live word highlighting and auto page-turning work seamlessly,
  // and detach cleanly (without stopping audio!) when browsing away or closing.
  useEffect(() => {
    if (!chapter || !fullChapterHtml) return;
    const key = `book:${bookId}:${chapterIndex}`;
    const attachment: TtsViewAttachment = {
      key,
      getRoot: () => bodyRef.current,
      onWordRange: (range) => flipToRange(range, true),
      getPageHint: () => pageIndexRef.current + 1,
      getScrollPct: () => progressPctRef.current,
      onChapterAdvance: (nextChapterIdx) => {
        pendingLandingRef.current = "first";
        setChapterIndex(nextChapterIdx);
      },
    };
    registerTtsView(attachment);
    return () => unregisterTtsView(key, attachment);
  }, [
    bookId,
    chapter,
    chapterIndex,
    flipToRange,
    fullChapterHtml,
    registerTtsView,
    unregisterTtsView,
  ]);

  // Honor "jump to active book" clicks from the global dock when BookReader is
  // already open on another chapter or another page of the same book.
  useEffect(() => {
    const req = tts.jumpRequest;
    if (!req || req.bookId !== bookId) return;
    clearTtsJumpRequest(req.seq);
    if (req.chapterIndex !== chapterIndex) {
      pendingLandingRef.current = "first";
      setChapterIndex(req.chapterIndex);
    } else {
      focusTtsCurrentWord();
    }
  }, [
    bookId,
    chapterIndex,
    clearTtsJumpRequest,
    focusTtsCurrentWord,
    tts.jumpRequest,
  ]);

  // Step 1: Inject clean chapter HTML directly into bodyRef whenever chapter changes.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    body.innerHTML = fullChapterHtml;
    setSelectionDraft(null);
  }, [fullChapterHtml]);

  // Step 2: Paint saved book highlights (<mark>) + manual word bookmark ribbon
  // (<span>), then refresh global TTS DOM maps so live word highlighting stays exact.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || !chapter) return;
    applyBookHighlightMarks(body, chapterHighlights);
    applyBookmarkMarker(body, chapterBookmark);
    refreshTtsViewDomMaps(`book:${bookId}:${chapterIndex}`);
  }, [
    bookId,
    chapter,
    chapterIndex,
    fullChapterHtml,
    chapterHighlights,
    chapterBookmark,
    refreshTtsViewDomMaps,
  ]);

  // Once pagination width is measured for an actively playing chapter, snap to
  // the exact spoken word's page immediately (e.g. when returning from Notes).
  useEffect(() => {
    if (!isThisChapterActive || !chapter || !fullChapterHtml || pageWidth <= 0)
      return;
    refreshTtsViewDomMaps(`book:${bookId}:${chapterIndex}`);
  }, [
    bookId,
    chapter,
    chapterIndex,
    fullChapterHtml,
    isThisChapterActive,
    pageWidth,
    refreshTtsViewDomMaps,
  ]);

  // Resume pending audiobook playback automatically once the target chapter renders.
  useEffect(() => {
    const pending = pendingTtsResumeRef.current;
    if (!pending || !book || !chapter || chapter.index !== pending.chapter)
      return;
    if (!fullChapterHtml || pageWidth <= 0) return;
    pendingTtsResumeRef.current = null;
    void playTtsBookChapter({
      bookId: book._id,
      bookTitle: book.title,
      bookAuthor: book.author,
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      chapterCount: book.chapterCount,
      fullChapterHtml,
      startParagraph: pending.paragraph,
      startChunk: pending.chunk,
    });
  }, [book, chapter, fullChapterHtml, pageWidth, playTtsBookChapter]);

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
  // and land on the exact saved page (or highlight / bookmark / first / last page).
  useLayoutEffect(() => {
    const vp = pageViewportRef.current;
    const body = bodyRef.current;
    if (!vp || !body || !chapter || pageWidth <= 0) return;

    const measure = () => {
      const stride = pageWidth + PAGE_GAP;
      const computed = Math.max(
        1,
        Math.ceil((body.scrollWidth + PAGE_GAP - 8) / stride),
      );
      totalPagesRef.current = computed;
      setTotalPages(computed);

      const jumpToRangeOnPage = (range: Range | null) => {
        if (!range) {
          applyScrollToPage(0, false);
          return;
        }
        vp.scrollLeft = 0;
        const vpRect = vp.getBoundingClientRect();
        const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
        const target = Math.max(
          0,
          Math.min(
            computed - 1,
            Math.floor((rect.left - vpRect.left + 8) / stride),
          ),
        );
        const pct = computed > 1 ? target / (computed - 1) : 0;
        progressPctRef.current = pct;
        applyScrollToPage(target, false);
      };

      const landing = pendingLandingRef.current;
      if (landing === "restore") {
        const key = `${book?._id ?? ""}:${chapter.index}`;
        if (restoredBookRef.current !== key) {
          restoredBookRef.current = key;
          const pct =
            chapter.index === savedBookChapterRef.current
              ? savedBookScrollPctRef.current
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
      } else if (typeof landing === "object" && "highlight" in landing) {
        pendingLandingRef.current = "restore";
        restoredBookRef.current = `${book?._id ?? ""}:${chapter.index}`;
        jumpToRangeOnPage(findRangeForHighlight(body, landing.highlight));
      } else if (typeof landing === "object" && "bookmark" in landing) {
        pendingLandingRef.current = "restore";
        restoredBookRef.current = `${book?._id ?? ""}:${chapter.index}`;
        jumpToRangeOnPage(findRangeForBookmark(body, landing.bookmark));
      }
    };

    measure();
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
    chapter,
    fontSize,
    fullChapterHtml,
    pageWidth,
    isFullscreen,
  ]);

  // Guard closing the tab/window when the user hasn't placed/acknowledged a bookmark.
  // When THIS book's audio is paused/active, the global audio provider handles
  // saving its bookmark & progress automatically with NO prompt.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isThisBookAudioPausedOrActive) {
        return;
      }
      if (bookmarkReminderNeeded && !bypassLeaveGuardRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [bookmarkReminderNeeded, isThisBookAudioPausedOrActive]);

  // Intercept in-app navigation clicks (e.g. Sidebar / TopNav links when not
  // fullscreen) so the bookmark reminder shows before leaving the book —
  // unless THIS book's audio is paused/active (in which case audio keeps playing
  // seamlessly and no modal interrupts the user!).
  useEffect(() => {
    if (!bookmarkReminderNeeded || isThisBookAudioPausedOrActive) return;
    const onCaptureClick = (e: MouseEvent) => {
      if (bypassLeaveGuardRef.current) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      // Ignore clicks inside the reader itself, the global audio dock, or dialogs/popovers.
      if (target.closest('[data-testid="book-reader"]')) return;
      if (target.closest('[data-testid="note-tts-dock"]')) return;
      if (
        target.closest('[role="dialog"], [data-radix-popper-content-wrapper]')
      )
        return;
      const navTrigger = target.closest(
        '[data-testid="sidebar"] button, [data-testid="sidebar"] a, header button, header a',
      ) as HTMLElement | null;
      if (!navTrigger) return;
      e.preventDefault();
      e.stopPropagation();
      setPendingLeave({ type: "click", target: navTrigger });
      setLeaveModalOpen(true);
    };
    document.addEventListener("click", onCaptureClick, true);
    return () => document.removeEventListener("click", onCaptureClick, true);
  }, [bookmarkReminderNeeded, isThisBookAudioPausedOrActive]);

  const goToChapter = useCallback(
    (
      nextIndex: number,
      landing:
        | "first"
        | "last"
        | { highlight: BookHighlightDoc }
        | { bookmark: BookBookmarkDoc } = "first",
      markUnread = false,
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
      if (markUnread && clamped !== chapterIndex) {
        setBookmarkReminderNeeded(true);
      }
    },
    [book, chapterIndex, persistProgress],
  );

  const handlePrevPage = useCallback(() => {
    setSelectionDraft(null);
    if (pageIndexRef.current > 0) {
      flipToPage(pageIndexRef.current - 1, { animate: true, markUnread: true });
    } else if (chapterIndex > 0) {
      triggerTurnAnim("prev");
      goToChapter(chapterIndex - 1, "last", true);
    }
  }, [chapterIndex, flipToPage, goToChapter, triggerTurnAnim]);

  const handleNextPage = useCallback(() => {
    setSelectionDraft(null);
    if (pageIndexRef.current < totalPagesRef.current - 1) {
      flipToPage(pageIndexRef.current + 1, { animate: true, markUnread: true });
    } else if (book && chapterIndex < book.chapterCount - 1) {
      triggerTurnAnim("next");
      goToChapter(chapterIndex + 1, "first", true);
    }
  }, [book, chapterIndex, flipToPage, goToChapter, triggerTurnAnim]);

  const goBackToBooks = useCallback(() => {
    if (onBack) onBack();
    else navigate("/books");
  }, [navigate, onBack]);

  const requestBackToBooks = useCallback(() => {
    // If THIS book's audio is playing or paused, leave immediately with NO
    // reminder prompt — audio keeps playing in the background and its bookmark
    // & progress continue updating automatically!
    if (isThisBookAudioPausedOrActive) {
      goBackToBooks();
      return;
    }
    if (bookmarkReminderNeeded && !bypassLeaveGuardRef.current) {
      setPendingLeave({ type: "books" });
      setLeaveModalOpen(true);
      return;
    }
    goBackToBooks();
  }, [bookmarkReminderNeeded, goBackToBooks, isThisBookAudioPausedOrActive]);

  const executePendingLeave = useCallback(
    (action: PendingLeaveAction) => {
      bypassLeaveGuardRef.current = true;
      setLeaveModalOpen(false);
      setPendingLeave(null);
      if (book) tts.clearLastSpokenBookWord(book._id);
      setBookmarkReminderNeeded(false);
      if (!action || action.type === "books") {
        goBackToBooks();
        return;
      }
      // Replay the intercepted navigation click cleanly.
      setTimeout(() => {
        action.target.click();
        bypassLeaveGuardRef.current = false;
      }, 0);
    },
    [book, goBackToBooks, tts],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (e.key === "Escape") {
        if (pickingBookmark) setPickingBookmark(false);
        else if (selectionDraft) setSelectionDraft(null);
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
      if (leaveModalOpen) return;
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
    leaveModalOpen,
    pickingBookmark,
    selectionDraft,
    tocOpen,
  ]);

  function changeFontSize(delta: number) {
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

  async function saveWordBookmark(bm: {
    wordText: string;
    snippet: string;
    startOffset: number;
    endOffset: number;
  }): Promise<boolean> {
    if (!book || !chapter) return false;
    try {
      await setBookmark({
        id: book._id,
        chapterIndex,
        chapterTitle: chapter.title,
        wordText: bm.wordText,
        snippet: bm.snippet,
        startOffset: bm.startOffset,
        endOffset: bm.endOffset,
        pageHint: pageIndexRef.current + 1,
      });
      // Clear last spoken word so leaving after placing a manual bookmark
      // never overwrites the user's explicit word choice.
      tts.clearLastSpokenBookWord(book._id);
      setBookmarkReminderNeeded(false);
      setPickingBookmark(false);
      setBookmarkMenuOpen(false);
      toast.success(`Bookmarked at “${bm.wordText}”`);
      return true;
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save bookmark."));
      return false;
    }
  }

  async function handleBookmarkFirstWordOnPage(): Promise<boolean> {
    if (!bodyRef.current || !pageViewportRef.current) return false;
    const bm = getFirstVisibleWordBookmark(
      bodyRef.current,
      pageViewportRef.current,
    );
    if (!bm) {
      toast.error("Could not detect a word on this page.");
      return false;
    }
    return await saveWordBookmark(bm);
  }

  async function handleRemoveBookmark() {
    if (!book) return;
    try {
      await clearBookmark({ id: book._id });
      setBookmarkMenuOpen(false);
      toast.success("Bookmark removed");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not remove bookmark."));
    }
  }

  function handleJumpToBookmark() {
    if (!savedBookmark) return;
    setBookmarkMenuOpen(false);
    if (savedBookmark.chapterIndex === chapterIndex && bodyRef.current) {
      const range = findRangeForBookmark(bodyRef.current, savedBookmark);
      if (range) flipToRange(range, true);
    } else {
      goToChapter(savedBookmark.chapterIndex, { bookmark: savedBookmark });
    }
  }

  function handleListenClick() {
    if (!book || !chapter || !fullChapterHtml) return;

    // If THIS book & chapter is currently loaded in the global player, toggle play/pause.
    if (isThisChapterActive) {
      tts.togglePlayPause();
      return;
    }

    // If THIS book is currently playing/paused on a DIFFERENT chapter, clicking
    // Listen in the header switches playback to this chapter.
    if (isThisBookActive) {
      void tts.playBookChapter({
        bookId: book._id,
        bookTitle: book.title,
        bookAuthor: book.author,
        chapterIndex: chapter.index,
        chapterTitle: chapter.title,
        chapterCount: book.chapterCount,
        fullChapterHtml,
        startParagraph: 0,
      });
      return;
    }

    // Otherwise, if this book has a saved paused audiobook position, resume right there!
    if (book.ttsChunk !== undefined && book.ttsChapter !== undefined) {
      if (book.ttsChapter !== chapterIndex) {
        pendingTtsResumeRef.current = {
          chapter: book.ttsChapter,
          paragraph: book.ttsParagraph ?? 0,
          chunk: book.ttsChunk,
        };
        pendingLandingRef.current = "first";
        setChapterIndex(book.ttsChapter);
      } else {
        void tts.playBookChapter({
          bookId: book._id,
          bookTitle: book.title,
          bookAuthor: book.author,
          chapterIndex: chapter.index,
          chapterTitle: chapter.title,
          chapterCount: book.chapterCount,
          fullChapterHtml,
          startParagraph: book.ttsParagraph ?? 0,
          startChunk: book.ttsChunk,
        });
      }
      return;
    }

    void tts.playBookChapter({
      bookId: book._id,
      bookTitle: book.title,
      bookAuthor: book.author,
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      chapterCount: book.chapterCount,
      fullChapterHtml,
      startParagraph: 0,
    });
  }

  function handleBodyMouseUp(e: React.MouseEvent<HTMLDivElement>) {
    if (pickingBookmark) return;
    // When THIS chapter's audio is active and user double-clicks a word, jump narration
    // directly in onDoubleClick without flashing the highlight/bookmark toolbar.
    const ttsActiveForJump =
      isThisChapterActive &&
      (tts.status === "playing" ||
        tts.status === "paused" ||
        tts.status === "synthesizing");
    if (ttsActiveForJump && e.detail >= 2) {
      setSelectionDraft(null);
      return;
    }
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
        145,
        Math.min(window.innerWidth - 145, rect.left + rect.width / 2),
      ),
    });
  }

  async function handleBodyDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    const ttsActiveForJump =
      isThisChapterActive &&
      (tts.status === "playing" ||
        tts.status === "paused" ||
        tts.status === "synthesizing");
    if (
      pickingBookmark ||
      !ttsActiveForJump ||
      !bodyRef.current ||
      !book ||
      !chapter ||
      !fullChapterHtml
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    setSelectionDraft(null);
    window.getSelection()?.removeAllRanges();

    const bm = getWordBookmarkAtPoint(bodyRef.current, e.clientX, e.clientY);
    if (!bm) return;
    const range = createRangeFromOffsets(
      bodyRef.current,
      bm.startOffset,
      bm.endOffset,
    );
    if (!range) return;
    await tts.playBookFromRange({
      bookId: book._id,
      bookTitle: book.title,
      bookAuthor: book.author,
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      chapterCount: book.chapterCount,
      fullChapterHtml,
      root: bodyRef.current,
      targetRange: range,
    });
  }

  async function handleListenFromSelection() {
    if (
      !selectionDraft ||
      !bodyRef.current ||
      !book ||
      !chapter ||
      !fullChapterHtml
    )
      return;
    const range = createRangeFromOffsets(
      bodyRef.current,
      selectionDraft.startOffset,
      selectionDraft.endOffset,
    );
    window.getSelection()?.removeAllRanges();
    setSelectionDraft(null);
    if (!range) return;
    await tts.playBookFromRange({
      bookId: book._id,
      bookTitle: book.title,
      bookAuthor: book.author,
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      chapterCount: book.chapterCount,
      fullChapterHtml,
      root: bodyRef.current,
      targetRange: range,
    });
  }

  function handleBodyClick(e: React.MouseEvent<HTMLDivElement>) {
    if (pickingBookmark && bodyRef.current) {
      e.preventDefault();
      e.stopPropagation();
      const bm = getWordBookmarkAtPoint(bodyRef.current, e.clientX, e.clientY);
      if (bm) void saveWordBookmark(bm);
      return;
    }
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("span[data-book-bookmark]")) {
      setBookmarkMenuOpen(true);
      return;
    }
    if (target?.closest("mark[data-book-hl]")) {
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

  async function handleBookmarkFromSelection() {
    if (!selectionDraft || !bodyRef.current) return;
    const fullText = bodyRef.current.textContent ?? "";
    const firstWord =
      selectionDraft.text.split(/\s+/)[0] || selectionDraft.text;
    const snippet = makeSnippetAround(
      fullText,
      selectionDraft.startOffset,
      selectionDraft.endOffset,
    );
    window.getSelection()?.removeAllRanges();
    setSelectionDraft(null);
    await saveWordBookmark({
      wordText: firstWord,
      snippet,
      startOffset: selectionDraft.startOffset,
      endOffset: selectionDraft.startOffset + firstWord.length,
    });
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
      toast.success("Book highlight moved to Archive");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not delete highlight."));
    }
  }

  // Touch selection helper on iOS: Safari fires `selectionchange` as handles drag.
  useEffect(() => {
    if (!isMobile || pickingBookmark) return;
    let timer: number | null = null;
    const onSelectionChange = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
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
        const below = rect.bottom + 14;
        const above = rect.top - 52;
        const top =
          above >= 64
            ? above
            : Math.min(window.innerHeight - 110, Math.max(64, below));
        setSelectionDraft({
          ...info,
          top,
          left: Math.max(
            136,
            Math.min(window.innerWidth - 136, rect.left + rect.width / 2),
          ),
        });
      }, 220);
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [isMobile, pickingBookmark]);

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
          onClick={goBackToBooks}
          className="text-xs text-accent hover:underline"
        >
          Back to Books
        </button>
      </div>
    );
  }

  const hasSavedTtsResume =
    !isThisBookActive &&
    book.ttsChunk !== undefined &&
    book.ttsChapter !== undefined;
  const resumeLabel = hasSavedTtsResume
    ? book.ttsChapter === chapterIndex
      ? "Paused"
      : `Paused · Ch ${(book.ttsChapter ?? 0) + 1}`
    : undefined;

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

  function handleMobileThemeSelect(nextTheme: AppTheme) {
    setMobileTheme(nextTheme);
    const current = readStoredAppearance();
    safeWriteAppearance(nextTheme, current.typography);
    applyAppearanceSettings(nextTheme, current.typography);
  }

  function handleMobileStageTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length !== 1 || pickingBookmark) return;
    const t = e.touches[0];
    if (!t) return;
    touchSwipeStartRef.current = {
      x: t.clientX,
      y: t.clientY,
      time: Date.now(),
    };
  }

  function handleMobileStageTouchEnd(e: React.TouchEvent<HTMLDivElement>) {
    const start = touchSwipeStartRef.current;
    touchSwipeStartRef.current = null;
    if (!start || pickingBookmark) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const dt = Date.now() - start.time;

    // Horizontal swipe turns pages smoothly.
    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 650) {
      if (dx < 0 && canGoNext) handleNextPage();
      else if (dx > 0 && canGoPrev) handlePrevPage();
      return;
    }

    // Crisp tap zones (Apple Books): outer 22% turns pages, center 56% toggles chrome.
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && dt < 320) {
      const target = e.target as HTMLElement | null;
      if (target?.closest("a, button, mark, .book-word-bookmark")) return;
      const w = window.innerWidth || 390;
      const ratio = t.clientX / w;
      if (ratio < 0.22) {
        if (canGoPrev) handlePrevPage();
      } else if (ratio > 0.78) {
        if (canGoNext) handleNextPage();
      } else {
        setMobileChromeVisible((v) => !v);
      }
    }
  }

  if (isMobile) {
    const ttsBusy =
      thisChapterTtsStatus === "loading-model" ||
      thisChapterTtsStatus === "synthesizing";
    const ttsActive =
      thisChapterTtsStatus === "playing" ||
      thisChapterTtsStatus === "paused" ||
      hasSavedTtsResume;

    return (
      <div
        data-testid="book-reader"
        className="fixed inset-0 z-50 flex min-h-0 min-w-0 flex-col overflow-hidden bg-paper"
      >
        {/* Top Frosted Reader Chrome (toggles smoothly on center tap) */}
        <header
          className={cn(
            "ios-chrome ios-glass ios-hairline-b pt-safe absolute inset-x-0 top-0 z-30 transition-all duration-200 ease-[cubic-bezier(0.32,0.72,0,1)]",
            mobileChromeVisible || pickingBookmark
              ? "translate-y-0 opacity-100"
              : "pointer-events-none -translate-y-full opacity-0",
          )}
        >
          <div className="flex h-[44px] items-center justify-between gap-2 px-3">
            <IosBackButton label="Books" onClick={requestBackToBooks} />
            <div className="min-w-0 flex-1 truncate text-center font-display text-[15px] font-semibold text-ink">
              {book.title}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                data-testid="book-bookmark-toggle"
                onClick={() => setBookmarkMenuOpen(true)}
                aria-label="Reading bookmark"
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full active:bg-paper-2",
                  savedBookmark || pickingBookmark
                    ? "text-accent-2"
                    : "text-ink-2",
                )}
              >
                {savedBookmark ? (
                  <BookmarkCheck size={18} />
                ) : (
                  <Bookmark size={18} />
                )}
              </button>
              <button
                type="button"
                data-testid="mobile-book-appearance"
                onClick={() => setMobileAppearanceOpen(true)}
                aria-label="Reading appearance and voice"
                className="flex h-9 w-9 items-center justify-center rounded-full text-ink-2 active:bg-paper-2"
              >
                <Type size={18} />
              </button>
              <button
                type="button"
                data-testid="note-tts-listen"
                disabled={!chapter}
                onClick={handleListenClick}
                aria-label="Listen aloud"
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full active:bg-paper-2 disabled:opacity-35",
                  ttsActive ? "bg-accent-tint text-accent-2" : "text-ink-2",
                )}
              >
                {ttsBusy ? (
                  <Loader2 size={16} className="animate-spin text-accent" />
                ) : thisChapterTtsStatus === "playing" ? (
                  <EqualizerBars className="h-3 text-accent" />
                ) : hasSavedTtsResume ? (
                  <Pause size={16} className="text-accent" />
                ) : (
                  <Headphones size={18} />
                )}
              </button>
            </div>
          </div>
          {pickingBookmark && (
            <div className="flex items-center justify-between gap-2 border-t border-accent/25 bg-accent-tint/90 px-4 py-2 text-[13px] text-ink">
              <span className="truncate font-medium">
                Tap any word to place your bookmark
              </span>
              <button
                type="button"
                onClick={() => setPickingBookmark(false)}
                className="shrink-0 font-semibold text-accent-2"
              >
                Cancel
              </button>
            </div>
          )}
        </header>

        {/* Full-bleed paginated reading stage with swipe + edge-tap page turning */}
        <div
          onTouchStart={handleMobileStageTouchStart}
          onTouchEnd={handleMobileStageTouchEnd}
          className="book-page-stage relative flex min-h-0 flex-1 flex-col overflow-hidden bg-paper pt-[calc(env(safe-area-inset-top,0px)+48px)] pb-[calc(env(safe-area-inset-bottom,0px)+66px)]"
        >
          <div className="relative flex min-h-0 flex-1 flex-col px-5 pt-2">
            {!chapter ? (
              <div className="flex flex-1 items-center justify-center text-[14px] text-ink-4">
                Loading page…
              </div>
            ) : (
              <div className="relative min-h-0 flex-1 overflow-hidden">
                <div
                  ref={pageViewportRef}
                  onClick={handleBodyClick}
                  className={cn(
                    "relative h-full w-full overflow-hidden",
                    pickingBookmark && "book-picking-bookmark",
                    turnAnim?.dir === "next" && "book-page-enter-next",
                    turnAnim?.dir === "prev" && "book-page-enter-prev",
                  )}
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
                {turnAnim && (
                  <div
                    key={turnAnim.key}
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none absolute inset-0 rounded-sm bg-gradient-to-r from-paper via-paper to-paper-2",
                      turnAnim.dir === "next"
                        ? "book-turn-sheet-next"
                        : "book-turn-sheet-prev",
                    )}
                  />
                )}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Frosted Reader Chrome (toggles smoothly on center tap) */}
        <footer
          className={cn(
            "ios-chrome ios-glass ios-hairline-t pb-safe absolute inset-x-0 bottom-0 z-30 transition-all duration-200 ease-[cubic-bezier(0.32,0.72,0,1)]",
            mobileChromeVisible
              ? "translate-y-0 opacity-100"
              : "pointer-events-none translate-y-full opacity-0",
          )}
        >
          <div className="h-[2.5px] w-full bg-paper-3">
            <div
              className="h-full bg-accent transition-[width] duration-300"
              style={{ width: `${bookProgressPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between px-4 py-2">
            <button
              type="button"
              onClick={() => setTocOpen(true)}
              aria-label="Table of contents"
              className="flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-ink-2 active:bg-paper-2"
            >
              <List size={16} />
              <span>Contents</span>
            </button>

            <div className="flex flex-col items-center font-mono text-[10.5px] tabular-nums text-ink-4">
              <span
                data-testid="book-page-indicator"
                className="font-medium text-ink-2"
              >
                {pageIndex + 1} / {totalPages}
              </span>
              <span>
                Ch {chapterIndex + 1} · {bookProgressPct}%
              </span>
            </div>

            <button
              type="button"
              data-testid="book-highlights-toggle"
              onClick={() => setHighlightsOpen(true)}
              aria-label="Highlights in this book"
              className="flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-ink-2 active:bg-paper-2"
            >
              <Highlighter size={15} className="text-accent-2" />
              <span className="font-mono text-[12px] tabular-nums">
                {bookHighlights.length}
              </span>
            </button>
          </div>
        </footer>

        {/* Subtle minimalist page indicator when chrome is hidden */}
        {!mobileChromeVisible && (
          <div className="pb-safe pointer-events-none fixed inset-x-0 bottom-2 z-20 flex justify-center">
            <span className="font-mono text-[10px] tabular-nums text-ink-4/75">
              Page {pageIndex + 1} of {totalPages} · {bookProgressPct}%
            </span>
          </div>
        )}

        {/* Touch Highlight & Bookmark Pill */}
        {selectionDraft && !pickingBookmark && (
          <div
            data-testid="book-highlight-toolbar"
            onMouseDown={(e) => e.preventDefault()}
            className="ios-glass-elevated fixed z-[60] flex -translate-x-1/2 animate-fade-in items-center gap-2 rounded-full border border-rule-2 px-3 py-2 shadow-paper-3"
            style={{ top: selectionDraft.top, left: selectionDraft.left }}
          >
            {BOOK_HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => void saveBookHighlight(c.id)}
                aria-label={`Highlight ${c.label}`}
                className="h-7 w-7 rounded-full border border-black/15 active:scale-90"
                style={{ backgroundColor: c.swatch }}
              />
            ))}
            <span className="h-4 w-px bg-rule" aria-hidden="true" />
            <button
              type="button"
              onClick={() => void handleBookmarkFromSelection()}
              aria-label="Bookmark word"
              className="flex h-7 w-7 items-center justify-center rounded-full text-ink-2 active:bg-paper-2"
            >
              <Bookmark size={15} />
            </button>
            {thisChapterTtsStatus !== "playing" && (
              <button
                type="button"
                data-testid="book-listen-from-here"
                onClick={() => void handleListenFromSelection()}
                aria-label="Listen from here"
                className="flex h-7 items-center gap-1 rounded-full bg-ink px-2.5 text-[11.5px] font-medium text-paper active:scale-95"
              >
                <Headphones size={12} />
                Listen
              </button>
            )}
          </div>
        )}

        {/* Aa Reader Appearance & Voice Sheet */}
        <IosSheet
          open={mobileAppearanceOpen}
          onOpenChange={setMobileAppearanceOpen}
          title="Reading & Audio"
          height="auto"
        >
          <div className="space-y-5 p-4 pb-6">
            <IosInsetGroup title="Text Size">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <button
                  type="button"
                  onClick={() => changeFontSize(-1)}
                  aria-label="Decrease font size"
                  className="ios-chrome flex h-11 flex-1 items-center justify-center rounded-xl border border-rule bg-paper-2 text-ink active:bg-paper-3"
                >
                  <Minus size={18} />
                </button>
                <span className="w-16 text-center font-mono text-[16px] font-semibold tabular-nums text-ink">
                  {fontSize}pt
                </span>
                <button
                  type="button"
                  onClick={() => changeFontSize(1)}
                  aria-label="Increase font size"
                  className="ios-chrome flex h-11 flex-1 items-center justify-center rounded-xl border border-rule bg-paper-2 text-ink active:bg-paper-3"
                >
                  <Plus size={18} />
                </button>
              </div>
            </IosInsetGroup>

            <IosInsetGroup title="Paper Theme">
              <div className="grid grid-cols-3 gap-2 p-3">
                {(
                  [
                    { id: "light", label: "Paper", icon: Sun },
                    { id: "dark", label: "Ink", icon: Moon },
                    { id: "system", label: "Auto", icon: Monitor },
                  ] as const
                ).map(({ id, label, icon: Icon }) => {
                  const active = mobileTheme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleMobileThemeSelect(id)}
                      className={cn(
                        "ios-chrome flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl border text-[13px] font-medium active:scale-95",
                        active
                          ? "border-accent bg-accent-tint text-accent-2"
                          : "border-rule bg-paper-2/60 text-ink-2",
                      )}
                    >
                      <Icon size={16} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </IosInsetGroup>

            <IosInsetGroup title="Narrator Voice Engine">
              {(
                [
                  { id: "auto", label: "Auto", meta: "Cloud → Kokoro" },
                  {
                    id: "google",
                    label: "Google Chirp 3: HD",
                    meta: tts.ttsConfig?.google.available
                      ? `${formatChars(Math.max(0, tts.ttsConfig.google.charsCap - tts.ttsConfig.google.charsUsed))} left`
                      : "Key in Settings",
                  },
                  {
                    id: "azure",
                    label: "Azure Neural (F0)",
                    meta: tts.ttsConfig?.azure.available
                      ? `${formatChars(Math.max(0, tts.ttsConfig.azure.charsCap - tts.ttsConfig.azure.charsUsed))} left`
                      : "Key in Settings",
                  },
                  { id: "kokoro", label: "Kokoro (Local)", meta: "Unlimited" },
                ] as Array<{ id: TtsEngine; label: string; meta: string }>
              ).map((opt, idx) => {
                const active = (tts.ttsConfig?.engine ?? "auto") === opt.id;
                return (
                  <div key={opt.id}>
                    <button
                      type="button"
                      onClick={() => {
                        void saveTtsConfig({ engine: opt.id });
                        if (
                          isThisBookActive &&
                          (tts.status === "playing" || tts.status === "paused")
                        ) {
                          tts.stop();
                        }
                      }}
                      className="ios-chrome flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left active:bg-paper-2"
                    >
                      <div>
                        <div className="text-[15px] font-medium text-ink">
                          {opt.label}
                        </div>
                        <div className="font-mono text-[11px] text-ink-4">
                          {opt.meta}
                        </div>
                      </div>
                      {active && <Check size={17} className="text-accent-2" />}
                    </button>
                    {idx < 3 && (
                      <div className="ml-4 h-[0.5px] bg-[var(--ios-hairline)]" />
                    )}
                  </div>
                );
              })}
            </IosInsetGroup>
            <button
              type="button"
              onClick={() => {
                setMobileAppearanceOpen(false);
                openSettings("voice");
              }}
              className="ios-chrome flex h-11 w-full items-center justify-center rounded-xl border border-rule bg-paper text-[14px] font-medium text-accent-2 active:bg-paper-2"
            >
              Manage Voice Keys &amp; Settings
            </button>
          </div>
        </IosSheet>

        {/* Reading Bookmark Sheet */}
        <IosSheet
          open={bookmarkMenuOpen}
          onOpenChange={setBookmarkMenuOpen}
          title="Reading Bookmark"
          height="auto"
        >
          <div className="space-y-3 p-4 pb-6">
            {savedBookmark && (
              <button
                type="button"
                onClick={handleJumpToBookmark}
                className="w-full rounded-[14px] border border-rule bg-[var(--ios-grouped-card)] p-4 text-left active:bg-paper-2"
              >
                <div className="mb-1 flex items-center justify-between font-mono text-[10.5px] uppercase text-ink-4">
                  <span className="truncate">
                    Ch {savedBookmark.chapterIndex + 1} ·{" "}
                    {savedBookmark.chapterTitle}
                  </span>
                  {savedBookmark.pageHint && (
                    <span>p.{savedBookmark.pageHint}</span>
                  )}
                </div>
                <p className="m-0 line-clamp-2 font-display text-[14.5px] leading-snug text-ink-2">
                  {savedBookmark.snippet}
                </p>
                <div className="mt-1.5 font-mono text-[11px] font-medium text-accent-2">
                  Jump to “{savedBookmark.wordText}” →
                </div>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setBookmarkMenuOpen(false);
                setPickingBookmark(true);
              }}
              className="ios-chrome flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-ink text-[15px] font-semibold text-paper active:scale-95"
            >
              <Bookmark size={16} />
              Tap Exact Word to Bookmark
            </button>
            <button
              type="button"
              onClick={() => void handleBookmarkFirstWordOnPage()}
              className="ios-chrome flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-rule bg-[var(--ios-grouped-card)] text-[15px] font-medium text-ink active:bg-paper-2"
            >
              <BookmarkCheck size={16} className="text-accent-2" />
              Bookmark Start of This Page
            </button>
            {savedBookmark && (
              <button
                type="button"
                onClick={() => void handleRemoveBookmark()}
                className="ios-chrome flex h-11 w-full items-center justify-center rounded-2xl text-[15px] font-medium text-red-600 active:bg-red-500/10 dark:text-red-400"
              >
                Remove Bookmark
              </button>
            )}
          </div>
        </IosSheet>

        {/* Table of Contents Bottom Sheet */}
        <IosSheet
          open={tocOpen}
          onOpenChange={setTocOpen}
          title="Table of Contents"
          subtitle={`${book.toc.length} chapters`}
          height="tall"
        >
          <div className="p-4">
            <IosInsetGroup>
              {book.toc.map((entry, idx) => {
                const active = entry.index === chapterIndex;
                return (
                  <div key={entry.index}>
                    <button
                      type="button"
                      onClick={() => {
                        setTocOpen(false);
                        goToChapter(entry.index, "first", true);
                      }}
                      className={cn(
                        "ios-chrome flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left text-[15px] active:bg-paper-2",
                        active ? "font-semibold text-accent-2" : "text-ink",
                      )}
                    >
                      <span className="line-clamp-2 leading-snug">
                        {entry.title}
                      </span>
                      {active && (
                        <Check size={16} className="shrink-0 text-accent-2" />
                      )}
                    </button>
                    {idx < book.toc.length - 1 && (
                      <div className="ml-4 h-[0.5px] bg-[var(--ios-hairline)]" />
                    )}
                  </div>
                );
              })}
            </IosInsetGroup>
          </div>
        </IosSheet>

        {/* Dedicated Book Highlights Bottom Sheet */}
        <IosSheet
          open={highlightsOpen}
          onOpenChange={setHighlightsOpen}
          title="Book Highlights"
          subtitle={`${bookHighlights.length} saved`}
          height="tall"
          testId="book-highlights-drawer"
        >
          <div className="space-y-3 p-4">
            {bookHighlights.length === 0 ? (
              <div className="rounded-[14px] border border-dashed border-rule-2 bg-[var(--ios-grouped-card)] px-5 py-12 text-center">
                <p className="m-0 font-display text-[17px] text-ink">
                  No highlights yet
                </p>
                <p className="mt-1.5 text-[13.5px] text-ink-4">
                  Long-press and select any passage while reading to save a
                  highlight for this book.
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
                    className="rounded-[14px] border border-rule/70 bg-[var(--ios-grouped-card)] p-4"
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
                          if (range) flipToRange(range, true);
                        } else {
                          goToChapter(hl.chapterIndex, { highlight: hl });
                        }
                      }}
                      className="w-full text-left"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[10px] uppercase text-ink-4">
                          Ch {hl.chapterIndex + 1} · {hl.chapterTitle}
                        </span>
                        <span
                          className="h-3 w-3 shrink-0 rounded-full border border-black/10"
                          style={{ backgroundColor: colorInfo.swatch }}
                        />
                      </div>
                      <blockquote
                        className="m-0 border-l-[3px] pl-3 font-display text-[15px] leading-snug text-ink"
                        style={{ borderColor: colorInfo.swatch }}
                      >
                        {hl.text}
                      </blockquote>
                    </button>

                    {isEditing ? (
                      <div className="mt-3 space-y-2.5">
                        <textarea
                          rows={2}
                          autoFocus
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder="Add a note on this passage…"
                          className="w-full resize-none rounded-xl border border-rule bg-paper-2 px-3 py-2 text-[16px] text-ink outline-none focus:border-accent"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {BOOK_HIGHLIGHT_COLORS.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() =>
                                  void handleColorChange(hl._id, c.id)
                                }
                                aria-label={`Change color to ${c.label}`}
                                className={cn(
                                  "h-6 w-6 rounded-full border",
                                  hl.color === c.id
                                    ? "scale-110 border-ink ring-1 ring-ink/30"
                                    : "border-black/15",
                                )}
                                style={{ backgroundColor: c.swatch }}
                              />
                            ))}
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNoteId(null);
                                setNoteDraft("");
                              }}
                              className="px-2.5 py-1 text-[13px] text-ink-3"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveNote(hl._id)}
                              className="rounded-lg bg-ink px-3 py-1 text-[13px] font-semibold text-paper"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--ios-hairline)] pt-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(hl._id);
                            setNoteDraft(hl.note ?? "");
                          }}
                          className="min-w-0 flex-1 truncate text-left text-[13px] text-ink-3"
                        >
                          {hl.note ? hl.note : "+ Add note"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteHighlight(hl._id)}
                          aria-label="Delete highlight"
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-4 active:bg-red-500/10 active:text-red-500"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </IosSheet>

        {/* Native iOS Action Sheet for leave bookmark reminder */}
        <IosActionSheet
          open={leaveModalOpen}
          onOpenChange={(next) => {
            if (!next) {
              setLeaveModalOpen(false);
              setPendingLeave(null);
            }
          }}
          title="Save your bookmark before leaving?"
          description={`Chapter ${chapterIndex + 1} · Page ${pageIndex + 1} of ${totalPages}`}
          cancelLabel="Keep Reading"
          actions={[
            {
              label: "Bookmark This Page & Leave",
              icon: <BookmarkCheck size={17} className="text-accent-2" />,
              onSelect: async () => {
                const ok = await handleBookmarkFirstWordOnPage();
                if (ok) executePendingLeave(pendingLeave);
              },
            },
            {
              label: "Tap Exact Word First",
              icon: <Bookmark size={17} />,
              onSelect: () => {
                setLeaveModalOpen(false);
                setPendingLeave(null);
                setPickingBookmark(true);
              },
            },
            {
              label: "Leave Without Bookmark",
              destructive: true,
              onSelect: () => executePendingLeave(pendingLeave),
            },
          ]}
        />
      </div>
    );
  }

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
      <header
        className={cn(
          "flex shrink-0 flex-wrap items-center gap-2 border-b border-rule px-3 py-2 sm:gap-2.5 sm:px-5",
          reserveWebToggleSpace && !isFullscreen && "pr-14 sm:pr-14",
        )}
      >
        <button
          type="button"
          onClick={requestBackToBooks}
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

        {/* Listen / Paused (persisted across refresh & exit!) */}
        <NoteListenButton
          status={thisChapterTtsStatus}
          disabled={!chapter}
          resumeLabel={resumeLabel}
          switchFromTitle={otherPlayingTitle}
          onClick={handleListenClick}
        />

        {/* Quick voice engine switcher (Google Chirp 3: HD -> Azure F0 -> Kokoro) */}
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="book-voice-toggle"
              className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 text-[11px] text-ink-2 transition-colors hover:border-ink-4 hover:text-ink"
              title="Choose narration voice engine"
            >
              <Headphones size={10} className="text-ink-4" />
              <span className="hidden lg:inline">
                {tts.ttsConfig?.engine === "google"
                  ? "Chirp 3"
                  : tts.ttsConfig?.engine === "azure"
                    ? "Azure"
                    : tts.ttsConfig?.engine === "kokoro"
                      ? "Kokoro"
                      : "Auto"}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={8}
            className="w-64 rounded-xl border-rule-2 bg-paper p-2.5 shadow-paper-2"
          >
            <div className="mb-1.5 px-1 font-mono text-[9.5px] font-semibold uppercase tracking-[0.1em] text-ink-4">
              Narrator Engine
            </div>
            <div className="space-y-1">
              {(
                [
                  {
                    id: "auto",
                    label: "Auto",
                    meta: "Cloud free tier → Kokoro",
                  },
                  {
                    id: "google",
                    label: "Google Chirp 3: HD",
                    meta: tts.ttsConfig?.google.available
                      ? `${formatChars(Math.max(0, tts.ttsConfig.google.charsCap - tts.ttsConfig.google.charsUsed))} left`
                      : "Add free key in Settings",
                  },
                  {
                    id: "azure",
                    label: "Azure Neural (F0)",
                    meta: tts.ttsConfig?.azure.available
                      ? `${formatChars(Math.max(0, tts.ttsConfig.azure.charsCap - tts.ttsConfig.azure.charsUsed))} left`
                      : "Add free key in Settings",
                  },
                  {
                    id: "kokoro",
                    label: "Kokoro (Browser)",
                    meta: "Free · Unlimited",
                  },
                ] as Array<{ id: TtsEngine; label: string; meta: string }>
              ).map((opt) => {
                const active = (tts.ttsConfig?.engine ?? "auto") === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      void saveTtsConfig({ engine: opt.id });
                      if (
                        isThisBookActive &&
                        (tts.status === "playing" || tts.status === "paused")
                      ) {
                        tts.stop();
                      }
                    }}
                    className={cn(
                      "flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition-colors",
                      active
                        ? "border-accent/50 bg-accent-tint text-ink"
                        : "border-transparent bg-transparent text-ink-2 hover:bg-paper-2 hover:text-ink",
                    )}
                  >
                    <span className="text-[11.5px] font-medium">
                      {opt.label}
                    </span>
                    <span className="font-mono text-[9.5px] text-ink-4">
                      {opt.meta}
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => openSettings("voice")}
              className="mt-2 w-full rounded-lg border border-rule bg-paper-2 py-1.5 text-[11px] font-medium text-ink-2 transition-colors hover:border-ink-4 hover:text-ink"
            >
              Manage free API keys &amp; voices…
            </button>
          </PopoverContent>
        </Popover>

        {/* Manual exact-word bookmark popover */}
        <Popover open={bookmarkMenuOpen} onOpenChange={setBookmarkMenuOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="book-bookmark-toggle"
              className={cn(
                "inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors",
                savedBookmark || pickingBookmark
                  ? "border-accent/40 bg-accent-tint text-ink"
                  : "border-rule bg-paper-2 text-ink-2 hover:border-ink-4 hover:text-ink",
              )}
              title="Manual word bookmark"
            >
              {savedBookmark ? (
                <BookmarkCheck size={10} className="text-accent-2" />
              ) : (
                <Bookmark size={10} className="text-ink-4" />
              )}
              <span className="hidden md:inline">
                {savedBookmark ? "Bookmark" : "Bookmark"}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={8}
            className="w-72 rounded-xl border-rule-2 bg-paper p-3 shadow-paper-2"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.1em] text-ink-4">
                Reading Bookmark
              </span>
              {savedBookmark && (
                <button
                  type="button"
                  onClick={() => void handleRemoveBookmark()}
                  className="text-[10px] text-ink-4 hover:text-red-500"
                >
                  Remove
                </button>
              )}
            </div>

            {savedBookmark && (
              <button
                type="button"
                onClick={handleJumpToBookmark}
                className="mb-2.5 w-full rounded-lg border border-rule bg-paper-2 p-2.5 text-left transition-colors hover:border-accent/50"
              >
                <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-[0.06em] text-ink-4">
                  <span className="truncate">
                    Ch {savedBookmark.chapterIndex + 1} ·{" "}
                    {savedBookmark.chapterTitle}
                  </span>
                  {savedBookmark.pageHint && (
                    <span>p.{savedBookmark.pageHint}</span>
                  )}
                </div>
                <p className="m-0 line-clamp-2 font-display text-[12px] leading-snug text-ink-2">
                  {savedBookmark.snippet}
                </p>
                <div className="mt-1 font-mono text-[9.5px] text-accent-2">
                  Jump to “{savedBookmark.wordText}” →
                </div>
              </button>
            )}

            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setBookmarkMenuOpen(false);
                  setPickingBookmark(true);
                }}
                className="flex w-full items-center gap-2 rounded-lg bg-ink px-2.5 py-1.5 text-left text-[11.5px] font-medium text-paper transition-colors hover:bg-ink-2"
              >
                <Bookmark size={12} />
                Pick exact word to bookmark
              </button>
              <button
                type="button"
                onClick={() => void handleBookmarkFirstWordOnPage()}
                className="flex w-full items-center gap-2 rounded-lg border border-rule bg-paper-2 px-2.5 py-1.5 text-left text-[11.5px] text-ink-2 transition-colors hover:border-ink-4 hover:text-ink"
              >
                <BookmarkCheck size={12} className="text-accent-2" />
                Bookmark start of this page
              </button>
            </div>
          </PopoverContent>
        </Popover>

        {/* Table of contents toggle */}
        <button
          type="button"
          onClick={() => {
            setTocOpen((v) => !v);
            setHighlightsOpen(false);
          }}
          className={cn(
            "inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors",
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
            "inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors",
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

        {/* Fullscreen toggle */}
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

      {/* Active exact-word bookmark picker banner */}
      {pickingBookmark && (
        <div className="flex shrink-0 items-center justify-center gap-3 border-b border-accent/25 bg-accent-tint/70 px-4 py-1.5 text-xs text-ink">
          <Bookmark size={12} className="text-accent-2" />
          <span>Click any word on this page to place your bookmark ribbon</span>
          <button
            type="button"
            onClick={() => setPickingBookmark(false)}
            className="rounded px-1.5 py-0.5 font-mono text-[10px] text-ink-3 hover:bg-paper/70 hover:text-ink"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Main paginated reading stage with full-height clickable left/right margins */}
      <div className="book-page-stage relative flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
        <BookmarkRibbon labelPrefix={`p. ${pageIndex + 1}`} />
        <div className="relative flex min-h-0 flex-1 items-stretch overflow-hidden">
          {/* ENTIRE empty left margin turns to previous page */}
          <button
            type="button"
            disabled={!canGoPrev || pickingBookmark}
            onClick={handlePrevPage}
            aria-label="Previous page"
            title={canGoPrev ? "Previous page (←)" : undefined}
            className="group relative hidden h-full min-w-[44px] flex-1 cursor-pointer items-center justify-end pr-4 text-ink-4/0 transition-colors hover:bg-paper-2/35 hover:text-ink-3 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-transparent sm:flex"
          >
            <ChevronLeft
              size={22}
              className="transition-transform duration-150 group-hover:-translate-x-0.5"
            />
          </button>

          {/* Centered single-page viewport */}
          <div className="relative flex h-full w-full max-w-[68ch] shrink-0 flex-col px-5 pb-14 pt-6 sm:px-4 sm:pb-14 sm:pt-9">
            {!chapter ? (
              <div className="flex flex-1 items-center justify-center text-sm text-ink-4">
                Loading page…
              </div>
            ) : (
              <div className="relative min-h-0 flex-1 overflow-hidden">
                <div
                  ref={pageViewportRef}
                  onMouseUp={handleBodyMouseUp}
                  onDoubleClick={(e) => void handleBodyDoubleClick(e)}
                  onMouseDown={() => setSelectionDraft(null)}
                  onClick={handleBodyClick}
                  className={cn(
                    "relative h-full w-full overflow-hidden",
                    pickingBookmark && "book-picking-bookmark",
                    turnAnim?.dir === "next" && "book-page-enter-next",
                    turnAnim?.dir === "prev" && "book-page-enter-prev",
                  )}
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

                {/* Tactile 3D paper sheet sweeping across during page turns */}
                {turnAnim && (
                  <div
                    key={turnAnim.key}
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none absolute inset-0 rounded-sm bg-gradient-to-r from-paper via-paper to-paper-2",
                      turnAnim.dir === "next"
                        ? "book-turn-sheet-next"
                        : "book-turn-sheet-prev",
                    )}
                    style={{
                      borderLeft:
                        turnAnim.dir === "prev"
                          ? "1px solid var(--rule)"
                          : undefined,
                      borderRight:
                        turnAnim.dir === "next"
                          ? "1px solid var(--rule)"
                          : undefined,
                    }}
                  />
                )}
              </div>
            )}
          </div>

          {/* ENTIRE empty right margin turns to next page */}
          <button
            type="button"
            disabled={!canGoNext || pickingBookmark}
            onClick={handleNextPage}
            aria-label="Next page"
            title={canGoNext ? "Next page (→)" : undefined}
            className="group relative hidden h-full min-w-[44px] flex-1 cursor-pointer items-center justify-start pl-4 text-ink-4/0 transition-colors hover:bg-paper-2/35 hover:text-ink-3 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-transparent sm:flex"
          >
            <ChevronRight
              size={22}
              className="transition-transform duration-150 group-hover:translate-x-0.5"
            />
          </button>
          <PaperDogEar
            itemId={`book:${bookId}:${chapterIndex}:${pageIndex}`}
            className="rounded-none"
          />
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
              {bookmarkReminderNeeded && (
                <span
                  title="You haven’t saved a bookmark since turning pages"
                  className="ml-1 hidden h-1.5 w-1.5 rounded-full bg-accent sm:inline-block"
                />
              )}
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
                    onClick={() => goToChapter(entry.index, "first", true)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors",
                      active
                        ? "bg-accent-tint font-medium text-ink"
                        : "text-ink-3 hover:bg-paper-2 hover:text-ink",
                    )}
                  >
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
                            if (range) flipToRange(range, true);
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

      {/* Floating highlighter + one-click bookmark toolbar above selected text */}
      {selectionDraft && !pickingBookmark && (
        <div
          data-testid="book-highlight-toolbar"
          onMouseDown={(e) => e.preventDefault()}
          className="fixed z-50 flex -translate-x-1/2 animate-fade-in items-center gap-1.5 rounded-lg border border-rule-2 bg-paper/95 px-2.5 py-1.5 shadow-paper-2 backdrop-blur-md"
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
          <span className="mx-0.5 h-3.5 w-px bg-rule" aria-hidden="true" />
          <button
            type="button"
            onClick={() => void handleBookmarkFromSelection()}
            title="Place bookmark on this word"
            aria-label="Place bookmark on this word"
            className="flex h-5 w-5 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-accent-tint hover:text-accent-2"
          >
            <Bookmark size={12} />
          </button>
          {thisChapterTtsStatus !== "playing" && (
            <button
              type="button"
              data-testid="book-listen-from-here"
              onClick={() => void handleListenFromSelection()}
              title="Listen from here"
              aria-label="Listen from here"
              className="flex h-5 items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 text-[10px] font-medium text-ink-2 transition-colors hover:border-accent/50 hover:bg-accent-tint hover:text-ink"
            >
              <Headphones size={10} className="text-accent-2" />
              <span>Listen</span>
            </button>
          )}
        </div>
      )}

      {/* Mandatory bookmark reminder dialog before leaving the book */}
      <Dialog
        open={leaveModalOpen}
        onOpenChange={(open) => {
          if (!open) {
            // Do not allow accidental dismissal without explicit choice.
            return;
          }
          setLeaveModalOpen(open);
        }}
      >
        <DialogContent
          className="max-w-[420px] rounded-2xl border-rule-2 bg-paper shadow-paper-3 [&>button]:hidden"
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-lg">
              <Bookmark size={16} className="text-accent-2" />
              Save your bookmark before leaving?
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-ink-3">
              You’re on{" "}
              <strong className="font-medium text-ink">
                Chapter {chapterIndex + 1} · Page {pageIndex + 1} of{" "}
                {totalPages}
              </strong>
              . Place a bookmark on the exact word where you want to continue
              next time, or acknowledge leaving without updating it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2 flex-col gap-2 sm:flex-col sm:space-x-0">
            <Button
              type="button"
              onClick={async () => {
                const ok = await handleBookmarkFirstWordOnPage();
                if (ok) executePendingLeave(pendingLeave);
              }}
              className="w-full gap-1.5 bg-ink text-xs text-paper hover:bg-ink-2"
            >
              <BookmarkCheck size={13} />
              Add bookmark on this page & leave
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setLeaveModalOpen(false);
                setPendingLeave(null);
                setPickingBookmark(true);
              }}
              className="w-full gap-1.5 text-xs"
            >
              <Bookmark size={13} />
              Pick exact word first
            </Button>
            <div className="flex w-full gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setLeaveModalOpen(false);
                  setPendingLeave(null);
                }}
                className="flex-1 text-xs text-ink-3"
              >
                Keep reading
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => executePendingLeave(pendingLeave)}
                className="flex-1 text-xs text-accent-2 hover:bg-accent-tint/60 hover:text-accent-2"
              >
                Leave without bookmark
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
