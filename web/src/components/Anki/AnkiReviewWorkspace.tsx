import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Download,
  EyeOff,
  Flag,
  FolderPlus,
  Layers,
  List,
  Loader2,
  MoreHorizontal,
  Pause,
  Pencil,
  PictureInPicture2,
  Plus,
  Settings2,
  Timer,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import {
  extractReferencedMedia,
  renderAnkiCard,
} from "@/lib/anki/templateRenderer";
import {
  exportToApkg,
  type ExportCard,
  type ExportNote,
  type ExportRevlog,
} from "@/lib/anki/apkgExporter";
import { friendlyErrorMessage } from "@/lib/errors";
import { isDesktopApp, openDesktopMicroReview } from "@/lib/desktop";
import {
  consumeDesktopApkgFile,
  PENDING_APKG_EVENT,
  useCachedFlashcardMedia,
} from "@/lib/desktopFlashcards";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePaneLayout } from "@/contexts/PaneLayoutContext";
import { useAppStore } from "@/store";
import { IosBackButton, IosNavBar } from "@/components/mobile/IosNavBar";
import { IosActionSheet, IosSheet } from "@/components/mobile/IosSheet";
import { AnkiCardFrame } from "./AnkiCardFrame";
import { AnkiImportModal } from "./AnkiImportModal";
import { DeckOptionsModal, type DeckOptionsTarget } from "./DeckOptionsModal";
import { CardEditorModal, type EditableNoteTarget } from "./CardEditorModal";
import { CardBrowserModal } from "./CardBrowserModal";
import { NotetypeManagerModal } from "./NotetypeManagerModal";

type DeckRow = DeckOptionsTarget & {
  totalCards: number;
  newCount: number;
  learningCount: number;
  reviewCount: number;
  newTotal: number;
  newStudiedToday?: number;
  reviewStudiedToday?: number;
  suspendedCount: number;
  buriedCount: number;
  reviewedToday: number;
  todayKey: string;
};

interface DeckTreeNode {
  fullPath: string;
  label: string;
  deck?: DeckRow;
  children: DeckTreeNode[];
  newCount: number;
  learningCount: number;
  reviewCount: number;
  totalCards: number;
  newStudiedToday: number;
  reviewStudiedToday: number;
}

const FLAG_COLORS: Record<number, string> = {
  1: "text-rose-500",
  2: "text-orange-500",
  3: "text-emerald-500",
  4: "text-blue-500",
  5: "text-pink-500",
  6: "text-cyan-500",
  7: "text-violet-500",
};

function useIsDarkTheme(): boolean {
  const read = () =>
    document.documentElement.getAttribute("data-theme") === "dark" ||
    document.documentElement.classList.contains("dark");
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    return () => observer.disconnect();
  }, []);
  return dark;
}

function buildDeckTree(decks: DeckRow[]): DeckTreeNode[] {
  const rootMap = new Map<string, DeckTreeNode>();

  const ensureNode = (fullPath: string): DeckTreeNode => {
    const existing = rootMap.get(fullPath);
    if (existing) return existing;
    const parts = fullPath.split("::");
    const label = parts[parts.length - 1] ?? fullPath;
    const node: DeckTreeNode = {
      fullPath,
      label,
      children: [],
      newCount: 0,
      learningCount: 0,
      reviewCount: 0,
      totalCards: 0,
      newStudiedToday: 0,
      reviewStudiedToday: 0,
    };
    rootMap.set(fullPath, node);
    if (parts.length > 1) {
      const parentPath = parts.slice(0, -1).join("::");
      const parent = ensureNode(parentPath);
      if (!parent.children.some((c) => c.fullPath === fullPath)) {
        parent.children.push(node);
      }
    }
    return node;
  };

  for (const d of decks) {
    const node = ensureNode(d.name);
    node.deck = d;
    node.newCount += d.newCount;
    node.learningCount += d.learningCount;
    node.reviewCount += d.reviewCount;
    node.totalCards += d.totalCards;
    node.newStudiedToday += d.newStudiedToday ?? 0;
    node.reviewStudiedToday += d.reviewStudiedToday ?? 0;
  }

  const rollup = (node: DeckTreeNode): void => {
    node.children.sort((a, b) => a.label.localeCompare(b.label));
    for (const child of node.children) {
      rollup(child);
      node.newCount += child.newCount;
      node.learningCount += child.learningCount;
      node.reviewCount += child.reviewCount;
      node.totalCards += child.totalCards;
      node.newStudiedToday += child.newStudiedToday;
      node.reviewStudiedToday += child.reviewStudiedToday;
    }
    // Anki v3 parent deck cap: a parent deck's daily limits cap its combined subdecks.
    if (node.deck && node.children.length > 0) {
      const parentNewLeft = Math.max(
        0,
        node.deck.newPerDay - node.newStudiedToday,
      );
      const parentRevLeft = Math.max(
        0,
        node.deck.reviewsPerDay - node.reviewStudiedToday,
      );
      node.newCount = Math.min(node.newCount, parentNewLeft);
      node.reviewCount = Math.min(node.reviewCount, parentRevLeft);
    }
  };

  const roots = Array.from(rootMap.values()).filter(
    (n) => !n.fullPath.includes("::"),
  );
  roots.sort((a, b) => a.label.localeCompare(b.label));
  roots.forEach(rollup);
  return roots;
}

function formatWait(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  return `${Math.round(min / 60)} hr`;
}

export function AnkiReviewWorkspace() {
  const convex = useConvex();
  const isMobile = useIsMobile();
  const { isNarrowPane } = usePaneLayout();
  const setAnkiStudyActive = useAppStore((s) => s.setAnkiStudyActive);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileDeckSheet, setMobileDeckSheet] = useState<DeckRow | null>(null);
  const [mobileStudyMoreOpen, setMobileStudyMoreOpen] = useState(false);
  const [mobileFlagSheetOpen, setMobileFlagSheetOpen] = useState(false);
  const isDark = useIsDarkTheme();
  const tzOffsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);

  // Keep query timestamp stable while viewing a card so subscriptions never tear down
  // and flash/reset the active card every 30s. Refresh only on user actions or when waiting for learn-ahead.
  const [clockMs, setClockMs] = useState(() => Date.now());
  const [lastAnsweredNoteId, setLastAnsweredNoteId] = useState<
    Id<"flashcardNotes"> | undefined
  >(undefined);

  const [studyingDeckId, setStudyingDeckId] =
    useState<Id<"flashcardDecks"> | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  // Inform mobile shell when a study session is active so the bottom tab bar hides cleanly.
  useEffect(() => {
    setAnkiStudyActive(Boolean(studyingDeckId));
    return () => setAnkiStudyActive(false);
  }, [setAnkiStudyActive, studyingDeckId]);

  // Pause full-deck list & stats subscriptions while actively studying a deck
  // so answering each card doesn't trigger two redundant full-table scans.
  const decks = useQuery(
    api.flashcards.listDecks,
    !studyingDeckId || editorOpen
      ? { tzOffsetMinutes, nowMs: clockMs }
      : "skip",
  ) as DeckRow[] | undefined;
  const stats = useQuery(
    api.flashcards.getStats,
    !studyingDeckId ? { tzOffsetMinutes } : "skip",
  );

  const createDeck = useMutation(api.flashcards.createDeck);
  const deleteDeck = useMutation(api.flashcards.deleteDeck);
  const answerCard = useMutation(api.flashcards.answerCard);
  const undoLastReview = useMutation(api.flashcards.undoLastReview);
  const setCardAction = useMutation(api.flashcards.setCardAction);
  const setCardFlag = useMutation(api.flashcards.setCardFlag);
  const startPomodoro = useMutation(api.pomodoro.start);
  const pausePomodoro = useMutation(api.pomodoro.pause);

  const todayDateKey = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }, []);
  const pomodoro = useQuery(api.pomodoro.getState, { todayKey: todayDateKey });
  const [pomoRemainingSec, setPomoRemainingSec] = useState<number | null>(null);
  const [sprintCardsCount, setSprintCardsCount] = useState(0);
  const [breakBannerDismissed, setBreakBannerDismissed] = useState(false);

  // Live 1-second local countdown for the synced Pomodoro focus pill.
  useEffect(() => {
    if (!pomodoro || pomodoro.status !== "running" || !pomodoro.endsAt) {
      setPomoRemainingSec(null);
      return;
    }
    const tick = () => {
      setPomoRemainingSec(
        Math.max(0, Math.ceil((pomodoro.endsAt! - Date.now()) / 1000)),
      );
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [pomodoro]);

  // Reset sprint counter whenever a fresh work sprint starts.
  const prevPomoPhaseRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!pomodoro) return;
    if (
      pomodoro.phase === "work" &&
      pomodoro.status === "running" &&
      prevPomoPhaseRef.current !== "work:running"
    ) {
      setSprintCardsCount(0);
      setBreakBannerDismissed(false);
    }
    prevPomoPhaseRef.current = `${pomodoro.phase}:${pomodoro.status}`;
  }, [pomodoro]);

  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [revealed, setRevealed] = useState(false);
  const [typedAnswer, setTypedAnswer] = useState("");
  const [answering, setAnswering] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [submittedCard, setSubmittedCard] = useState<{
    id: Id<"flashcards">;
    reps: number;
  } | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportAbortRef = useRef<AbortController | null>(null);
  const [notetypesOpen, setNotetypesOpen] = useState(false);
  const [flagMenuOpen, setFlagMenuOpen] = useState(false);
  const [replaySignal, setReplaySignal] = useState(0);
  const [autoPlayAudio, setAutoPlayAudio] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("marginalia:anki-autoplay") !== "0";
    } catch {
      return true;
    }
  });

  function toggleAutoPlayAudio() {
    setAutoPlayAudio((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(
          "marginalia:anki-autoplay",
          next ? "1" : "0",
        );
      } catch {
        // Ignore storage errors in private browsing.
      }
      return next;
    });
  }

  const [importOpen, setImportOpen] = useState(false);
  const [externalApkgFile, setExternalApkgFile] = useState<File | null>(null);
  const runningInDesktop = isDesktopApp();

  // Consume any .apkg/.colpkg handed off from Windows Explorer file association.
  useEffect(() => {
    const pickUp = () => {
      const next = consumeDesktopApkgFile();
      if (next) {
        setStudyingDeckId(null);
        setExternalApkgFile(next);
        setImportOpen(true);
      }
    };
    pickUp();
    window.addEventListener(PENDING_APKG_EVENT, pickUp);
    return () => window.removeEventListener(PENDING_APKG_EVENT, pickUp);
  }, []);
  const [newDeckOpen, setNewDeckOpen] = useState(false);
  const [newDeckName, setNewDeckName] = useState("");
  const [optionsDeck, setOptionsDeck] = useState<DeckRow | null>(null);
  const [browserDeck, setBrowserDeck] = useState<DeckRow | null>(null);
  const [editorDeckId, setEditorDeckId] = useState<
    Id<"flashcardDecks"> | undefined
  >(undefined);
  const [editingNote, setEditingNote] = useState<EditableNoteTarget | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<DeckRow | null>(null);

  const cardStartedAtRef = useRef<number>(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const liveQueue = useQuery(
    api.flashcards.getReviewQueue,
    studyingDeckId
      ? {
          deckId: studyingDeckId,
          includeSubdecks: true,
          tzOffsetMinutes,
          nowMs: clockMs,
          avoidNoteId: lastAnsweredNoteId,
        }
      : "skip",
  );

  // Preserve last loaded queue snapshot in state across brief refetches so the active card never flashes away.
  const [cachedQueue, setCachedQueue] = useState<{
    deckId: Id<"flashcardDecks">;
    data: NonNullable<typeof liveQueue> | null;
  } | null>(null);
  useEffect(() => {
    if (studyingDeckId && liveQueue !== undefined) {
      setCachedQueue({ deckId: studyingDeckId, data: liveQueue });
    }
  }, [liveQueue, studyingDeckId]);
  useEffect(() => {
    setLastAnsweredNoteId(undefined);
    setSubmittedCard(null);
  }, [studyingDeckId]);

  // Clear the double-submit guard as soon as liveQueue advances past the answered card.
  useEffect(() => {
    if (!submittedCard || liveQueue === undefined) return;
    const stillSameSnapshot =
      liveQueue?.current?.card._id === submittedCard.id &&
      liveQueue.current.card.reps === submittedCard.reps;
    if (!stillSameSnapshot) {
      setSubmittedCard(null);
    }
  }, [liveQueue, submittedCard]);

  const isAwaitingQueueAdvance = Boolean(
    submittedCard &&
    (liveQueue === undefined ||
      (liveQueue?.current?.card._id === submittedCard.id &&
        liveQueue.current.card.reps === submittedCard.reps)),
  );

  const queue = studyingDeckId
    ? (liveQueue ??
      (cachedQueue?.deckId === studyingDeckId ? cachedQueue.data : undefined))
    : undefined;

  const current = queue?.current ?? null;
  const currentCardId = current?.card._id ?? null;
  const currentCardReps = current?.card.reps ?? 0;
  const timerCapSeconds = queue?.deck.maxAnswerSeconds ?? 60;
  const autoFailOnTimeout = queue?.deck.autoFailOnTimeout ?? false;
  const timedOutCardIdRef = useRef<string | null>(null);

  // Refresh clockMs automatically when returning to a backgrounded tab or
  // every minute while on the deck list / finished screen so overnight day
  // rollovers update due counts immediately without disturbing an active card.
  useEffect(() => {
    const refreshIfSafe = () => {
      if (!studyingDeckId || !current) {
        setClockMs(Date.now());
      }
    };
    const onVisibility = () => {
      if (!document.hidden) refreshIfSafe();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const intervalId = window.setInterval(refreshIfSafe, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(intervalId);
    };
  }, [studyingDeckId, current]);

  // Only poll the clock when the deck is finished and waiting on a future learning card.
  const waitingLearnDueAt =
    !current && queue?.nextLearnDueAt ? queue.nextLearnDueAt : null;
  useEffect(() => {
    if (!studyingDeckId || !waitingLearnDueAt) return;
    const delay = Math.max(
      2_000,
      Math.min(60_000, waitingLearnDueAt - Date.now()),
    );
    const id = window.setTimeout(() => setClockMs(Date.now()), delay);
    return () => window.clearTimeout(id);
  }, [studyingDeckId, waitingLearnDueAt]);

  // Reset flip state, typed answer, and study timer when the active card (or its rep count) changes.
  useEffect(() => {
    setRevealed(false);
    setTypedAnswer("");
    setFlagMenuOpen(false);
    timedOutCardIdRef.current = null;
    cardStartedAtRef.current = Date.now();
    setElapsedSec(0);
  }, [currentCardId, currentCardReps]);

  // Count only visible foreground seconds so switching tabs never runs up the timer.
  useEffect(() => {
    if (!currentCardId || revealed || timerCapSeconds <= 0) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setElapsedSec((prev) => Math.min(timerCapSeconds, prev + 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [currentCardId, revealed, timerCapSeconds]);

  // Resolve Convex File Storage signed URLs for media referenced by the active card, CSS, or templates.
  const referencedMedia = useMemo(() => {
    if (!current) return [];
    return extractReferencedMedia([
      ...current.note.fields,
      current.notetype.css,
      ...current.notetype.templates.flatMap((t) => [t.qfmt, t.afmt]),
    ]);
  }, [current]);

  const rawMediaUrls = useQuery(
    api.flashcards.resolveMediaUrls,
    referencedMedia.length > 0 ? { filenames: referencedMedia } : "skip",
  );
  const mediaUrls = useCachedFlashcardMedia(referencedMedia, rawMediaUrls);

  // Render Front and Back HTML using the authentic Anki template engine.
  const rendered = useMemo(() => {
    if (!current) return null;
    const fieldMap: Record<string, string> = {};
    current.notetype.fields.forEach((name, idx) => {
      fieldMap[name] = current.note.fields[idx] ?? "";
    });

    const tmpl = current.notetype.isCloze
      ? current.notetype.templates[0]
      : (current.notetype.templates.find(
          (t) => t.ord === current.card.templateOrd,
        ) ?? current.notetype.templates[0]);

    if (!tmpl) return null;

    return renderAnkiCard(tmpl.qfmt, tmpl.afmt, {
      fields: fieldMap,
      fieldValues: current.note.fields,
      fieldNames: current.notetype.fields,
      deckName: current.cardDeckName,
      cardName: tmpl.name,
      tags: current.note.tags,
      isCloze: current.notetype.isCloze,
      templateOrd: current.card.templateOrd,
      mediaUrls,
      typedAnswer,
    });
  }, [current, mediaUrls, typedAnswer]);

  const handleAnswer = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!current || answering || isAwaitingQueueAdvance) return;
      setAnswering(true);
      setSubmittedCard({ id: current.card._id, reps: current.card.reps });
      try {
        const durationMs = Math.max(200, Date.now() - cardStartedAtRef.current);
        await answerCard({
          cardId: current.card._id,
          rating,
          durationMs,
          tzOffsetMinutes,
        });
        if (pomodoro?.phase === "work" && pomodoro.status === "running") {
          setSprintCardsCount((c) => c + 1);
        }
        setLastAnsweredNoteId(current.note._id);
        setClockMs(Date.now());
        setRevealed(false);
      } catch (err) {
        setSubmittedCard(null);
        toast.error(friendlyErrorMessage(err, "Couldn’t save review."));
      } finally {
        setAnswering(false);
      }
    },
    [
      answerCard,
      answering,
      current,
      isAwaitingQueueAdvance,
      pomodoro,
      tzOffsetMinutes,
    ],
  );

  // Auto-mark "Again" and move to next card when the per-card timer expires
  // (opt-in per deck; defaults to off to match Anki Desktop).
  useEffect(() => {
    if (
      !current ||
      !currentCardId ||
      revealed ||
      answering ||
      isAwaitingQueueAdvance ||
      !autoFailOnTimeout ||
      timerCapSeconds <= 0
    ) {
      return;
    }
    if (elapsedSec < timerCapSeconds) return;
    if (timedOutCardIdRef.current === currentCardId) return;
    timedOutCardIdRef.current = currentCardId;
    toast.info("Time’s up — marked Again");
    void handleAnswer(1);
  }, [
    answering,
    autoFailOnTimeout,
    current,
    currentCardId,
    elapsedSec,
    handleAnswer,
    isAwaitingQueueAdvance,
    revealed,
    timerCapSeconds,
  ]);

  const handleUndo = useCallback(async () => {
    if (undoing) return;
    setUndoing(true);
    try {
      const res = await undoLastReview({});
      if (res.ok) {
        setSubmittedCard(null);
        setClockMs(Date.now());
        toast.success("Undid last review");
      } else {
        toast.info("Nothing to undo");
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t undo review."));
    } finally {
      setUndoing(false);
    }
  }, [undoLastReview, undoing]);

  const handleQuickAction = useCallback(
    async (action: "bury" | "suspend") => {
      if (!current || answering || isAwaitingQueueAdvance) return;
      try {
        await setCardAction({
          cardId: current.card._id,
          action,
          tzOffsetMinutes,
        });
        setClockMs(Date.now());
        toast.success(
          action === "bury" ? "Card buried until tomorrow" : "Card suspended",
        );
      } catch (err) {
        toast.error(friendlyErrorMessage(err, "Couldn’t update card."));
      }
    },
    [
      answering,
      current,
      isAwaitingQueueAdvance,
      setCardAction,
      tzOffsetMinutes,
    ],
  );

  const openEditCurrent = useCallback(() => {
    if (!current) return;
    setEditingNote({
      noteId: current.note._id,
      notetypeName: current.notetype.name,
      fieldNames: current.notetype.fields,
      fields: current.note.fields,
      tags: current.note.tags,
      isCloze: current.notetype.isCloze,
    });
    setEditorOpen(true);
  }, [current, setEditingNote, setEditorOpen]);

  // Keyboard shortcuts matching Anki Desktop (ignored inside inputs / modifiers).
  useEffect(() => {
    if (
      !studyingDeckId ||
      editorOpen ||
      importOpen ||
      optionsDeck ||
      browserDeck
    ) {
      return;
    }
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest("input, textarea, select, [contenteditable='true']")
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key.toLowerCase() === "z") {
        e.preventDefault();
        void handleUndo();
        return;
      }
      if (!current || answering || isAwaitingQueueAdvance) return;

      if (!revealed && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setRevealed(true);
        return;
      }
      if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        void handleAnswer(Number(e.key) as 1 | 2 | 3 | 4);
        return;
      }
      if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        void handleQuickAction("bury");
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleQuickAction("suspend");
      } else if (e.key.toLowerCase() === "e") {
        e.preventDefault();
        openEditCurrent();
      } else if (e.key.toLowerCase() === "r" || e.key === "F5") {
        e.preventDefault();
        setReplaySignal((s) => s + 1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    answering,
    browserDeck,
    current,
    editorOpen,
    handleAnswer,
    handleQuickAction,
    handleUndo,
    importOpen,
    isAwaitingQueueAdvance,
    openEditCurrent,
    optionsDeck,
    revealed,
    studyingDeckId,
  ]);

  function handleCancelExport() {
    if (exportAbortRef.current) {
      exportAbortRef.current.abort();
      exportAbortRef.current = null;
    }
  }

  async function handleExport(deckId?: Id<"flashcardDecks">, label?: string) {
    if (exporting) return;
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExporting(true);
    const toastId = toast.loading("Preparing .apkg export…", {
      action: {
        label: "Cancel",
        onClick: () => controller.abort(),
      },
    });
    try {
      const updateToast = (msg: string) =>
        toast.loading(msg, {
          id: toastId,
          action: {
            label: "Cancel",
            onClick: () => controller.abort(),
          },
        });

      const meta = await convex.query(api.flashcards.getExportMetadata, {
        deckId,
        tzOffsetMinutes,
      });
      if (controller.signal.aborted) {
        toast.info("Export cancelled", { id: toastId, action: undefined });
        return;
      }
      if (!meta || meta.decks.length === 0) {
        toast.dismiss(toastId);
        toast.info("No cards to export yet.");
        return;
      }

      // Stream cards, notes, and revlogs in paginated chunks so large decks
      // (800+ cards / 10,000+ reviews) never hit Convex's 8,192 array limit.
      const cards: ExportCard[] = [];
      const noteMap = new Map<string, ExportNote>();
      const revlogs: ExportRevlog[] = [];

      for (const d of meta.decks) {
        let cursor: string | null = null;
        let isDone = false;
        while (!isDone) {
          if (controller.signal.aborted) {
            toast.info("Export cancelled", { id: toastId, action: undefined });
            return;
          }
          const page: {
            cards: ExportCard[];
            notes: ExportNote[];
            isDone: boolean;
            continueCursor: string;
          } = await convex.query(api.flashcards.getExportCardsPage, {
            deckId: d._id,
            todayKey: meta.todayKeyByDeck[d._id],
            paginationOpts: { numItems: 400, cursor },
          });
          for (const c of page.cards) cards.push(c);
          for (const n of page.notes) noteMap.set(n._id, n);
          cursor = page.continueCursor;
          isDone = page.isDone;
          updateToast(`Fetching cards (${cards.length})…`);
        }
      }

      if (cards.length === 0) {
        toast.dismiss(toastId);
        toast.info("No cards to export yet.");
        return;
      }

      for (const d of meta.decks) {
        let cursor: string | null = null;
        let isDone = false;
        while (!isDone) {
          if (controller.signal.aborted) {
            toast.info("Export cancelled", { id: toastId, action: undefined });
            return;
          }
          const page: {
            revlogs: ExportRevlog[];
            isDone: boolean;
            continueCursor: string;
          } = await convex.query(api.flashcards.getExportRevlogsPage, {
            deckId: d._id,
            paginationOpts: { numItems: 1000, cursor },
          });
          for (const r of page.revlogs) revlogs.push(r);
          cursor = page.continueCursor;
          isDone = page.isDone;
          updateToast(`Fetching review history (${revlogs.length})…`);
        }
      }

      const notes = Array.from(noteMap.values());
      const usedNotetypeIds = new Set(notes.map((n) => n.notetypeId));
      const notetypes = meta.notetypes.filter((nt) =>
        usedNotetypeIds.has(nt._id),
      );

      // Resolve only referenced media files in chunks of 80.
      const mediaRefs = extractReferencedMedia([
        ...notes.flatMap((n) => n.fields),
        ...notetypes.flatMap((nt) => [
          nt.css,
          ...nt.templates.flatMap((t) => [t.qfmt, t.afmt]),
        ]),
      ]);
      const media: { filename: string; url: string }[] = [];
      const seenMedia = new Set<string>();
      for (let i = 0; i < mediaRefs.length; i += 80) {
        if (controller.signal.aborted) {
          toast.info("Export cancelled", { id: toastId, action: undefined });
          return;
        }
        const chunk = mediaRefs.slice(i, i + 80);
        const resolved = await convex.query(api.flashcards.resolveMediaUrls, {
          filenames: chunk,
        });
        for (const name of chunk) {
          const key = name.normalize("NFC").toLowerCase();
          const url = resolved[name] ?? resolved[name.normalize("NFC")];
          if (url && !seenMedia.has(key)) {
            seenMedia.add(key);
            media.push({ filename: name, url });
          }
        }
      }

      const bundle = {
        decks: meta.decks,
        notetypes,
        notes,
        cards,
        revlogs,
        media,
      };
      const blob = await exportToApkg(
        bundle,
        (msg) => updateToast(msg),
        controller.signal,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeName = (label ?? "marginalia-anki")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      a.download = `${safeName || "marginalia-anki"}.apkg`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Exported .apkg deck", { id: toastId, action: undefined });
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        toast.info("Export cancelled", { id: toastId, action: undefined });
      } else {
        toast.error(friendlyErrorMessage(err, "Couldn’t export .apkg."), {
          id: toastId,
          action: undefined,
        });
      }
    } finally {
      if (exportAbortRef.current === controller) exportAbortRef.current = null;
      setExporting(false);
    }
  }

  async function handleCreateDeck() {
    if (!newDeckName.trim()) return;
    try {
      await createDeck({ name: newDeckName.trim() });
      setNewDeckName("");
      setNewDeckOpen(false);
      toast.success("Deck created");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t create deck."));
    }
  }

  async function handleConfirmDeleteDeck() {
    if (!deleteTarget) return;
    try {
      await deleteDeck({ deckId: deleteTarget._id });
      if (studyingDeckId === deleteTarget._id) setStudyingDeckId(null);
      toast.success(`Moved "${deleteTarget.name}" to Archive`);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t delete deck."));
    } finally {
      setDeleteTarget(null);
    }
  }

  const tree = useMemo(() => buildDeckTree(decks ?? []), [decks]);

  const toggleCollapse = useCallback((fullPath: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(fullPath)) next.delete(fullPath);
      else next.add(fullPath);
      return next;
    });
  }, []);

  const startStudying = useCallback((deckId: Id<"flashcardDecks">) => {
    setClockMs(Date.now());
    setRevealed(false);
    setTypedAnswer("");
    setStudyingDeckId(deckId);
  }, []);

  function renderDeckNode(node: DeckTreeNode, depth: number) {
    const isCollapsed = collapsed.has(node.fullPath);
    const hasChildren = node.children.length > 0;
    const deck = node.deck;
    const firstStudyId = deck?._id ?? findFirstDeckId(node);

    return (
      <div key={node.fullPath}>
        <div
          className="group flex items-center gap-2 rounded-xl border border-transparent px-3 py-2.5 transition-colors hover:border-rule hover:bg-paper-2/70"
          style={{ paddingLeft: `${12 + depth * 20}px` }}
        >
          <button
            type="button"
            disabled={!hasChildren}
            onClick={() =>
              setCollapsed((prev) => {
                const next = new Set(prev);
                if (next.has(node.fullPath)) next.delete(node.fullPath);
                else next.add(node.fullPath);
                return next;
              })
            }
            className="flex h-5 w-5 shrink-0 items-center justify-center text-ink-4 disabled:opacity-0"
            aria-label={isCollapsed ? "Expand subdecks" : "Collapse subdecks"}
          >
            {isCollapsed ? (
              <ChevronRight size={13} />
            ) : (
              <ChevronDown size={13} />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (firstStudyId) {
                setClockMs(Date.now());
                setStudyingDeckId(firstStudyId);
              }
            }}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <span className="truncate text-sm font-medium text-ink group-hover:text-accent-2">
              {node.label}
            </span>
            <span className="hidden font-mono text-[10px] text-ink-4 sm:inline">
              {node.totalCards} card{node.totalCards === 1 ? "" : "s"}
            </span>
          </button>

          <div className="flex shrink-0 items-center font-mono text-xs tabular-nums">
            <span
              className={`w-11 text-right ${
                node.newCount > 0
                  ? "font-semibold text-blue-600 dark:text-blue-400"
                  : "text-ink-4/50"
              }`}
              title="New"
            >
              {node.newCount}
            </span>
            <span
              className={`w-11 text-right ${
                node.learningCount > 0
                  ? "font-semibold text-rose-600 dark:text-rose-400"
                  : "text-ink-4/50"
              }`}
              title="Learning"
            >
              {node.learningCount}
            </span>
            <span
              className={`w-11 text-right ${
                node.reviewCount > 0
                  ? "font-semibold text-emerald-600 dark:text-emerald-400"
                  : "text-ink-4/50"
              }`}
              title="To review"
            >
              {node.reviewCount}
            </span>
          </div>

          {!isNarrowPane && (
            <div className="ml-3 hidden w-[136px] shrink-0 items-center justify-end gap-0.5 sm:flex sm:opacity-0 sm:group-hover:opacity-100">
              {deck && (
                <>
                  <button
                    type="button"
                    title="Add card"
                    onClick={() => {
                      setEditingNote(null);
                      setEditorDeckId(deck._id);
                      setEditorOpen(true);
                    }}
                    className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
                  >
                    <Plus size={13} />
                  </button>
                  <button
                    type="button"
                    title="Browse cards"
                    onClick={() => setBrowserDeck(deck)}
                    className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
                  >
                    <List size={13} />
                  </button>
                  <button
                    type="button"
                    title="Deck options"
                    onClick={() => setOptionsDeck(deck)}
                    className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
                  >
                    <Settings2 size={13} />
                  </button>
                  <button
                    type="button"
                    title="Export deck (.apkg)"
                    onClick={() => void handleExport(deck._id, deck.name)}
                    className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
                  >
                    <Download size={13} />
                  </button>
                  <button
                    type="button"
                    title="Delete deck"
                    onClick={() => setDeleteTarget(deck)}
                    className="rounded p-1.5 text-ink-4 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400"
                  >
                    <Trash2 size={13} />
                  </button>
                </>
              )}
            </div>
          )}
          {deck && (
            <div
              className={`ml-2 flex shrink-0 items-center gap-0.5 ${isNarrowPane ? "" : "sm:hidden"}`}
            >
              <button
                type="button"
                title="Browse cards"
                onClick={() => setBrowserDeck(deck)}
                className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
              >
                <List size={13} />
              </button>
              <button
                type="button"
                title="Deck options"
                onClick={() => setOptionsDeck(deck)}
                className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
              >
                <Settings2 size={13} />
              </button>
            </div>
          )}
        </div>
        {hasChildren &&
          !isCollapsed &&
          node.children.map((child) => renderDeckNode(child, depth + 1))}
      </div>
    );
  }

  // ── Active Study Session View ──────────────────────────────────────────
  if (studyingDeckId) {
    const activeState = current?.card.state;
    const isLearningQueue =
      activeState === "learning" || activeState === "relearning";

    if (isMobile) {
      return (
        <div className="animate-ios-push flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
          <IosNavBar
            collapsed
            left={
              <IosBackButton
                label="Decks"
                onClick={() => setStudyingDeckId(null)}
              />
            }
            center={
              queue ? (
                <div className="flex items-center gap-3 font-mono text-[13px] font-semibold tabular-nums">
                  <span
                    className={`text-blue-600 dark:text-blue-400 ${activeState === "new" ? "underline decoration-2 underline-offset-4" : ""}`}
                  >
                    {queue.counts.newCount}
                  </span>
                  <span
                    className={`text-rose-600 dark:text-rose-400 ${isLearningQueue ? "underline decoration-2 underline-offset-4" : ""}`}
                  >
                    {queue.counts.learningCount}
                  </span>
                  <span
                    className={`text-emerald-600 dark:text-emerald-400 ${activeState === "review" ? "underline decoration-2 underline-offset-4" : ""}`}
                  >
                    {queue.counts.reviewCount}
                  </span>
                </div>
              ) : (
                <span className="truncate font-display text-[15px] font-semibold text-ink">
                  Study
                </span>
              )
            }
            right={
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  disabled={!queue?.canUndo}
                  onClick={() => void handleUndo()}
                  aria-label="Undo last review"
                  className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full text-ink-2 active:bg-paper-2 disabled:opacity-30"
                >
                  <Undo2 size={17} />
                </button>
                {current && (
                  <button
                    type="button"
                    onClick={() => setMobileStudyMoreOpen(true)}
                    aria-label="Card actions"
                    className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full text-ink-2 active:bg-paper-2"
                  >
                    <MoreHorizontal size={20} />
                  </button>
                )}
              </div>
            }
          />

          {/* Elapsed review progress hairline */}
          {current && timerCapSeconds > 0 && !revealed && (
            <div className="h-[2.5px] w-full shrink-0 bg-paper-3/60">
              <div
                className={`h-full transition-all duration-1000 ease-linear ${
                  elapsedSec >= timerCapSeconds * 0.85
                    ? "bg-rose-500"
                    : elapsedSec >= timerCapSeconds * 0.65
                      ? "bg-amber-500"
                      : "bg-accent"
                }`}
                style={{
                  width: `${Math.max(0, Math.min(100, ((timerCapSeconds - elapsedSec) / timerCapSeconds) * 100))}%`,
                }}
              />
            </div>
          )}

          {pomodoro?.phase === "rest" && !breakBannerDismissed && (
            <div className="shrink-0 border-b border-emerald-500/25 bg-emerald-500/10 px-4 py-2.5 text-[13px] text-emerald-900 dark:text-emerald-200">
              <div className="flex items-center justify-between gap-2">
                <span>
                  Focus done — <strong>{sprintCardsCount}</strong> reviewed!
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStudyingDeckId(null)}
                    className="rounded-full bg-emerald-700 px-3 py-1 text-[12px] font-semibold text-white"
                  >
                    Break
                  </button>
                  <button
                    type="button"
                    onClick={() => setBreakBannerDismissed(true)}
                    className="text-[12px] font-medium opacity-75"
                  >
                    Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Card Stage */}
          <div className="ios-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4">
            {queue === undefined ? (
              <div className="flex flex-1 items-center justify-center">
                <Loader2 size={24} className="animate-spin text-ink-4" />
              </div>
            ) : queue === null ? (
              <div className="my-auto rounded-[18px] border border-rule bg-paper-2/50 p-8 text-center">
                <p className="font-display text-[20px] text-ink">
                  Deck not found
                </p>
                <button
                  type="button"
                  onClick={() => setStudyingDeckId(null)}
                  className="mt-4 rounded-full bg-ink px-6 py-2.5 text-[15px] font-semibold text-paper"
                >
                  Back to Decks
                </button>
              </div>
            ) : !current || !rendered ? (
              <div className="my-auto rounded-[18px] border border-rule bg-paper-2/50 p-8 text-center">
                <p className="m-0 font-display text-[22px] font-semibold text-ink">
                  All caught up!
                </p>
                <p className="mt-1.5 text-[14px] text-ink-3">
                  {queue.counts.reviewedToday} review
                  {queue.counts.reviewedToday === 1 ? "" : "s"} logged today in{" "}
                  {queue.deck.name}.
                </p>
                {queue.nextLearnDueAt && queue.nextLearnDueAt > clockMs && (
                  <p className="mt-2 font-mono text-[12px] text-rose-600 dark:text-rose-400">
                    Next learning card due in{" "}
                    {formatWait(queue.nextLearnDueAt - clockMs)}.
                  </p>
                )}
                <div className="mt-6 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setStudyingDeckId(null)}
                    className="h-12 w-full rounded-2xl bg-ink text-[15px] font-semibold text-paper active:scale-95"
                  >
                    Back to Decks
                  </button>
                  {queue.canUndo && (
                    <button
                      type="button"
                      onClick={() => void handleUndo()}
                      className="h-11 w-full rounded-2xl border border-rule bg-paper text-[14px] font-medium text-ink-2"
                    >
                      Undo Last Review
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col gap-3">
                <div className="flex items-center justify-between px-1 font-mono text-[11px] text-ink-4">
                  <span className="truncate">{current.cardDeckName}</span>
                  {current.card.flags ? (
                    <Flag
                      size={12}
                      className={
                        FLAG_COLORS[current.card.flags] ?? "text-ink-4"
                      }
                    />
                  ) : null}
                </div>

                <div
                  onClick={() => {
                    if (!revealed && !rendered.front.typeField) {
                      setRevealed(true);
                    }
                  }}
                  className="flex min-h-[280px] flex-1 flex-col justify-center rounded-[20px] border border-rule/80 bg-paper-2/40 p-5 shadow-[0_2px_12px_rgba(25,15,5,0.05)]"
                >
                  <AnkiCardFrame
                    html={revealed ? rendered.back.html : rendered.front.html}
                    css={current.notetype.css}
                    isDark={isDark}
                    sounds={
                      revealed ? rendered.back.sounds : rendered.front.sounds
                    }
                    extraReplaySounds={revealed ? rendered.front.sounds : []}
                    mediaUrls={mediaUrls}
                    autoPlaySounds={autoPlayAudio}
                    replaySignal={replaySignal}
                    typeField={!revealed ? rendered.front.typeField : null}
                    typedAnswer={typedAnswer}
                    onTypedAnswerChange={setTypedAnswer}
                    onSubmitTypeAnswer={() => setRevealed(true)}
                    playKey={`${current.card._id}:${revealed ? "b" : "f"}`}
                  />
                </div>

                {current.note.tags.length > 0 && (
                  <div className="flex flex-wrap justify-center gap-1.5 pb-2">
                    {current.note.tags.slice(0, 6).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-rule bg-paper-2 px-2.5 py-0.5 font-mono text-[10.5px] text-ink-4"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Thumb-Zone Rating Dock */}
          {current && rendered && (
            <div className="ios-glass ios-hairline-t pb-safe shrink-0 px-4 pt-3">
              <div className="pb-2">
                {!revealed ? (
                  <button
                    type="button"
                    disabled={answering || isAwaitingQueueAdvance}
                    onClick={() => setRevealed(true)}
                    className="ios-chrome flex h-[52px] w-full items-center justify-center rounded-2xl bg-ink text-[16px] font-semibold text-paper shadow-paper-1 transition-transform active:scale-[0.98] disabled:opacity-45"
                  >
                    Show Answer
                  </button>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        {
                          grade: 1 as const,
                          label: "Again",
                          cls: "border-rose-500/40 bg-rose-500/12 text-rose-700 active:bg-rose-500/25 dark:text-rose-300",
                        },
                        {
                          grade: 2 as const,
                          label: "Hard",
                          cls: "border-amber-500/40 bg-amber-500/12 text-amber-800 active:bg-amber-500/25 dark:text-amber-300",
                        },
                        {
                          grade: 3 as const,
                          label: "Good",
                          cls: "border-emerald-500/40 bg-emerald-500/12 text-emerald-800 active:bg-emerald-500/25 dark:text-emerald-300",
                        },
                        {
                          grade: 4 as const,
                          label: "Easy",
                          cls: "border-blue-500/40 bg-blue-500/12 text-blue-800 active:bg-blue-500/25 dark:text-blue-300",
                        },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.grade}
                        type="button"
                        disabled={answering || isAwaitingQueueAdvance}
                        onClick={() => void handleAnswer(btn.grade)}
                        className={`ios-chrome flex min-h-[60px] flex-col items-center justify-center rounded-2xl border px-1.5 py-2 transition-transform active:scale-95 disabled:opacity-45 ${btn.cls}`}
                      >
                        <span className="font-mono text-[11px] tabular-nums opacity-85">
                          {current.previews[btn.grade]}
                        </span>
                        <span className="mt-0.5 text-[14.5px] font-semibold">
                          {btn.label}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Study More Action Sheet */}
          <IosActionSheet
            open={mobileStudyMoreOpen}
            onOpenChange={setMobileStudyMoreOpen}
            title={queue?.deck.name ?? "Card Options"}
            actions={[
              {
                label: autoPlayAudio
                  ? "Autoplay Audio: On"
                  : "Autoplay Audio: Off",
                icon: autoPlayAudio ? (
                  <Volume2 size={17} />
                ) : (
                  <VolumeX size={17} />
                ),
                onSelect: toggleAutoPlayAudio,
              },
              {
                label: "Flag Card",
                icon: <Flag size={17} />,
                onSelect: () => setMobileFlagSheetOpen(true),
              },
              {
                label: "Edit Card",
                icon: <Pencil size={17} />,
                onSelect: openEditCurrent,
              },
              {
                label: "Bury Until Tomorrow",
                icon: <Pause size={17} />,
                onSelect: () => void handleQuickAction("bury"),
              },
              {
                label: "Suspend Card",
                icon: <EyeOff size={17} />,
                destructive: true,
                onSelect: () => void handleQuickAction("suspend"),
              },
              {
                label:
                  pomodoro?.status === "running"
                    ? "Pause Focus Sprint"
                    : "Start Focus Sprint",
                icon: <Timer size={17} />,
                onSelect: () => {
                  if (pomodoro?.status === "running") {
                    void pausePomodoro({});
                  } else {
                    void startPomodoro({ phase: "work", tzOffsetMinutes });
                  }
                },
              },
            ]}
          />

          <IosSheet
            open={mobileFlagSheetOpen}
            onOpenChange={setMobileFlagSheetOpen}
            title="Flag Card"
            height="auto"
          >
            <div className="grid grid-cols-4 gap-2.5 p-4 pb-6">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    setMobileFlagSheetOpen(false);
                    if (current) {
                      void setCardFlag({ cardId: current.card._id, flag: f });
                    }
                  }}
                  className={`ios-chrome flex h-12 items-center justify-center gap-1.5 rounded-xl border border-rule bg-paper text-[13.5px] font-medium active:scale-95 ${
                    f === 0 ? "text-ink-3" : FLAG_COLORS[f]
                  }`}
                >
                  {f === 0 ? "Clear" : <Flag size={16} />}
                </button>
              ))}
            </div>
          </IosSheet>

          <CardEditorModal
            open={editorOpen}
            onOpenChange={(next) => {
              setEditorOpen(next);
              if (!next) setEditingNote(null);
            }}
            decks={decks ?? []}
            defaultDeckId={studyingDeckId}
            editingNote={editingNote}
          />
        </div>
      );
    }

    return (
      <div className="flex flex-1 flex-col overflow-hidden bg-paper">
        {/* Session toolbar */}
        <div className="shrink-0 border-b border-rule px-4 py-2.5 sm:px-6">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setStudyingDeckId(null)}
                className="h-8 gap-1 px-2 text-xs text-ink-3"
              >
                <ArrowLeft size={14} /> Decks
              </Button>
              <span className="truncate text-xs font-medium text-ink">
                {queue?.deck.name ?? "Deck"}
              </span>
            </div>

            {queue && (
              <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                <span
                  className={`text-blue-600 dark:text-blue-400 ${activeState === "new" ? "underline decoration-2 underline-offset-4" : ""}`}
                >
                  {queue.counts.newCount}
                </span>
                <span
                  className={`text-rose-600 dark:text-rose-400 ${isLearningQueue ? "underline decoration-2 underline-offset-4" : ""}`}
                >
                  {queue.counts.learningCount}
                </span>
                <span
                  className={`text-emerald-600 dark:text-emerald-400 ${activeState === "review" ? "underline decoration-2 underline-offset-4" : ""}`}
                >
                  {queue.counts.reviewCount}
                </span>
                {timerCapSeconds > 0 && (
                  <span
                    className={`hidden tabular-nums sm:inline ${
                      autoFailOnTimeout &&
                      !revealed &&
                      elapsedSec >= timerCapSeconds * 0.75
                        ? "font-semibold text-rose-600 dark:text-rose-400"
                        : "text-ink-4"
                    }`}
                    title={
                      autoFailOnTimeout
                        ? `Timer: ${elapsedSec}s / ${timerCapSeconds}s (auto-marks Again at ${timerCapSeconds}s)`
                        : `Elapsed review timer (${elapsedSec}s / ${timerCapSeconds}s)`
                    }
                  >
                    {elapsedSec}s
                  </span>
                )}
                {pomodoro &&
                  pomodoro.status === "running" &&
                  pomoRemainingSec !== null && (
                    <button
                      type="button"
                      onClick={() => void pausePomodoro({})}
                      title="Active Pomodoro sprint — click to pause"
                      className="hidden items-center gap-1 rounded-md border border-accent-2/30 bg-accent-2/10 px-2 py-0.5 text-[10.5px] text-accent-2 sm:inline-flex"
                    >
                      <Timer size={10} />
                      {Math.floor(pomoRemainingSec / 60)}:
                      {String(pomoRemainingSec % 60).padStart(2, "0")}
                      {pomodoro.phase === "work" && (
                        <span className="opacity-75">· {sprintCardsCount}</span>
                      )}
                    </button>
                  )}
                {(!pomodoro || pomodoro.status !== "running") && (
                  <button
                    type="button"
                    onClick={() =>
                      void startPomodoro({ phase: "work", tzOffsetMinutes })
                    }
                    title="Start a Pomodoro focus sprint with this review"
                    className="hidden items-center gap-1 rounded-md border border-rule px-2 py-0.5 text-[10.5px] text-ink-4 hover:border-rule-2 hover:text-ink sm:inline-flex"
                  >
                    <Timer size={10} /> Focus
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={toggleAutoPlayAudio}
                title={
                  autoPlayAudio
                    ? "Autoplay audio ON (click to mute autoplay)"
                    : "Autoplay audio OFF (click to enable)"
                }
                className={`h-8 w-8 p-0 ${autoPlayAudio ? "text-ink-3" : "text-ink-4 opacity-60"}`}
              >
                {autoPlayAudio ? <Volume2 size={14} /> : <VolumeX size={14} />}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!queue?.canUndo}
                onClick={() => void handleUndo()}
                title="Undo last review (Z)"
                className="h-8 w-8 p-0 text-ink-3"
              >
                <Undo2 size={14} />
              </Button>
              {current && (
                <>
                  <div className="relative">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setFlagMenuOpen((o) => !o)}
                      title="Flag card (color bookmark for organizing; doesn't change scheduling)"
                      className={`h-8 w-8 p-0 ${current.card.flags ? (FLAG_COLORS[current.card.flags] ?? "text-ink-3") : "text-ink-3"}`}
                    >
                      <Flag size={14} />
                    </Button>
                    {flagMenuOpen && (
                      <div className="absolute right-0 top-9 z-30 flex items-center gap-1 rounded-lg border border-rule bg-paper p-1.5 shadow-paper-2">
                        {[0, 1, 2, 3, 4, 5, 6, 7].map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => {
                              setFlagMenuOpen(false);
                              void setCardFlag({
                                cardId: current.card._id,
                                flag: f,
                              });
                            }}
                            className={`flex h-6 w-6 items-center justify-center rounded text-[10px] hover:bg-paper-2 ${f === 0 ? "text-ink-4" : FLAG_COLORS[f]}`}
                            title={f === 0 ? "Clear flag" : `Flag ${f}`}
                          >
                            {f === 0 ? "×" : <Flag size={11} />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={openEditCurrent}
                    title="Edit note (E)"
                    className="h-8 w-8 p-0 text-ink-3"
                  >
                    <Pencil size={13} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleQuickAction("bury")}
                    title="Bury until tomorrow (B)"
                    className="h-8 w-8 p-0 text-ink-3"
                  >
                    <Pause size={13} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleQuickAction("suspend")}
                    title="Suspend card (S) — pause from daily reviews until unsuspended in Browse"
                    className="h-8 w-8 p-0 text-ink-3"
                  >
                    <EyeOff size={13} />
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Pomodoro break prompt banner when a focus sprint completes */}
        {pomodoro?.phase === "rest" && !breakBannerDismissed && (
          <div className="shrink-0 border-b border-emerald-500/25 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-900 dark:text-emerald-200 sm:px-6">
            <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
              <span>
                Focus sprint complete —{" "}
                <strong>
                  {sprintCardsCount} card{sprintCardsCount === 1 ? "" : "s"}
                </strong>{" "}
                reviewed! Time for a short break.
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setStudyingDeckId(null)}
                  className="h-7 text-[11px]"
                >
                  Take a break
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setBreakBannerDismissed(true)}
                  className="h-7 text-[11px]"
                >
                  Keep studying
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Card stage */}
        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-6 sm:px-8">
          {queue === undefined ? (
            <Loader2 size={22} className="animate-spin text-ink-4" />
          ) : queue === null ? (
            <div className="max-w-md rounded-2xl border border-rule bg-paper-2/50 p-10 text-center">
              <p className="font-display text-xl text-ink">Deck not found</p>
              <Button
                size="sm"
                onClick={() => setStudyingDeckId(null)}
                className="mt-5 bg-ink text-xs text-paper hover:bg-ink-2"
              >
                Back to decks
              </Button>
            </div>
          ) : !current || !rendered ? (
            <div className="max-w-md rounded-2xl border border-rule bg-paper-2/50 p-10 text-center">
              <p className="font-display text-xl text-ink">
                Congratulations! You finished for now
              </p>
              <p className="mt-1.5 text-xs text-ink-3">
                {queue.counts.reviewedToday} review
                {queue.counts.reviewedToday === 1 ? "" : "s"} logged today in{" "}
                {queue.deck.name}.
              </p>
              {queue.nextLearnDueAt && queue.nextLearnDueAt > clockMs && (
                <p className="mt-2 font-mono text-[11px] text-rose-600 dark:text-rose-400">
                  Next learning card due in{" "}
                  {formatWait(queue.nextLearnDueAt - clockMs)}.
                </p>
              )}
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {queue.canUndo && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleUndo()}
                    className="gap-1.5 text-xs"
                  >
                    <Undo2 size={13} /> Undo last
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => setStudyingDeckId(null)}
                  className="bg-ink text-xs text-paper hover:bg-ink-2"
                >
                  Back to decks
                </Button>
              </div>
            </div>
          ) : (
            <div className="w-full max-w-3xl space-y-5">
              <div className="flex items-center justify-between font-mono text-[10.5px] text-ink-4">
                <span className="truncate">
                  {current.cardDeckName} · {current.notetype.name}
                </span>
                {current.card.reps > 0 && (
                  <span className="shrink-0 tabular-nums">
                    reps {current.card.reps} · S{" "}
                    {current.card.stability.toFixed(1)}d · D{" "}
                    {current.card.difficulty.toFixed(1)}
                  </span>
                )}
              </div>

              <div className="relative min-h-[260px] overflow-hidden rounded-2xl border border-rule bg-paper-2/40 p-6 shadow-paper-2 sm:p-10">
                {timerCapSeconds > 0 && !revealed && (
                  <div className="absolute inset-x-0 top-0 h-1 bg-paper-3/60">
                    <div
                      className={`h-full transition-all duration-1000 ease-linear ${
                        elapsedSec >= timerCapSeconds * 0.85
                          ? "bg-rose-500"
                          : elapsedSec >= timerCapSeconds * 0.65
                            ? "bg-amber-500"
                            : "bg-accent-2/70"
                      }`}
                      style={{
                        width: `${Math.max(0, Math.min(100, ((timerCapSeconds - elapsedSec) / timerCapSeconds) * 100))}%`,
                      }}
                    />
                  </div>
                )}
                <AnkiCardFrame
                  html={revealed ? rendered.back.html : rendered.front.html}
                  css={current.notetype.css}
                  isDark={isDark}
                  sounds={
                    revealed ? rendered.back.sounds : rendered.front.sounds
                  }
                  extraReplaySounds={revealed ? rendered.front.sounds : []}
                  mediaUrls={mediaUrls}
                  autoPlaySounds={autoPlayAudio}
                  replaySignal={replaySignal}
                  typeField={!revealed ? rendered.front.typeField : null}
                  typedAnswer={typedAnswer}
                  onTypedAnswerChange={setTypedAnswer}
                  onSubmitTypeAnswer={() => setRevealed(true)}
                  playKey={`${current.card._id}:${revealed ? "b" : "f"}`}
                />
              </div>

              {current.note.tags.length > 0 && (
                <div className="flex flex-wrap justify-center gap-1.5">
                  {current.note.tags.slice(0, 8).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-rule bg-paper-2 px-2 py-0.5 font-mono text-[10px] text-ink-4"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom rating dock */}
        {current && rendered && (
          <div className="shrink-0 border-t border-rule bg-paper px-4 py-3 sm:px-6 sm:py-4">
            <div className="mx-auto max-w-xl">
              {!revealed ? (
                <Button
                  type="button"
                  disabled={answering || isAwaitingQueueAdvance}
                  onClick={() => setRevealed(true)}
                  className="h-11 w-full bg-ink text-sm font-medium text-paper hover:bg-ink-2"
                >
                  Show answer
                  <span className="ml-2 font-mono text-[10px] opacity-60">
                    Space
                  </span>
                </Button>
              ) : (
                <div className="grid grid-cols-4 gap-2">
                  {(
                    [
                      {
                        grade: 1 as const,
                        label: "Again",
                        cls: "border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300",
                      },
                      {
                        grade: 2 as const,
                        label: "Hard",
                        cls: "border-amber-500/40 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300",
                      },
                      {
                        grade: 3 as const,
                        label: "Good",
                        cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 hover:bg-emerald-500/20 dark:text-emerald-300",
                      },
                      {
                        grade: 4 as const,
                        label: "Easy",
                        cls: "border-blue-500/40 bg-blue-500/10 text-blue-800 hover:bg-blue-500/20 dark:text-blue-300",
                      },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.grade}
                      type="button"
                      disabled={answering || isAwaitingQueueAdvance}
                      onClick={() => void handleAnswer(btn.grade)}
                      className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 transition-colors disabled:opacity-50 ${btn.cls}`}
                    >
                      <span className="font-mono text-[10.5px] tabular-nums opacity-85">
                        {current.previews[btn.grade]}
                      </span>
                      <span className="mt-0.5 text-sm font-semibold">
                        {btn.label}
                      </span>
                      <span className="hidden font-mono text-[9.5px] opacity-55 sm:inline">
                        {btn.grade}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Shared modals accessible inside study session */}
        <CardEditorModal
          open={editorOpen}
          onOpenChange={(next) => {
            setEditorOpen(next);
            if (!next) setEditingNote(null);
          }}
          decks={decks ?? []}
          defaultDeckId={studyingDeckId}
          editingNote={editingNote}
        />
      </div>
    );
  }

  // ── Deck Browser & Stats Home View ────────────────────────────────────
  const maxDayCount = Math.max(1, ...(stats?.days.map((d) => d.count) ?? [1]));

  if (isMobile) {
    const renderMobileDeckNode = (
      node: DeckTreeNode,
      depth: number,
    ): React.ReactNode => {
      const hasChildren = node.children.length > 0;
      const isCollapsed = collapsed.has(node.fullPath);
      const deck = node.deck;
      const targetDeckId = deck?._id ?? findFirstDeckId(node);
      return (
        <div key={node.fullPath}>
          <div className="flex min-h-[56px] items-center gap-1.5 pr-2">
            <div
              className="flex min-w-0 flex-1 items-center gap-1.5 py-3 pl-3"
              style={{ paddingLeft: `${12 + depth * 18}px` }}
            >
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => toggleCollapse(node.fullPath)}
                  aria-label={
                    isCollapsed ? "Expand subdecks" : "Collapse subdecks"
                  }
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-4 active:bg-paper-2"
                >
                  {isCollapsed ? (
                    <ChevronRight size={15} />
                  ) : (
                    <ChevronDown size={15} />
                  )}
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  if (targetDeckId) startStudying(targetDeckId);
                }}
                className="min-w-0 flex-1 text-left active:opacity-65"
              >
                <div className="truncate text-[15.5px] font-medium text-ink">
                  {node.label}
                </div>
                <div className="font-mono text-[10.5px] text-ink-4">
                  {node.totalCards} card{node.totalCards === 1 ? "" : "s"}
                </div>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                if (targetDeckId) startStudying(targetDeckId);
              }}
              className="flex shrink-0 items-center gap-1.5 font-mono text-[12px] tabular-nums"
            >
              <span
                className={`min-w-[26px] rounded-md px-1.5 py-0.5 text-center ${
                  node.newCount > 0
                    ? "bg-blue-500/12 font-semibold text-blue-600 dark:text-blue-400"
                    : "text-ink-4/45"
                }`}
              >
                {node.newCount}
              </span>
              <span
                className={`min-w-[26px] rounded-md px-1.5 py-0.5 text-center ${
                  node.learningCount > 0
                    ? "bg-rose-500/12 font-semibold text-rose-600 dark:text-rose-400"
                    : "text-ink-4/45"
                }`}
              >
                {node.learningCount}
              </span>
              <span
                className={`min-w-[26px] rounded-md px-1.5 py-0.5 text-center ${
                  node.reviewCount > 0
                    ? "bg-emerald-500/12 font-semibold text-emerald-600 dark:text-emerald-400"
                    : "text-ink-4/45"
                }`}
              >
                {node.reviewCount}
              </span>
            </button>

            {deck && (
              <button
                type="button"
                aria-label={`Options for ${deck.name}`}
                onClick={() => setMobileDeckSheet(deck)}
                className="ios-chrome flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-4 active:bg-paper-2"
              >
                <MoreHorizontal size={17} />
              </button>
            )}
          </div>
          <div className="ml-4 h-[0.5px] bg-[var(--ios-hairline)]" />
          {hasChildren &&
            !isCollapsed &&
            node.children.map((child) =>
              renderMobileDeckNode(child, depth + 1),
            )}
        </div>
      );
    };

    return (
      <div className="space-y-4 px-4 pb-6">
        {/* Primary Action Strip */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingNote(null);
              setEditorDeckId(decks?.[0]?._id);
              setEditorOpen(true);
            }}
            className="ios-chrome flex h-11 flex-1 items-center justify-center gap-1.5 rounded-[13px] bg-ink text-[14.5px] font-semibold text-paper shadow-paper-1 active:scale-95"
          >
            <Plus size={16} /> Add Card
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="ios-chrome flex h-11 items-center justify-center gap-1.5 rounded-[13px] border border-rule/80 bg-[var(--ios-grouped-card)] px-4 text-[14px] font-medium text-ink active:bg-paper-2"
          >
            <Upload size={15} /> Import
          </button>
          <button
            type="button"
            onClick={() => setMobileToolsOpen(true)}
            aria-label="More deck tools"
            className="ios-chrome flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] border border-rule/80 bg-[var(--ios-grouped-card)] text-ink-2 active:bg-paper-2"
          >
            <MoreHorizontal size={18} />
          </button>
        </div>

        {/* Compact Stats Card */}
        {stats && stats.totalCards > 0 && (
          <div className="rounded-[16px] border border-rule/70 bg-[var(--ios-grouped-card)] p-4 space-y-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
                  Reviewed Today
                </div>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span className="font-display text-[26px] font-semibold tabular-nums text-ink">
                    {stats.todayCount}
                  </span>
                  {stats.retentionPct !== null && (
                    <span className="font-mono text-[11px] text-ink-4">
                      {stats.retentionPct}% 30d retention
                    </span>
                  )}
                </div>
              </div>
              <div className="flex h-9 w-24 items-end gap-[3px]">
                {stats.days.map((d) => (
                  <div
                    key={d.dateKey}
                    className={`flex-1 rounded-[2px] ${d.count > 0 ? "bg-accent" : "bg-paper-3"}`}
                    style={{
                      height: `${Math.max(14, Math.round((d.count / maxDayCount) * 100))}%`,
                    }}
                  />
                ))}
              </div>
            </div>

            <div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-paper-3">
                <div
                  className="bg-blue-500"
                  style={{
                    width: `${(stats.newCards / stats.totalCards) * 100}%`,
                  }}
                />
                <div
                  className="bg-rose-500"
                  style={{
                    width: `${(stats.learningCards / stats.totalCards) * 100}%`,
                  }}
                />
                <div
                  className="bg-emerald-400"
                  style={{
                    width: `${(stats.youngCards / stats.totalCards) * 100}%`,
                  }}
                />
                <div
                  className="bg-emerald-700"
                  style={{
                    width: `${(stats.matureCards / stats.totalCards) * 100}%`,
                  }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-ink-4">
                <span>New {stats.newCards}</span>
                <span>Learn {stats.learningCards}</span>
                <span>Young {stats.youngCards}</span>
                <span>Mature {stats.matureCards}</span>
              </div>
            </div>
          </div>
        )}

        {/* Inset Grouped Deck List */}
        {decks === undefined ? (
          <div className="space-y-2">
            <div className="h-14 animate-pulse rounded-[14px] bg-[var(--ios-grouped-card)]" />
            <div className="h-14 animate-pulse rounded-[14px] bg-[var(--ios-grouped-card)]" />
          </div>
        ) : decks.length === 0 ? (
          <div className="rounded-[18px] border border-dashed border-rule-2 bg-[var(--ios-grouped-card)] px-6 py-12 text-center">
            <Layers size={26} className="mx-auto mb-3 text-ink-4" />
            <p className="m-0 font-display text-[18px] font-medium text-ink">
              Bring Your Anki Decks Here
            </p>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-4">
              Import any .apkg or .colpkg from iPhone Files to study with full
              FSRS-6 scheduling, cloze deletions, images, and audio.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="h-12 w-full rounded-2xl bg-ink text-[15px] font-semibold text-paper active:scale-95"
              >
                Import .apkg Deck
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingNote(null);
                  setEditorDeckId(undefined);
                  setEditorOpen(true);
                }}
                className="h-11 w-full rounded-2xl border border-rule bg-paper text-[14px] font-medium text-ink-2"
              >
                Create First Card
              </button>
            </div>
          </div>
        ) : (
          <section className="space-y-1.5">
            <div className="flex items-center justify-between px-1 font-mono text-[10.5px] uppercase tracking-wider text-ink-4">
              <span>Decks</span>
              <div className="mr-10 flex items-center gap-1.5">
                <span className="w-[26px] text-center text-blue-600 dark:text-blue-400">
                  New
                </span>
                <span className="w-[26px] text-center text-rose-600 dark:text-rose-400">
                  Lrn
                </span>
                <span className="w-[26px] text-center text-emerald-600 dark:text-emerald-400">
                  Due
                </span>
              </div>
            </div>
            <div className="overflow-hidden rounded-[14px] border border-rule/60 bg-[var(--ios-grouped-card)]">
              {tree.map((node) => renderMobileDeckNode(node, 0))}
            </div>
          </section>
        )}

        {/* Deck Tools Sheet */}
        <IosActionSheet
          open={mobileToolsOpen}
          onOpenChange={setMobileToolsOpen}
          title="Anki Deck Tools"
          actions={[
            {
              label: "New Deck",
              icon: <FolderPlus size={17} />,
              onSelect: () => setNewDeckOpen(true),
            },
            {
              label: "Import .apkg / .colpkg",
              icon: <Upload size={17} />,
              onSelect: () => setImportOpen(true),
            },
            ...((decks?.length ?? 0) > 0
              ? [
                  exporting
                    ? {
                        label: "Cancel Export",
                        icon: <X size={17} />,
                        destructive: true,
                        onSelect: handleCancelExport,
                      }
                    : {
                        label: "Export All Decks (.apkg)",
                        icon: <Download size={17} />,
                        onSelect: () => void handleExport(),
                      },
                ]
              : []),
            {
              label: "Manage Note Types",
              icon: <Settings2 size={17} />,
              onSelect: () => setNotetypesOpen(true),
            },
          ]}
        />

        {/* Per-Deck Action Sheet (restores ALL deck actions on mobile!) */}
        <IosActionSheet
          open={Boolean(mobileDeckSheet)}
          onOpenChange={(open) => !open && setMobileDeckSheet(null)}
          title={mobileDeckSheet?.name}
          description={
            mobileDeckSheet
              ? `${mobileDeckSheet.totalCards} cards · ${mobileDeckSheet.newCount} new · ${mobileDeckSheet.learningCount} learning · ${mobileDeckSheet.reviewCount} due`
              : undefined
          }
          actions={
            mobileDeckSheet
              ? [
                  {
                    label: "Study Now",
                    icon: <Layers size={17} className="text-accent-2" />,
                    onSelect: () => startStudying(mobileDeckSheet._id),
                  },
                  {
                    label: "Add Card to Deck",
                    icon: <Plus size={17} />,
                    onSelect: () => {
                      setEditingNote(null);
                      setEditorDeckId(mobileDeckSheet._id);
                      setEditorOpen(true);
                    },
                  },
                  {
                    label: "Browse Cards",
                    icon: <List size={17} />,
                    onSelect: () => setBrowserDeck(mobileDeckSheet),
                  },
                  {
                    label: "Deck Options (FSRS)",
                    icon: <Settings2 size={17} />,
                    onSelect: () => setOptionsDeck(mobileDeckSheet),
                  },
                  {
                    label: "Export Deck (.apkg)",
                    icon: <Download size={17} />,
                    onSelect: () =>
                      void handleExport(
                        mobileDeckSheet._id,
                        mobileDeckSheet.name,
                      ),
                  },
                  {
                    label: "Move Deck to Archive",
                    icon: <Trash2 size={17} />,
                    destructive: true,
                    onSelect: () => setDeleteTarget(mobileDeckSheet),
                  },
                ]
              : []
          }
        />

        {/* New Deck iOS Sheet */}
        <IosSheet
          open={newDeckOpen}
          onOpenChange={setNewDeckOpen}
          title="Create Deck"
          keyboardAware
          leftAction={
            <button
              type="button"
              onClick={() => setNewDeckOpen(false)}
              className="min-h-[36px] text-[15px] text-ink-3"
            >
              Cancel
            </button>
          }
          rightAction={
            <button
              type="button"
              disabled={!newDeckName.trim()}
              onClick={() => void handleCreateDeck()}
              className="min-h-[36px] text-[15px] font-semibold text-accent-2 disabled:opacity-35"
            >
              Create
            </button>
          }
        >
          <div className="p-4 pb-6">
            <div className="rounded-[12px] border border-rule bg-paper px-3.5 py-2.5">
              <input
                autoFocus
                value={newDeckName}
                onChange={(e) => setNewDeckName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateDeck();
                }}
                placeholder="e.g. Japanese::Core 2k"
                className="w-full bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-4"
              />
            </div>
            <p className="mt-2 px-1 text-[12.5px] text-ink-4">
              Use <code className="font-mono">::</code> to nest subdecks
              automatically.
            </p>
          </div>
        </IosSheet>

        {/* Shared Anki Modals */}
        <AnkiImportModal
          open={importOpen}
          onOpenChange={setImportOpen}
          initialFile={externalApkgFile}
          onInitialFileConsumed={() => setExternalApkgFile(null)}
        />
        <DeckOptionsModal
          deck={optionsDeck}
          open={Boolean(optionsDeck)}
          onOpenChange={(next) => {
            if (!next) setOptionsDeck(null);
          }}
        />
        <CardBrowserModal
          deck={browserDeck}
          open={Boolean(browserDeck)}
          onOpenChange={(next) => {
            if (!next) setBrowserDeck(null);
          }}
          onEditNote={(note) => {
            setEditingNote(note);
            setEditorOpen(true);
          }}
        />
        <CardEditorModal
          open={editorOpen}
          onOpenChange={(next) => {
            setEditorOpen(next);
            if (!next) setEditingNote(null);
          }}
          decks={decks ?? []}
          defaultDeckId={editorDeckId}
          editingNote={editingNote}
        />
        <NotetypeManagerModal
          open={notetypesOpen}
          onOpenChange={setNotetypesOpen}
        />
        <ConfirmDeleteDialog
          open={Boolean(deleteTarget)}
          title={`Move "${deleteTarget?.name ?? ""}" to Archive?`}
          description="This deck, its cards, and review history will move to Archive and can be restored before being automatically deleted."
          confirmLabel="Move to Archive"
          onOpenChange={(next) => {
            if (!next) setDeleteTarget(null);
          }}
          onConfirm={() => void handleConfirmDeleteDeck()}
        />
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="w-full space-y-6">
        {/* Actions row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-ink-3">
            FSRS-6 spaced repetition · synced across every device
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {runningInDesktop && (decks?.length ?? 0) > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void openDesktopMicroReview({
                    reason: "manual",
                    activate: true,
                  })
                }
                data-testid="open-micro-review-button"
                className="h-8 gap-1.5 text-xs"
              >
                <PictureInPicture2 size={13} /> Micro-Review
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setImportOpen(true)}
              className="h-8 gap-1.5 text-xs"
            >
              <Upload size={13} /> Import .apkg
            </Button>
            {(decks?.length ?? 0) > 0 &&
              (exporting ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCancelExport}
                  className="h-8 gap-1.5 border-rose-500/40 text-xs text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                >
                  <X size={13} /> Cancel export
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleExport()}
                  className="h-8 gap-1.5 text-xs"
                >
                  <Download size={13} /> Export
                </Button>
              ))}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setNotetypesOpen(true)}
              className="h-8 gap-1.5 text-xs"
            >
              <Settings2 size={13} /> Note types
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setNewDeckOpen(true)}
              className="h-8 gap-1.5 text-xs"
            >
              <FolderPlus size={13} /> New deck
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setEditingNote(null);
                setEditorDeckId(decks?.[0]?._id);
                setEditorOpen(true);
              }}
              className="h-8 gap-1.5 bg-ink text-xs text-paper hover:bg-ink-2"
            >
              <Plus size={13} /> Add card
            </Button>
          </div>
        </div>

        {/* Stats strip */}
        {stats && stats.totalCards > 0 && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(175px,1fr))] gap-3 rounded-2xl border border-rule bg-paper-2/40 p-4">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
                Reviewed today
              </div>
              <div className="mt-1 font-display text-2xl text-ink tabular-nums">
                {stats.todayCount}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-ink-4">
                {stats.retentionPct !== null
                  ? `${stats.retentionPct}% 30-day retention`
                  : "No review history yet"}
              </div>
            </div>

            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
                Card maturity ({stats.totalCards})
              </div>
              <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-paper-3">
                <div
                  className="bg-blue-500"
                  style={{
                    width: `${(stats.newCards / stats.totalCards) * 100}%`,
                  }}
                />
                <div
                  className="bg-rose-500"
                  style={{
                    width: `${(stats.learningCards / stats.totalCards) * 100}%`,
                  }}
                />
                <div
                  className="bg-emerald-400"
                  style={{
                    width: `${(stats.youngCards / stats.totalCards) * 100}%`,
                  }}
                />
                <div
                  className="bg-emerald-700"
                  style={{
                    width: `${(stats.matureCards / stats.totalCards) * 100}%`,
                  }}
                />
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-[9.5px] text-ink-4">
                <span>New {stats.newCards}</span>
                <span>Learn {stats.learningCards}</span>
                <span>Young {stats.youngCards}</span>
                <span>Mature {stats.matureCards}</span>
              </div>
            </div>

            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-ink-4">
                Last 14 days
              </div>
              <div className="mt-2 flex h-9 items-end gap-1">
                {stats.days.map((d) => (
                  <div
                    key={d.dateKey}
                    title={`${d.dateKey}: ${d.count}`}
                    className={`flex-1 rounded-sm ${d.count > 0 ? "bg-accent-2" : "bg-paper-3"}`}
                    style={{
                      height: `${Math.max(14, Math.round((d.count / maxDayCount) * 100))}%`,
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Deck list */}
        {decks === undefined ? (
          <div className="space-y-2">
            <div className="h-12 animate-pulse rounded-xl border border-rule bg-paper-2" />
            <div className="h-12 animate-pulse rounded-xl border border-rule bg-paper-2" />
          </div>
        ) : decks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-rule p-10 text-center">
            <Layers size={26} className="mx-auto mb-3 text-ink-4" />
            <p className="font-display text-lg text-ink">
              Bring your Anki decks into Marginalia
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-ink-4">
              Import any `.apkg` or `.colpkg` file to keep your cards, progress,
              cloze deletions, images, audio, and FSRS memory state synced on
              every device — no desktop Anki required.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Button
                size="sm"
                onClick={() => setImportOpen(true)}
                className="gap-1.5 bg-ink text-xs text-paper hover:bg-ink-2"
              >
                <Upload size={13} /> Import .apkg
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingNote(null);
                  setEditorDeckId(undefined);
                  setEditorOpen(true);
                }}
                className="gap-1.5 text-xs"
              >
                <Plus size={13} /> Create first card
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-rule bg-paper p-2">
            <div className="flex items-center border-b border-rule/70 px-3 py-2 font-mono text-[10px] uppercase tracking-wider text-ink-4">
              <span className="flex-1 pl-7">Deck</span>
              <div className="flex shrink-0 items-center">
                <span className="w-11 text-right text-blue-600 dark:text-blue-400">
                  New
                </span>
                <span className="w-11 text-right text-rose-600 dark:text-rose-400">
                  Learn
                </span>
                <span className="w-11 text-right text-emerald-600 dark:text-emerald-400">
                  Due
                </span>
              </div>
              {!isNarrowPane && (
                <div className="ml-3 hidden w-[136px] shrink-0 sm:block" />
              )}
            </div>
            <div className="mt-1 space-y-0.5">
              {tree.map((node) => renderDeckNode(node, 0))}
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      <AnkiImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        initialFile={externalApkgFile}
        onInitialFileConsumed={() => setExternalApkgFile(null)}
      />

      <Dialog open={newDeckOpen} onOpenChange={setNewDeckOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display">Create deck</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={newDeckName}
            onChange={(e) => setNewDeckName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleCreateDeck();
            }}
            placeholder="e.g. Japanese::Core 2k"
          />
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setNewDeckOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!newDeckName.trim()}
              onClick={() => void handleCreateDeck()}
              className="bg-ink text-paper hover:bg-ink-2"
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DeckOptionsModal
        deck={optionsDeck}
        open={Boolean(optionsDeck)}
        onOpenChange={(next) => {
          if (!next) setOptionsDeck(null);
        }}
      />

      <CardBrowserModal
        deck={browserDeck}
        open={Boolean(browserDeck)}
        onOpenChange={(next) => {
          if (!next) setBrowserDeck(null);
        }}
        onEditNote={(note) => {
          setEditingNote(note);
          setEditorOpen(true);
        }}
      />

      <CardEditorModal
        open={editorOpen}
        onOpenChange={(next) => {
          setEditorOpen(next);
          if (!next) setEditingNote(null);
        }}
        decks={decks ?? []}
        defaultDeckId={editorDeckId}
        editingNote={editingNote}
      />

      <NotetypeManagerModal
        open={notetypesOpen}
        onOpenChange={setNotetypesOpen}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        title={`Move "${deleteTarget?.name ?? ""}" to Archive?`}
        description="This deck, its cards, and review history will move to Archive and can be restored before being automatically deleted."
        confirmLabel="Move to Archive"
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDeleteDeck()}
      />
    </div>
  );
}

function findFirstDeckId(node: DeckTreeNode): Id<"flashcardDecks"> | undefined {
  if (node.deck) return node.deck._id;
  for (const child of node.children) {
    const found = findFirstDeckId(child);
    if (found) return found;
  }
  return undefined;
}
