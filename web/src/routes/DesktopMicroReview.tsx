import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  CheckCircle2,
  ExternalLink,
  Layers,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { AnkiCardFrame } from "@/components/Anki/AnkiCardFrame";
import { Button } from "@/components/ui/button";
import {
  extractReferencedMedia,
  renderAnkiCard,
} from "@/lib/anki/templateRenderer";
import {
  getPendingMicroReview,
  hideOverlayWindow,
  openMainRoute,
  revealOverlayWindow,
  subscribeDesktopMicroReviewOpened,
} from "@/lib/desktop";
import {
  DESKTOP_PREFS_EVENT,
  readDesktopPrefs,
  type DesktopCompanionPrefs,
} from "@/lib/desktopCompanion";
import {
  pickDefaultMicroReviewDeckId,
  useCachedFlashcardMedia,
} from "@/lib/desktopFlashcards";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const LAST_DECK_STORAGE_KEY = "marginalia.desktop.microReview.deckId";

function readSavedDeckId(): string | null {
  try {
    return localStorage.getItem(LAST_DECK_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveDeckId(id: string): void {
  try {
    localStorage.setItem(LAST_DECK_STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
}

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

export default function DesktopMicroReview() {
  const isDark = useIsDarkTheme();
  const tzOffsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);

  const [prefs, setPrefs] = useState<DesktopCompanionPrefs>(() =>
    readDesktopPrefs(),
  );
  const [clockMs, setClockMs] = useState(() => Date.now());
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(() =>
    readSavedDeckId(),
  );
  const [lastAnsweredNoteId, setLastAnsweredNoteId] = useState<
    Id<"flashcardNotes"> | undefined
  >(undefined);
  const [revealed, setRevealed] = useState(false);
  const [typedAnswer, setTypedAnswer] = useState("");
  const [answering, setAnswering] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [sessionDone, setSessionDone] = useState(0);
  const [sessionGoal, setSessionGoal] = useState(
    () => readDesktopPrefs().microReviewSessionSize,
  );
  const [replaySignal, setReplaySignal] = useState(0);
  const [autoPlayAudio, setAutoPlayAudio] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("marginalia:anki-autoplay") !== "0";
    } catch {
      return true;
    }
  });

  const cardStartedAtRef = useRef<number>(0);
  const revealedWindowRef = useRef(false);

  const decks = useQuery(api.flashcards.listDecks, {
    tzOffsetMinutes,
    nowMs: clockMs,
  });

  const effectiveDeckId = useMemo(
    () => pickDefaultMicroReviewDeckId(decks ?? [], selectedDeckId),
    [decks, selectedDeckId],
  );

  const queue = useQuery(
    api.flashcards.getReviewQueue,
    effectiveDeckId
      ? {
          deckId: effectiveDeckId as Id<"flashcardDecks">,
          includeSubdecks: true,
          tzOffsetMinutes,
          nowMs: clockMs,
          avoidNoteId: lastAnsweredNoteId,
        }
      : "skip",
  );

  const answerCard = useMutation(api.flashcards.answerCard);
  const undoLastReview = useMutation(api.flashcards.undoLastReview);

  // Sync prefs live when updated in Settings
  useEffect(() => {
    const onPrefs = (e: Event) => {
      const next = (e as CustomEvent<DesktopCompanionPrefs>).detail;
      const resolved = next ?? readDesktopPrefs();
      setPrefs(resolved);
      setSessionGoal(resolved.microReviewSessionSize);
    };
    window.addEventListener(DESKTOP_PREFS_EVENT, onPrefs);
    return () => window.removeEventListener(DESKTOP_PREFS_EVENT, onPrefs);
  }, []);

  // Listen for open/summon payloads from Rust (tray, hotkey, break trigger, deck pop-out)
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;

    const applyOpenPayload = (payload: {
      deckId: string | null;
      reason: string;
    }) => {
      if (payload.deckId) {
        setSelectedDeckId(payload.deckId);
        saveDeckId(payload.deckId);
      }
      setSessionDone(0);
      setSessionGoal(readDesktopPrefs().microReviewSessionSize);
      setRevealed(false);
      setTypedAnswer("");
      setClockMs(Date.now());
    };

    void getPendingMicroReview().then((pending) => {
      if (active && pending) applyOpenPayload(pending);
    });

    void subscribeDesktopMicroReviewOpened((payload) => {
      if (active) applyOpenPayload(payload);
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, []);

  // Reveal the native window only after initial data finishes loading (zero Loading flash)
  const isReady =
    decks !== undefined && (!effectiveDeckId || queue !== undefined);
  useEffect(() => {
    if (revealedWindowRef.current || !isReady) return;
    revealedWindowRef.current = true;
    void revealOverlayWindow();
  }, [isReady]);

  const current = queue?.current ?? null;
  const currentCardId = current?.card._id ?? null;
  const currentCardReps = current?.card.reps ?? 0;

  useEffect(() => {
    setRevealed(false);
    setTypedAnswer("");
    cardStartedAtRef.current = Date.now();
  }, [currentCardId, currentCardReps]);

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

  const reachedGoal = sessionDone >= sessionGoal;

  const handleAnswer = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!current || answering) return;
      setAnswering(true);
      try {
        const durationMs = Math.max(200, Date.now() - cardStartedAtRef.current);
        await answerCard({
          cardId: current.card._id,
          rating,
          durationMs,
          tzOffsetMinutes,
        });
        setLastAnsweredNoteId(current.note._id);
        setSessionDone((n) => n + 1);
        setClockMs(Date.now());
        setRevealed(false);
      } catch (err) {
        toast.error(friendlyErrorMessage(err, "Couldn’t save review."));
      } finally {
        setAnswering(false);
      }
    },
    [answerCard, answering, current, tzOffsetMinutes],
  );

  const handleUndo = useCallback(async () => {
    if (undoing) return;
    setUndoing(true);
    try {
      const res = await undoLastReview({});
      if (res.ok) {
        setSessionDone((n) => Math.max(0, n - 1));
        setClockMs(Date.now());
      }
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t undo review."));
    } finally {
      setUndoing(false);
    }
  }, [undoLastReview, undoing]);

  // Authentic Anki keyboard shortcuts inside the micro-review popup
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void hideOverlayWindow();
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target?.closest("input, textarea, select, [contenteditable='true']")
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
          e.preventDefault();
          void handleUndo();
        }
        return;
      }

      if (reachedGoal || !current) return;

      if (!revealed) {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          setRevealed(true);
        } else if (e.key.toLowerCase() === "r") {
          e.preventDefault();
          setReplaySignal((n) => n + 1);
        }
        return;
      }

      if (e.key === "1") {
        e.preventDefault();
        void handleAnswer(1);
      } else if (e.key === "2") {
        e.preventDefault();
        void handleAnswer(2);
      } else if (e.key === "3" || e.key === " " || e.key === "Enter") {
        e.preventDefault();
        void handleAnswer(3);
      } else if (e.key === "4") {
        e.preventDefault();
        void handleAnswer(4);
      } else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        setReplaySignal((n) => n + 1);
      } else if (e.key.toLowerCase() === "z") {
        e.preventDefault();
        void handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [current, handleAnswer, handleUndo, reachedGoal, revealed]);

  if (!isReady) return null;

  const counts = queue?.counts;
  const totalDue = counts
    ? counts.newCount + counts.learningCount + counts.reviewCount
    : 0;

  return (
    <div
      data-testid="desktop-micro-review"
      className="flex h-screen w-screen flex-col overflow-hidden border border-rule-2 bg-paper text-ink"
    >
      {/* Header / drag strip */}
      <div className="flex h-10 shrink-0 select-none items-center justify-between gap-2 border-b border-rule bg-paper-2 px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Layers size={13} className="shrink-0 text-accent" />
          <select
            aria-label="Select deck for micro-review"
            value={effectiveDeckId ?? ""}
            onChange={(e) => {
              const id = e.target.value;
              setSelectedDeckId(id);
              saveDeckId(id);
              setRevealed(false);
              setClockMs(Date.now());
            }}
            className="h-7 max-w-[180px] truncate rounded-md border border-rule bg-paper px-2 text-xs font-medium text-ink outline-none focus:border-accent"
          >
            {(decks ?? []).length === 0 ? (
              <option value="">No decks yet</option>
            ) : (
              (decks ?? []).map((d) => {
                const due = d.newCount + d.learningCount + d.reviewCount;
                return (
                  <option key={d._id} value={d._id}>
                    {d.name} ({due})
                  </option>
                );
              })
            )}
          </select>
          <span
            className="shrink-0 rounded-md border border-rule bg-paper px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink-3"
            title="Micro-session progress"
          >
            {sessionDone}/{sessionGoal}
          </span>
        </div>

        {/* Dedicated drag region so buttons never lose clicks */}
        <div
          data-tauri-drag-region
          title="Drag to move"
          className="h-full min-w-[12px] flex-1 cursor-grab active:cursor-grabbing"
        />

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              setAutoPlayAudio((prev) => {
                const next = !prev;
                try {
                  localStorage.setItem(
                    "marginalia:anki-autoplay",
                    next ? "1" : "0",
                  );
                } catch {
                  /* ignore */
                }
                return next;
              });
            }}
            title={autoPlayAudio ? "Mute auto-play audio" : "Auto-play audio"}
            aria-label="Toggle auto-play audio"
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            {autoPlayAudio ? <Volume2 size={13} /> : <VolumeX size={13} />}
          </button>

          {queue?.canUndo && (
            <button
              type="button"
              disabled={undoing}
              onClick={() => void handleUndo()}
              title="Undo last review (Z)"
              aria-label="Undo last review"
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-40"
            >
              <Undo2 size={13} />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              void hideOverlayWindow();
              void openMainRoute("/review");
            }}
            title="Open full Anki review"
            aria-label="Open full Anki review"
            className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            <ExternalLink size={12} />
          </button>

          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              void hideOverlayWindow();
            }}
            title="Close (Esc)"
            aria-label="Close micro-review"
            data-testid="micro-review-close"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Main card stage */}
      <div className="flex flex-1 flex-col overflow-y-auto px-4 py-4">
        {reachedGoal ? (
          <div className="m-auto flex max-w-xs flex-col items-center gap-3 text-center">
            <CheckCircle2 size={28} className="text-emerald-600" />
            <div className="space-y-1">
              <h2 className="m-0 font-display text-lg font-medium text-ink">
                Micro-session done!
              </h2>
              <p className="m-0 text-xs leading-relaxed text-ink-3">
                You knocked out {sessionDone} card
                {sessionDone === 1 ? "" : "s"}.
                {totalDue > 0
                  ? ` ${totalDue} more due in this deck.`
                  : " This deck is all caught up!"}
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              {totalDue > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setSessionGoal((g) => g + prefs.microReviewSessionSize)
                  }
                  className="h-8 text-xs"
                >
                  +{prefs.microReviewSessionSize} more cards
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                onClick={() => void hideOverlayWindow()}
                className="h-8 bg-ink px-4 text-xs text-paper hover:bg-ink-2"
              >
                Done
              </Button>
            </div>
          </div>
        ) : !current || !rendered ? (
          <div className="m-auto flex max-w-xs flex-col items-center gap-3 text-center">
            <Sparkles size={24} className="text-accent" />
            <div className="space-y-1">
              <h2 className="m-0 font-display text-lg font-medium text-ink">
                {(decks ?? []).length === 0
                  ? "No flashcard decks yet"
                  : "All caught up!"}
              </h2>
              <p className="m-0 text-xs leading-relaxed text-ink-3">
                {(decks ?? []).length === 0
                  ? "Import an .apkg deck (or double-click one in Explorer) to start reviewing here."
                  : "No cards are due right now in this deck."}
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  void hideOverlayWindow();
                  void openMainRoute("/review");
                }}
                className="h-8 text-xs"
              >
                Open Review
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void hideOverlayWindow()}
                className="h-8 bg-ink px-4 text-xs text-paper hover:bg-ink-2"
              >
                Close
              </Button>
            </div>
          </div>
        ) : (
          <div className="my-auto w-full">
            <AnkiCardFrame
              html={revealed ? rendered.back.html : rendered.front.html}
              css={current.notetype.css}
              isDark={isDark}
              sounds={revealed ? rendered.back.sounds : rendered.front.sounds}
              extraReplaySounds={revealed ? rendered.front.sounds : []}
              mediaUrls={mediaUrls}
              autoPlaySounds={autoPlayAudio}
              replaySignal={replaySignal}
              typeField={!revealed ? rendered.front.typeField : null}
              typedAnswer={typedAnswer}
              onTypedAnswerChange={setTypedAnswer}
              onSubmitTypeAnswer={() => setRevealed(true)}
              playKey={`${current.card._id}:${current.card.reps}:${revealed ? "back" : "front"}`}
            />
          </div>
        )}
      </div>

      {/* Bottom answer / flip bar */}
      {!reachedGoal && current && rendered && (
        <div className="shrink-0 border-t border-rule bg-paper-2 px-3 py-2.5">
          {!revealed ? (
            <div className="flex items-center justify-between gap-2">
              {counts && (
                <div className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums">
                  <span className="text-sky-600 dark:text-sky-400">
                    {counts.newCount} new
                  </span>
                  <span className="text-amber-600 dark:text-amber-400">
                    {counts.learningCount} lrn
                  </span>
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {counts.reviewCount} rev
                  </span>
                </div>
              )}
              <Button
                type="button"
                size="sm"
                onClick={() => setRevealed(true)}
                data-testid="micro-review-show-answer"
                className="ml-auto h-8 bg-ink px-4 text-xs font-medium text-paper hover:bg-ink-2"
              >
                Show Answer
                <kbd className="ml-2 rounded border border-paper/25 px-1 font-mono text-[9.5px] opacity-75">
                  Space
                </kbd>
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  {
                    rating: 1 as const,
                    label: "Again",
                    accent:
                      "border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300",
                  },
                  {
                    rating: 2 as const,
                    label: "Hard",
                    accent:
                      "border-amber-500/40 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300",
                  },
                  {
                    rating: 3 as const,
                    label: "Good",
                    accent:
                      "border-emerald-600/40 bg-emerald-600/12 text-emerald-700 hover:bg-emerald-600/20 dark:text-emerald-300",
                  },
                  {
                    rating: 4 as const,
                    label: "Easy",
                    accent:
                      "border-sky-500/40 bg-sky-500/10 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300",
                  },
                ] as const
              ).map((btn) => (
                <button
                  key={btn.rating}
                  type="button"
                  disabled={answering}
                  onClick={() => void handleAnswer(btn.rating)}
                  className={cn(
                    "flex flex-col items-center justify-center rounded-md border px-2 py-1.5 transition-colors disabled:opacity-50",
                    btn.accent,
                  )}
                >
                  <span className="text-[11.5px] font-semibold leading-tight">
                    {btn.label}
                  </span>
                  <span className="mt-0.5 font-mono text-[9.5px] opacity-80">
                    {current.previews[btn.rating]}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
