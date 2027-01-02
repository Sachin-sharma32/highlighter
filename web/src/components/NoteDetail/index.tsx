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
  ArrowLeft,
  Check,
  CheckSquare,
  ChevronDown,
  Folder,
  Headphones,
  History,
  Lightbulb,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pause,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import type { SerializedEditorState } from "lexical";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useNavigate } from "react-router-dom";
import { collectionPath, notePath } from "@/lib/routes";
import { useAppStore } from "@/store";
import { friendlyErrorMessage } from "@/lib/errors";
import { lexicalJsonFromMarkdown } from "@/lib/noteContent";
import { Editor } from "@/components/editor/editor";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { WorkspaceItemSwitcher } from "@/components/WorkspaceItemSwitcher";
import { BookmarkRibbon } from "@/components/BookmarkRibbon";
import { PaperDogEar } from "@/components/PaperDogEar";
import { extractNoteParagraphs } from "@/lib/noteParagraphs";
import {
  useTtsAudio,
  type TtsViewAttachment,
} from "@/contexts/TtsAudioContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePaneLayout } from "@/contexts/PaneLayoutContext";
import { isDesktopApp } from "@/lib/desktop";
import { IosBackButton, IosNavBar } from "@/components/mobile/IosNavBar";
import { IosActionSheet, IosSheet } from "@/components/mobile/IosSheet";
import { IosInsetGroup, IosInsetRow } from "@/components/mobile/IosInsetGroup";
import { IosSwipeBack } from "@/components/mobile/IosSwipeBack";
import { EqualizerBars, NoteListenButton } from "./NoteTtsDock";
import { NoteHistoryDialog } from "./NoteHistoryDialog";
import {
  NoteSummarizeButton,
  NoteSummaryPanel,
  type NoteAiMode,
} from "./NoteSummaryPanel";

const Whiteboard = lazy(() => import("./Whiteboard"));

type NoteType = "note" | "whiteboard";

type SavedAiInsight = {
  text: string;
  model: string;
  updatedAt: number;
};

type DetailNote = {
  _id: Id<"notes">;
  title: string;
  content: string;
  type?: NoteType;
  collectionId?: Id<"collections">;
  aiSummary?: SavedAiInsight;
  aiLayman?: SavedAiInsight;
  updatedAt: number;
};

type Collection = {
  _id: Id<"collections">;
  name: string;
};

const SAVE_DEBOUNCE_MS = 2000;

function parseSerialized(raw: string): SerializedEditorState | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as SerializedEditorState;
  } catch {
    return undefined;
  }
}

export function NoteDetail({
  mobileHidden = false,
}: {
  mobileHidden?: boolean;
}) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { collapseListColumn } = usePaneLayout();
  const {
    activeCollectionId,
    selectedNoteId,
    setSelectedNote,
    setAiDialogOpen,
    openSettings,
    sidePanelOpen,
  } = useAppStore();
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [mobileAiSheetOpen, setMobileAiSheetOpen] = useState(false);
  const [mobileCollectionSheetOpen, setMobileCollectionSheetOpen] =
    useState(false);
  const rootShow = mobileHidden
    ? collapseListColumn
      ? "hidden"
      : "hidden md:flex"
    : "flex";
  const reserveWebToggleSpace = !isMobile && !isDesktopApp() && !sidePanelOpen;
  const note = useQuery(
    api.notes.byId,
    selectedNoteId ? { id: selectedNoteId } : "skip",
  ) as DetailNote | null | undefined;
  const update = useMutation(api.notes.update);
  const createNote = useMutation(api.notes.create);
  const setCollection = useMutation(api.notes.setCollection);
  const remove = useMutation(api.notes.remove);
  const createTodo = useMutation(api.todos.create);
  const aiConfig = useQuery(api.settings.getAiConfig);
  const summarizeNote = useAction(api.ai.summarizeNote);
  const collections = (useQuery(api.collections.list) ?? []) as Collection[];

  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [restoreNonce, setRestoreNonce] = useState(0);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryMode, setSummaryMode] = useState<NoteAiMode>("summary");
  const [summaryLoadingKey, setSummaryLoadingKey] = useState<string | null>(
    null,
  );
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [savingSummaryNote, setSavingSummaryNote] = useState(false);
  const contentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestContentRef = useRef("");
  const latestTitleRef = useRef("");
  const dirtyContentNoteIdRef = useRef<Id<"notes"> | null>(null);
  const dirtyTitleNoteIdRef = useRef<Id<"notes"> | null>(null);
  const deletedNoteIdRef = useRef<Id<"notes"> | null>(null);
  const updateRef = useRef(update);
  const editorContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    updateRef.current = update;
  }, [update]);

  const isWhiteboard = note?.type === "whiteboard";
  const fallbackTitle = isWhiteboard ? "Untitled whiteboard" : "Untitled note";
  const currentCollection = collections.find(
    (c) => c._id === note?.collectionId,
  );

  const getLatestContent = useCallback(
    () => latestContentRef.current || note?.content || "",
    [note?.content],
  );

  const getEditorRoot = useCallback(() => {
    return (
      editorContainerRef.current?.querySelector<HTMLElement>(
        ".ContentEditable__root",
      ) ?? null
    );
  }, []);

  const tts = useTtsAudio();
  const isThisNoteActive =
    tts.source?.kind === "note" &&
    tts.source.noteId === note?._id &&
    tts.status !== "idle";
  const noteTtsStatus = isThisNoteActive ? tts.status : "idle";
  const noteResume =
    note && !isThisNoteActive ? tts.noteResumeMap[note._id] : undefined;
  const otherPlayingTitle =
    !isThisNoteActive && tts.source && tts.status !== "idle"
      ? tts.source.kind === "book"
        ? tts.source.bookTitle
        : tts.source.title
      : undefined;

  const {
    registerView: registerTtsView,
    unregisterView: unregisterTtsView,
    refreshViewDomMaps: refreshTtsViewDomMaps,
    updateNoteSourceTitle,
  } = tts;

  // Attach this note's editor DOM to the global audio player while visible so
  // live word highlighting runs seamlessly whenever viewing the playing note,
  // and detaches cleanly (without stopping audio!) when switching notes.
  useEffect(() => {
    if (!note || isWhiteboard || mobileHidden) return;
    const key = `note:${note._id}`;
    const attachment: TtsViewAttachment = {
      key,
      getRoot: getEditorRoot,
    };
    registerTtsView(attachment);
    const raf = requestAnimationFrame(() => {
      refreshTtsViewDomMaps(key);
    });
    return () => {
      cancelAnimationFrame(raf);
      unregisterTtsView(key, attachment);
    };
  }, [
    getEditorRoot,
    isWhiteboard,
    mobileHidden,
    note,
    refreshTtsViewDomMaps,
    registerTtsView,
    unregisterTtsView,
  ]);

  const handleListenClick = useCallback(() => {
    if (!note || isWhiteboard) return;
    if (isThisNoteActive) {
      tts.togglePlayPause();
      return;
    }
    const saved = tts.noteResumeMap[note._id];
    void tts.playNote({
      noteId: note._id,
      title: titleDraft || note.title,
      content: getLatestContent(),
      route: notePath(note._id, activeCollectionId),
      startParagraph: saved?.paragraphIndex ?? 0,
      startChunk: saved?.chunkIndex,
    });
  }, [
    activeCollectionId,
    getLatestContent,
    isThisNoteActive,
    isWhiteboard,
    note,
    titleDraft,
    tts,
  ]);

  const hasReadableText = useMemo(() => {
    if (!note || isWhiteboard) return false;
    return (
      extractNoteParagraphs(titleDraft || note.title, note.content).length > 0
    );
  }, [isWhiteboard, note, titleDraft]);

  const flushPendingNoteSaves = useCallback(() => {
    if (titleTimer.current) {
      clearTimeout(titleTimer.current);
      titleTimer.current = null;
    }
    if (contentTimer.current) {
      clearTimeout(contentTimer.current);
      contentTimer.current = null;
    }
    const titleId = dirtyTitleNoteIdRef.current;
    if (titleId && titleId !== deletedNoteIdRef.current) {
      dirtyTitleNoteIdRef.current = null;
      void updateRef
        .current({ id: titleId, title: latestTitleRef.current })
        .catch(() => {
          toast.error("Couldn’t save title.");
        });
    }
    const contentId = dirtyContentNoteIdRef.current;
    if (contentId && contentId !== deletedNoteIdRef.current) {
      dirtyContentNoteIdRef.current = null;
      void updateRef
        .current({ id: contentId, content: latestContentRef.current })
        .catch(() => {
          toast.error("Couldn’t save note.");
        });
    }
  }, []);

  useEffect(() => {
    if (!note) return;
    setTitleDraft(note.title);
    latestTitleRef.current = note.title;
    latestContentRef.current = note.content;
    setSavedAt(null);
    setSummaryOpen(false);
    setSummaryError(null);
    return () => {
      flushPendingNoteSaves();
    };
    // Only reset the draft when switching notes; title edits are debounced locally.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?._id, flushPendingNoteSaves]);

  useEffect(() => {
    const onUnload = () => flushPendingNoteSaves();
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", onUnload);
    };
  }, [flushPendingNoteSaves]);

  const activeSummaryKey = note ? `${note._id}:${summaryMode}` : null;
  const activeSummary = note
    ? summaryMode === "layman"
      ? note.aiLayman
      : note.aiSummary
    : undefined;
  const summaryLoading = Boolean(
    activeSummaryKey && summaryLoadingKey === activeSummaryKey,
  );

  const generateSummary = useCallback(
    async (mode: NoteAiMode = summaryMode) => {
      if (!note || isWhiteboard) return;
      const cacheKey = `${note._id}:${mode}`;
      setSummaryMode(mode);
      setSummaryOpen(true);
      setSummaryLoadingKey(cacheKey);
      setSummaryError(null);
      try {
        await summarizeNote({
          noteId: note._id,
          title: titleDraft || note.title,
          content: latestContentRef.current || note.content,
          mode,
        });
      } catch (err) {
        setSummaryError(
          friendlyErrorMessage(
            err,
            "Could not generate AI response. Check your key in Settings → AI & MCP.",
          ),
        );
      } finally {
        setSummaryLoadingKey((cur) => (cur === cacheKey ? null : cur));
      }
    },
    [isWhiteboard, note, summarizeNote, summaryMode, titleDraft],
  );

  const handleSelectSummaryMode = useCallback(
    (mode: NoteAiMode) => {
      if (!note || isWhiteboard) return;
      setSummaryMode(mode);
      setSummaryOpen(true);
      setSummaryError(null);
      const saved = mode === "layman" ? note.aiLayman : note.aiSummary;
      if (saved) return;
      void generateSummary(mode);
    },
    [generateSummary, isWhiteboard, note],
  );

  const handleSaveSummaryAsNote = useCallback(async () => {
    if (!note || !activeSummary) return;
    setSavingSummaryNote(true);
    try {
      const baseTitle = (titleDraft || note.title || "Note").trim();
      const prefix = summaryMode === "layman" ? "Layman" : "Summary";
      const id = await createNote({
        type: "note",
        title: `${prefix} — ${baseTitle}`.slice(0, 80),
        content: lexicalJsonFromMarkdown(activeSummary.text),
      });
      toast.success(
        summaryMode === "layman"
          ? "Saved explanation as a note"
          : "Saved summary as a note",
      );
      navigate(notePath(id));
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save note."));
    } finally {
      setSavingSummaryNote(false);
    }
  }, [activeSummary, createNote, navigate, note, summaryMode, titleDraft]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen]);

  useEffect(() => {
    if (!isWhiteboard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "f" && e.key !== "F") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable
        )
          return;
      }
      // Capture phase + stopPropagation so the whiteboard's own "f" shortcut
      // (Frame tool) doesn't intercept fullscreen toggle.
      e.preventDefault();
      e.stopPropagation();
      setIsFullscreen((v) => !v);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, [isWhiteboard]);

  useEffect(() => {
    if (!isWhiteboard) setIsFullscreen(false);
  }, [isWhiteboard, selectedNoteId]);

  const handleTitleChange = useCallback(
    (next: string) => {
      setTitleDraft(next);
      if (!note) return;
      if (titleTimer.current) clearTimeout(titleTimer.current);
      const noteId = note._id;
      const fallback =
        note.type === "whiteboard" ? "Untitled whiteboard" : "Untitled note";
      const cleanTitle = next.trim() || fallback;
      latestTitleRef.current = cleanTitle;
      dirtyTitleNoteIdRef.current = noteId;
      updateNoteSourceTitle(noteId, cleanTitle);
      titleTimer.current = setTimeout(async () => {
        titleTimer.current = null;
        if (deletedNoteIdRef.current === noteId) return;
        dirtyTitleNoteIdRef.current = null;
        try {
          await update({
            id: noteId,
            title: cleanTitle,
          });
          setSavedAt(Date.now());
        } catch (err) {
          toast.error(
            friendlyErrorMessage(err, "Couldn’t save title. Please try again."),
          );
        }
      }, 500);
    },
    [note, update, updateNoteSourceTitle],
  );

  const handleCollectionChange = useCallback(
    async (value: string) => {
      if (!note) return;
      setCollectionOpen(false);
      try {
        await setCollection({
          id: note._id,
          collectionId:
            value === "none" ? undefined : (value as Id<"collections">),
        });
        toast.success(
          value === "none" ? "Removed from collection" : "Added to collection",
        );
      } catch (err) {
        toast.error(
          friendlyErrorMessage(
            err,
            "Couldn’t change the collection. Please try again.",
          ),
        );
      }
    },
    [note, setCollection],
  );

  const handleWhiteboardChange = useCallback(
    (serialized: string) => {
      if (!note) return;
      void (async () => {
        try {
          await update({ id: note._id, content: serialized });
          setSavedAt(Date.now());
        } catch (err) {
          toast.error(
            friendlyErrorMessage(
              err,
              "Couldn’t save whiteboard. Please try again.",
            ),
          );
        }
      })();
    },
    [note, update],
  );

  if (!selectedNoteId) {
    return (
      <div
        className={`${rootShow} flex-1 items-center justify-center bg-paper`}
      >
        <p data-testid="note-detail-empty" className="text-[13px] text-ink-4">
          Select a note to edit it here
        </p>
      </div>
    );
  }

  if (!note) {
    return (
      <div
        className={`${rootShow} flex-1 items-center justify-center bg-paper`}
      >
        <p className="text-[13px] text-ink-4">Loading…</p>
      </div>
    );
  }

  function scheduleContentSave(serialized: SerializedEditorState) {
    if (!note) return;
    if (contentTimer.current) clearTimeout(contentTimer.current);
    const noteId = note._id;
    const content = JSON.stringify(serialized);
    latestContentRef.current = content;
    dirtyContentNoteIdRef.current = noteId;
    contentTimer.current = setTimeout(async () => {
      contentTimer.current = null;
      if (deletedNoteIdRef.current === noteId) return;
      dirtyContentNoteIdRef.current = null;
      try {
        await update({ id: noteId, content });
        setSavedAt(Date.now());
      } catch (err) {
        toast.error(
          friendlyErrorMessage(err, "Couldn’t save note. Please try again."),
        );
      }
    }, SAVE_DEBOUNCE_MS);
  }

  async function handleDelete() {
    if (!note) return;
    const noteId = note._id;
    deletedNoteIdRef.current = noteId;
    dirtyTitleNoteIdRef.current = null;
    dirtyContentNoteIdRef.current = null;
    if (titleTimer.current) {
      clearTimeout(titleTimer.current);
      titleTimer.current = null;
    }
    if (contentTimer.current) {
      clearTimeout(contentTimer.current);
      contentTimer.current = null;
    }
    try {
      await remove({ id: noteId });
      tts.stopIfSourceMatches({ kind: "note", ids: [noteId] });
      setSelectedNote(null);
      navigate(collectionPath(activeCollectionId));
      toast.success(
        isWhiteboard ? "Whiteboard moved to Archive" : "Note moved to Archive",
      );
    } catch (err) {
      deletedNoteIdRef.current = null;
      toast.error(
        friendlyErrorMessage(
          err,
          isWhiteboard
            ? "We couldn’t delete that whiteboard. Please try again."
            : "We couldn’t delete that note. Please try again.",
        ),
      );
    }
  }

  function handleGoBack() {
    flushPendingNoteSaves();
    setSelectedNote(null);
    navigate(collectionPath(activeCollectionId));
  }

  function handleCreateTaskForNote() {
    if (!note) return;
    void createTodo({
      text: `Review: ${titleDraft.trim() || fallbackTitle}`,
      link: `${window.location.origin}${notePath(note._id, activeCollectionId)}`,
      linkTitle: titleDraft.trim() || fallbackTitle,
    })
      .then(() =>
        toast.success("Added to Tasks", {
          action: {
            label: "View",
            onClick: () => navigate("/tasks"),
          },
        }),
      )
      .catch((err) =>
        toast.error(friendlyErrorMessage(err, "Couldn’t create task.")),
      );
  }

  if (isMobile) {
    if (mobileHidden) return null;
    const parentCollection = collections.find(
      (c) => c._id === activeCollectionId,
    );
    const backLabel = parentCollection?.name ?? "Notes";
    const ttsBusy =
      noteTtsStatus === "loading-model" || noteTtsStatus === "synthesizing";
    const ttsActive =
      noteTtsStatus === "playing" ||
      noteTtsStatus === "paused" ||
      Boolean(noteResume);

    const mobileDocHeader = (
      <div className="px-5 pb-2 pt-4">
        <textarea
          rows={1}
          data-testid="note-title-input"
          value={titleDraft}
          onChange={(e) => {
            handleTitleChange(e.target.value);
            e.target.style.height = "auto";
            e.target.style.height = `${e.target.scrollHeight}px`;
          }}
          ref={(el) => {
            if (el) {
              el.style.height = "auto";
              el.style.height = `${el.scrollHeight}px`;
            }
          }}
          placeholder={fallbackTitle}
          className={cn(
            "w-full resize-none overflow-hidden border-0 bg-transparent p-0 font-display !text-[26px] font-semibold leading-[1.2] tracking-[-0.02em] text-ink outline-none placeholder:text-ink-4/70",
            isThisNoteActive &&
              tts.isReadingTitle &&
              "rounded bg-hl-amber/60 px-1 text-[oklch(18%_0.01_60)]",
          )}
        />
        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-b border-rule/60 pb-3">
          <button
            type="button"
            data-testid="note-collection-trigger"
            onClick={() => setMobileCollectionSheetOpen(true)}
            className="ios-chrome inline-flex min-h-[28px] items-center gap-1.5 rounded-full border border-rule bg-paper-2 px-2.5 text-[12px] font-medium text-ink-2 active:bg-paper-3"
          >
            <Folder size={12} className="text-accent-2" />
            <span className="max-w-[160px] truncate">
              {currentCollection?.name ?? "No collection"}
            </span>
            <ChevronDown size={11} className="text-ink-4" />
          </button>
          <span className="font-mono text-[11px] text-ink-4">
            {savedAt
              ? "Saved just now"
              : new Date(note.updatedAt).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}
          </span>
        </div>
      </div>
    );

    return (
      <IosSwipeBack
        onBack={handleGoBack}
        className="animate-ios-push min-h-0 flex-1 overflow-hidden bg-paper"
      >
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper"
          data-testid="note-detail"
        >
          <IosNavBar
            collapsed
            left={
              <IosBackButton
                label={backLabel}
                onClick={handleGoBack}
                testId="mobile-note-back"
              />
            }
            center={
              isWhiteboard ? (
                <input
                  data-testid="whiteboard-title-input"
                  value={titleDraft}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  placeholder={fallbackTitle}
                  className="w-full truncate bg-transparent text-center font-display !text-[16px] font-semibold text-ink outline-none placeholder:text-ink-4"
                />
              ) : (
                <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-4">
                  {savedAt ? "Saved" : "Note"}
                </span>
              )
            }
            right={
              <div className="flex items-center gap-0.5">
                {!isWhiteboard && (
                  <>
                    <button
                      type="button"
                      data-testid="note-tts-listen"
                      disabled={!hasReadableText}
                      onClick={handleListenClick}
                      aria-label="Listen aloud"
                      className={cn(
                        "ios-chrome flex h-9 w-9 items-center justify-center rounded-full transition-colors active:bg-paper-2 disabled:opacity-35",
                        ttsActive
                          ? "bg-accent-tint text-accent-2"
                          : "text-ink-2",
                      )}
                    >
                      {ttsBusy ? (
                        <Loader2
                          size={17}
                          className="animate-spin text-accent"
                        />
                      ) : noteTtsStatus === "playing" ? (
                        <EqualizerBars className="h-3 text-accent" />
                      ) : noteResume ? (
                        <Pause size={16} className="text-accent" />
                      ) : (
                        <Headphones size={18} />
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid="note-summarize-button"
                      onClick={() => setMobileAiSheetOpen(true)}
                      aria-label="AI actions"
                      className={cn(
                        "ios-chrome flex h-9 w-9 items-center justify-center rounded-full transition-colors active:bg-paper-2",
                        summaryOpen
                          ? "bg-accent-tint text-accent-2"
                          : "text-accent-2",
                      )}
                    >
                      {summaryLoading ? (
                        <Loader2 size={17} className="animate-spin" />
                      ) : (
                        <Sparkles size={18} />
                      )}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  data-testid="mobile-note-more"
                  onClick={() => setMobileMoreOpen(true)}
                  aria-label="More note options"
                  className="ios-chrome flex h-9 w-9 items-center justify-center rounded-full text-ink-2 active:bg-paper-2"
                >
                  <MoreHorizontal size={20} />
                </button>
              </div>
            }
          />

          <div
            ref={editorContainerRef}
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {isWhiteboard ? (
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center text-[14px] text-ink-4">
                    Loading whiteboard…
                  </div>
                }
              >
                <Whiteboard
                  key={`${note._id}:${restoreNonce}`}
                  initialContent={note.content}
                  onChange={handleWhiteboardChange}
                />
              </Suspense>
            ) : (
              <>
                <NoteSummaryPanel
                  open={summaryOpen}
                  mode={summaryMode}
                  loading={summaryLoading}
                  summary={activeSummary?.text ?? null}
                  model={activeSummary?.model ?? null}
                  error={summaryError}
                  hasAiKey={Boolean(aiConfig?.hasKey)}
                  savingNote={savingSummaryNote}
                  onModeChange={handleSelectSummaryMode}
                  onRegenerate={() => void generateSummary(summaryMode)}
                  onSaveAsNote={() => void handleSaveSummaryAsNote()}
                  onConfigureAi={() => openSettings("ai")}
                  onClose={() => setSummaryOpen(false)}
                />
                <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                  <Editor
                    key={`${note._id}:${restoreNonce}`}
                    editorSerializedState={parseSerialized(note.content)}
                    onSerializedChange={scheduleContentSave}
                    mobileHeader={mobileDocHeader}
                  />
                </div>
              </>
            )}
          </div>

          <IosActionSheet
            open={mobileAiSheetOpen}
            onOpenChange={setMobileAiSheetOpen}
            title="AI for this Note"
            actions={[
              {
                label: "Summarize Note",
                icon: <Sparkles size={17} className="text-accent-2" />,
                disabled: !hasReadableText,
                testId: "note-ai-summary-option",
                onSelect: () => handleSelectSummaryMode("summary"),
              },
              {
                label: "Explain in Plain Language",
                icon: <Lightbulb size={17} className="text-accent-2" />,
                disabled: !hasReadableText,
                testId: "note-ai-layman-option",
                onSelect: () => handleSelectSummaryMode("layman"),
              },
              {
                label: "Chat with Ask Marginalia",
                icon: <Sparkles size={17} />,
                onSelect: () => setAiDialogOpen(true),
              },
            ]}
          />

          <IosActionSheet
            open={mobileMoreOpen}
            onOpenChange={setMobileMoreOpen}
            title={titleDraft.trim() || fallbackTitle}
            actions={[
              {
                label: currentCollection
                  ? `Collection: ${currentCollection.name}`
                  : "Move to Collection",
                icon: <Folder size={17} />,
                onSelect: () => setMobileCollectionSheetOpen(true),
              },
              {
                label: "Turn into Task",
                icon: <CheckSquare size={17} />,
                onSelect: handleCreateTaskForNote,
              },
              {
                label: "Version History",
                icon: <History size={17} />,
                testId: "note-history-button",
                onSelect: () => {
                  flushPendingNoteSaves();
                  setHistoryOpen(true);
                },
              },
              {
                label: isWhiteboard
                  ? "Move Whiteboard to Archive"
                  : "Move Note to Archive",
                icon: <Trash2 size={17} />,
                destructive: true,
                onSelect: () => setDeleteDialogOpen(true),
              },
            ]}
          />

          <IosSheet
            open={mobileCollectionSheetOpen}
            onOpenChange={setMobileCollectionSheetOpen}
            title="Move to Collection"
            height="half"
          >
            <div className="p-4">
              <IosInsetGroup>
                <IosInsetRow
                  icon={<Folder size={15} />}
                  label="No collection"
                  trailing={
                    !note.collectionId ? (
                      <Check size={17} className="text-accent-2" />
                    ) : null
                  }
                  showDivider={collections.length > 0}
                  onClick={() => {
                    setMobileCollectionSheetOpen(false);
                    void handleCollectionChange("none");
                  }}
                />
                {collections.map((col, idx) => (
                  <IosInsetRow
                    key={col._id}
                    icon={<Folder size={15} />}
                    label={col.name}
                    trailing={
                      note.collectionId === col._id ? (
                        <Check size={17} className="text-accent-2" />
                      ) : null
                    }
                    showDivider={idx < collections.length - 1}
                    onClick={() => {
                      setMobileCollectionSheetOpen(false);
                      void handleCollectionChange(col._id);
                    }}
                  />
                ))}
              </IosInsetGroup>
            </div>
          </IosSheet>

          <ConfirmDeleteDialog
            open={deleteDialogOpen}
            title={
              isWhiteboard
                ? "Move whiteboard to Archive?"
                : "Move note to Archive?"
            }
            description={`This ${isWhiteboard ? "whiteboard" : "note"} will move to Archive and can be restored before being automatically deleted.`}
            confirmLabel="Move to Archive"
            onOpenChange={setDeleteDialogOpen}
            onConfirm={() => void handleDelete()}
          />
          <NoteHistoryDialog
            open={historyOpen}
            onOpenChange={setHistoryOpen}
            noteId={note._id}
            noteType={isWhiteboard ? "whiteboard" : "note"}
            currentTitle={titleDraft || note.title}
            getLatestContent={getLatestContent}
            onRestored={({
              title: restoredTitle,
              content: restoredContent,
            }) => {
              if (titleTimer.current) {
                clearTimeout(titleTimer.current);
                titleTimer.current = null;
              }
              if (contentTimer.current) {
                clearTimeout(contentTimer.current);
                contentTimer.current = null;
              }
              dirtyTitleNoteIdRef.current = null;
              dirtyContentNoteIdRef.current = null;
              latestTitleRef.current = restoredTitle;
              latestContentRef.current = restoredContent;
              setTitleDraft(restoredTitle);
              setSavedAt(Date.now());
              setRestoreNonce((n) => n + 1);
            }}
          />
        </div>
      </IosSwipeBack>
    );
  }

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 flex min-w-0 flex-col overflow-hidden bg-paper"
          : `${rootShow} min-w-0 flex-1 flex-col overflow-hidden bg-paper`
      }
      data-testid="note-detail"
    >
      <div
        className={cn(
          "flex shrink-0 flex-wrap items-center gap-2 border-b border-rule px-3 py-2 sm:gap-2.5 sm:px-4",
          reserveWebToggleSpace && !isFullscreen && "pr-14 sm:pr-14",
        )}
      >
        {/* Back to the list (mobile) or inline switcher (split screen / narrow pane). */}
        {collapseListColumn ? (
          <WorkspaceItemSwitcher onBeforeSwitch={flushPendingNoteSaves} />
        ) : (
          <button
            onClick={() => {
              flushPendingNoteSaves();
              setSelectedNote(null);
              navigate(collectionPath(activeCollectionId));
            }}
            aria-label="Back to list"
            title="Back to list"
            className="-ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink md:hidden"
          >
            <ArrowLeft size={15} />
          </button>
        )}
        <input
          data-testid={
            isWhiteboard ? "whiteboard-title-input" : "note-title-input"
          }
          value={titleDraft}
          onChange={(e) => handleTitleChange(e.target.value)}
          placeholder={fallbackTitle}
          className={cn(
            "-mx-1 min-w-[100px] flex-1 truncate rounded border-0 bg-transparent px-1 py-0.5 font-display text-sm font-medium text-ink outline-none transition-colors placeholder:text-ink-4 focus:outline-none",
            isThisNoteActive &&
              tts.isReadingTitle &&
              "bg-hl-amber/60 text-[oklch(18%_0.01_60)]",
          )}
        />
        <button
          type="button"
          title="Create a task linked to this note"
          aria-label="Create a task linked to this note"
          onClick={() => {
            void createTodo({
              text: `Review: ${titleDraft.trim() || fallbackTitle}`,
              link: `${window.location.origin}${notePath(note._id, activeCollectionId)}`,
              linkTitle: titleDraft.trim() || fallbackTitle,
            })
              .then(() =>
                toast.success("Added to Tasks", {
                  action: {
                    label: "View",
                    onClick: () => navigate("/tasks"),
                  },
                }),
              )
              .catch((err) =>
                toast.error(friendlyErrorMessage(err, "Couldn’t create task.")),
              );
          }}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          <CheckSquare size={13} />
        </button>
        {!isWhiteboard && (
          <div className="flex shrink-0 items-center gap-1.5">
            <NoteSummarizeButton
              loading={summaryLoading}
              open={summaryOpen}
              activeMode={summaryMode}
              disabled={!hasReadableText}
              onSelectMode={handleSelectSummaryMode}
            />
            <NoteListenButton
              status={noteTtsStatus}
              disabled={!hasReadableText}
              resumeLabel={noteResume ? "Paused" : undefined}
              switchFromTitle={otherPlayingTitle}
              onClick={handleListenClick}
            />
          </div>
        )}
        <Popover open={collectionOpen} onOpenChange={setCollectionOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="note-collection-trigger"
              className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 text-[11px] text-ink-2 hover:border-ink-4"
            >
              <Folder size={10} className="text-ink-4" />
              <span className="max-w-[140px] truncate">
                {currentCollection?.name ?? "No collection"}
              </span>
              <ChevronDown size={10} className="text-ink-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-48 p-1">
            <button
              type="button"
              onClick={() => void handleCollectionChange("none")}
              className={cn(
                "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-paper-2",
                !note.collectionId && "font-medium text-ink",
              )}
            >
              <Folder size={11} className="text-ink-4" /> No collection
            </button>
            {collections.map((collection) => (
              <button
                key={collection._id}
                type="button"
                onClick={() => void handleCollectionChange(collection._id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-paper-2",
                  note.collectionId === collection._id &&
                    "font-medium text-ink",
                )}
              >
                <Folder size={11} className="text-ink-4" />{" "}
                <span className="truncate">{collection.name}</span>
              </button>
            ))}
          </PopoverContent>
        </Popover>
        {(!collapseListColumn || savedAt) && (
          <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
            {savedAt ? "Saved" : isWhiteboard ? "Whiteboard" : "Editing"}
          </span>
        )}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              flushPendingNoteSaves();
              setHistoryOpen(true);
            }}
            title="Version history"
            aria-label="Version history"
            data-testid="note-history-button"
            className="flex h-7 w-7 items-center justify-center rounded text-ink-4 hover:bg-paper-2 hover:text-ink"
          >
            <History size={13} />
          </button>
          {isWhiteboard && (
            <button
              onClick={() => setIsFullscreen((v) => !v)}
              title={
                isFullscreen ? "Exit fullscreen (Esc / F)" : "Fullscreen (F)"
              }
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              className="flex h-7 w-7 items-center justify-center rounded text-ink-4 hover:bg-paper-2 hover:text-ink"
            >
              {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
          <button
            onClick={() => setDeleteDialogOpen(true)}
            title={isWhiteboard ? "Delete whiteboard" : "Delete note"}
            className="flex h-7 w-7 items-center justify-center rounded text-ink-4 hover:bg-paper-2 hover:text-red-500"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
      <ConfirmDeleteDialog
        open={deleteDialogOpen}
        title={
          isWhiteboard ? "Move whiteboard to Archive?" : "Move note to Archive?"
        }
        description={`This ${isWhiteboard ? "whiteboard" : "note"} will move to Archive and can be restored before being automatically deleted.`}
        confirmLabel="Move to Archive"
        onOpenChange={setDeleteDialogOpen}
        onConfirm={() => void handleDelete()}
      />
      <NoteHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        noteId={note._id}
        noteType={isWhiteboard ? "whiteboard" : "note"}
        currentTitle={titleDraft || note.title}
        getLatestContent={getLatestContent}
        onRestored={({ title: restoredTitle, content: restoredContent }) => {
          if (titleTimer.current) {
            clearTimeout(titleTimer.current);
            titleTimer.current = null;
          }
          if (contentTimer.current) {
            clearTimeout(contentTimer.current);
            contentTimer.current = null;
          }
          dirtyTitleNoteIdRef.current = null;
          dirtyContentNoteIdRef.current = null;
          latestTitleRef.current = restoredTitle;
          latestContentRef.current = restoredContent;
          setTitleDraft(restoredTitle);
          setSavedAt(Date.now());
          setRestoreNonce((n) => n + 1);
        }}
      />
      <div
        ref={editorContainerRef}
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        {isWhiteboard ? (
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center text-[13px] text-ink-4">
                Loading whiteboard…
              </div>
            }
          >
            <Whiteboard
              key={`${note._id}:${restoreNonce}`}
              initialContent={note.content}
              onChange={handleWhiteboardChange}
            />
          </Suspense>
        ) : (
          <>
            <NoteSummaryPanel
              open={summaryOpen}
              mode={summaryMode}
              loading={summaryLoading}
              summary={activeSummary?.text ?? null}
              model={activeSummary?.model ?? null}
              error={summaryError}
              hasAiKey={Boolean(aiConfig?.hasKey)}
              savingNote={savingSummaryNote}
              onModeChange={handleSelectSummaryMode}
              onRegenerate={() => void generateSummary(summaryMode)}
              onSaveAsNote={() => void handleSaveSummaryAsNote()}
              onConfigureAi={() => openSettings("ai")}
              onClose={() => setSummaryOpen(false)}
            />
            <div className="relative min-h-0 min-w-0 flex-1">
              <BookmarkRibbon />
              <Editor
                key={`${note._id}:${restoreNonce}`}
                editorSerializedState={parseSerialized(note.content)}
                onSerializedChange={scheduleContentSave}
              />
              <PaperDogEar
                itemId={`note:${note._id}`}
                className="rounded-none"
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
