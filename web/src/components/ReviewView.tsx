import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowRight,
  ArrowUpRight,
  BookMarked,
  CheckSquare,
  Highlighter,
  Layers,
  NotebookPen,
  PlayCircle,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { lexicalJsonFromMarkdown } from "@/lib/noteContent";
import { notePath } from "@/lib/routes";
import { friendlyErrorMessage } from "@/lib/errors";
import { useAppStore } from "@/store";
import { AnkiReviewWorkspace } from "@/components/Anki/AnkiReviewWorkspace";
import { CardEditorModal } from "@/components/Anki/CardEditorModal";
import { PENDING_APKG_EVENT } from "@/lib/desktopFlashcards";

type ReviewItem =
  | {
      kind: "web" | "youtube";
      id: string;
      text: string;
      title: string;
      note?: string;
      url: string;
      color: string;
      createdAt: number;
    }
  | {
      kind: "book";
      id: string;
      bookId: Id<"books">;
      text: string;
      title: string;
      subtitle: string;
      note?: string;
      color: string;
      createdAt: number;
    };

const BORDER_COLOR: Record<string, string> = {
  amber: "border-l-hl-amber-ink",
  rose: "border-l-hl-rose-ink",
  sage: "border-l-hl-sage-ink",
  sky: "border-l-hl-sky-ink",
  violet: "border-l-hl-violet-ink",
};

function seededOrder(items: ReviewItem[], seed: number): ReviewItem[] {
  const scored = items.map((item) => {
    let h = seed;
    for (let i = 0; i < item.id.length; i++) {
      h = Math.imul(h ^ item.id.charCodeAt(i), 2654435761) >>> 0;
    }
    return { item, score: h };
  });
  scored.sort((a, b) => a.score - b.score);
  return scored.map((s) => s.item);
}

export function ReviewView() {
  const navigate = useNavigate();
  const { setActiveCollection, setSelectedNote } = useAppStore();
  const [tab, setTab] = useState<"anki" | "highlights">(() => {
    try {
      const saved = window.localStorage.getItem("marginalia:review-tab");
      if (saved === "anki" || saved === "highlights") return saved;
    } catch {
      // Ignore storage access errors in private browsing.
    }
    return "anki";
  });
  const [flashcardPrefill, setFlashcardPrefill] = useState<{
    front: string;
    back: string;
    tags: string[];
    sourceHighlightId?: Id<"highlights">;
  } | null>(null);

  const highlights = useQuery(
    api.highlights.list,
    tab === "highlights" ? {} : "skip",
  );
  const bookHighlights = useQuery(
    api.books.listAllHighlights,
    tab === "highlights" ? {} : "skip",
  );
  const tzOffsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);
  // Only load lightweight deck names when creating a flashcard from a highlight;
  // AnkiReviewWorkspace manages its own deck subscriptions.
  const decks = useQuery(
    api.flashcards.listDecks,
    flashcardPrefill ? { tzOffsetMinutes, includeCardCounts: false } : "skip",
  );
  const createTodo = useMutation(api.todos.create);
  const createNote = useMutation(api.notes.create);

  function selectTab(next: "anki" | "highlights") {
    setTab(next);
    try {
      window.localStorage.setItem("marginalia:review-tab", next);
    } catch {
      // Ignore storage access errors.
    }
  }

  // Ensure an Explorer-opened .apkg immediately lands on the Anki tab.
  useEffect(() => {
    const onPendingApkg = () => selectTab("anki");
    window.addEventListener(PENDING_APKG_EVENT, onPendingApkg);
    return () => window.removeEventListener(PENDING_APKG_EVENT, onPendingApkg);
  }, []);

  const [shuffleSeed, setShuffleSeed] = useState(() => {
    const today = new Date();
    return (
      today.getFullYear() * 10000 +
      (today.getMonth() + 1) * 100 +
      today.getDate()
    );
  });
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);

  const isLoading = highlights === undefined || bookHighlights === undefined;

  const deck = useMemo(() => {
    const combined: ReviewItem[] = [];
    for (const h of highlights ?? []) {
      combined.push({
        kind: h.sourceType === "youtube" ? "youtube" : "web",
        id: h._id,
        text: h.text,
        title: h.title,
        note: h.note,
        url: h.url,
        color: h.color,
        createdAt: h.createdAt,
      });
    }
    for (const bh of bookHighlights ?? []) {
      combined.push({
        kind: "book",
        id: bh._id,
        bookId: bh.bookId,
        text: bh.text,
        title: bh.bookTitle,
        subtitle: bh.chapterTitle,
        note: bh.note,
        color: bh.color,
        createdAt: bh.createdAt,
      });
    }
    return seededOrder(combined, shuffleSeed).slice(0, 10);
  }, [bookHighlights, highlights, shuffleSeed]);

  const current = deck[index];

  async function handleCreateTask(item: ReviewItem) {
    if (busy) return;
    setBusy(true);
    try {
      const link =
        item.kind === "book"
          ? `${window.location.origin}/books/${encodeURIComponent(item.bookId)}`
          : item.url;
      await createTodo({
        text: `Follow up: ${item.text.slice(0, 100)}${item.text.length > 100 ? "…" : ""}`,
        link,
        linkTitle: item.title,
      });
      toast.success("Added to Tasks", {
        action: {
          label: "View",
          onClick: () => navigate("/tasks"),
        },
      });
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t create task."));
    } finally {
      setBusy(false);
    }
  }

  async function handleSendToNote(item: ReviewItem) {
    if (busy) return;
    setBusy(true);
    try {
      const sourceLine =
        item.kind === "book"
          ? `— ${item.title} (${item.subtitle})`
          : `— [${item.title}](${item.url})`;
      const md = [
        `> ${item.text.replace(/\n/g, "\n> ")}`,
        "",
        sourceLine,
        ...(item.note?.trim() ? ["", item.note.trim()] : []),
      ].join("\n");
      const id = await createNote({
        title: item.title,
        content: lexicalJsonFromMarkdown(md),
        type: "note",
      });
      setActiveCollection("custom-notes");
      setSelectedNote(id);
      navigate(notePath(id));
      toast.success("Created note from highlight");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t create note."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="flex min-w-0 flex-1 flex-col overflow-hidden bg-paper"
      data-testid="review-view"
    >
      <div className="shrink-0 border-b border-rule px-5 py-4 sm:px-8">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 font-display text-2xl font-medium tracking-tight text-ink">
              <Sparkles size={20} className="text-accent-2" />
              Daily review
            </h1>
            <p className="mt-0.5 text-xs text-ink-4">
              {tab === "anki"
                ? "Native Anki-compatible decks powered by FSRS-6 across all your devices."
                : "Resurface forgotten passages from the web, YouTube, and your books."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-rule bg-paper-2 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => selectTab("anki")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                  tab === "anki"
                    ? "bg-paper text-ink shadow-sm"
                    : "text-ink-3 hover:text-ink"
                }`}
              >
                <Layers size={12} /> Anki Decks
              </button>
              <button
                type="button"
                onClick={() => selectTab("highlights")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                  tab === "highlights"
                    ? "bg-paper text-ink shadow-sm"
                    : "text-ink-3 hover:text-ink"
                }`}
              >
                <Highlighter size={12} /> Highlights
              </button>
            </div>
            {tab === "highlights" && deck.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setShuffleSeed((s) => s + 1);
                  setIndex(0);
                }}
                className="h-8 gap-1.5 text-xs"
              >
                <RefreshCw size={12} /> Shuffle
              </Button>
            )}
          </div>
        </div>
      </div>

      {tab === "anki" ? (
        <AnkiReviewWorkspace />
      ) : (
        <div className="flex flex-1 items-center justify-center overflow-y-auto px-5 py-8 sm:px-8">
          {isLoading ? (
            <div className="h-64 w-full max-w-2xl animate-pulse rounded-2xl border border-rule bg-paper-2" />
          ) : deck.length === 0 ? (
            <div className="max-w-md rounded-2xl border border-dashed border-rule p-10 text-center">
              <Sparkles size={24} className="mx-auto mb-3 text-ink-4" />
              <p className="font-display text-lg text-ink">
                Nothing to review yet
              </p>
              <p className="mt-1 text-xs leading-relaxed text-ink-4">
                Save highlights from articles, YouTube clips, or books —
                Marginalia will resurface up to 10 passages here each day.
              </p>
            </div>
          ) : !current ? (
            <div className="max-w-md rounded-2xl border border-rule bg-paper-2/60 p-10 text-center">
              <p className="font-display text-xl text-ink">Review complete</p>
              <p className="mt-1.5 text-xs text-ink-3">
                You revisited {deck.length} highlight
                {deck.length === 1 ? "" : "s"} today.
              </p>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setShuffleSeed((s) => s + 1);
                  setIndex(0);
                }}
                className="mt-5 bg-ink text-xs text-paper hover:bg-ink-2"
              >
                Review another batch
              </Button>
            </div>
          ) : (
            <div className="w-full max-w-2xl space-y-4">
              <div className="flex items-center justify-between font-mono text-[11px] text-ink-4">
                <span className="inline-flex items-center gap-1.5">
                  {current.kind === "book" ? (
                    <BookMarked size={12} />
                  ) : current.kind === "youtube" ? (
                    <PlayCircle size={12} />
                  ) : (
                    <Highlighter size={12} />
                  )}
                  {current.kind === "book"
                    ? "Book highlight"
                    : current.kind === "youtube"
                      ? "YouTube clip"
                      : "Web highlight"}
                </span>
                <span className="tabular-nums">
                  {index + 1} / {deck.length}
                </span>
              </div>

              <article
                className={`rounded-2xl border border-l-4 border-rule bg-paper-2/50 p-6 shadow-paper-2 sm:p-8 ${BORDER_COLOR[current.color] ?? BORDER_COLOR.amber}`}
              >
                <blockquote className="font-quote text-[20px] leading-[1.55] text-ink sm:text-[22px]">
                  “{current.text}”
                </blockquote>

                {current.note && (
                  <div className="mt-5 rounded-xl border border-rule bg-paper px-4 py-3 text-[13.5px] leading-relaxed text-ink-2">
                    {current.note}
                  </div>
                )}

                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-rule/70 pt-4 text-xs text-ink-3">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink">
                      {current.title}
                    </div>
                    <div className="truncate font-mono text-[10px] text-ink-4">
                      {current.kind === "book"
                        ? current.subtitle
                        : new Date(current.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  {current.kind === "book" ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        navigate(`/books/${encodeURIComponent(current.bookId)}`)
                      }
                      className="h-7 gap-1 text-xs"
                    >
                      Open book <ArrowUpRight size={12} />
                    </Button>
                  ) : (
                    <a
                      href={current.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-accent-2 hover:bg-paper"
                    >
                      Open source <ArrowUpRight size={12} />
                    </a>
                  )}
                </div>
              </article>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleCreateTask(current)}
                    className="h-9 gap-1.5 text-xs"
                  >
                    <CheckSquare size={13} /> Turn into task
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleSendToNote(current)}
                    className="h-9 gap-1.5 text-xs"
                  >
                    <NotebookPen size={13} /> Send to note
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setFlashcardPrefill({
                        front: current.note?.trim()
                          ? `${current.note.trim()}\n\n(From: ${current.title})`
                          : `Recall this passage from "${current.title}":`,
                        back: current.text,
                        tags: ["highlight", current.kind],
                        sourceHighlightId:
                          current.kind === "book"
                            ? undefined
                            : (current.id as Id<"highlights">),
                      })
                    }
                    className="h-9 gap-1.5 text-xs"
                  >
                    <Layers size={13} /> Turn into flashcard
                  </Button>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setIndex((i) => i + 1)}
                  className="h-9 gap-1.5 bg-ink px-4 text-xs text-paper hover:bg-ink-2"
                >
                  {index + 1 === deck.length ? "Finish" : "Next"}
                  <ArrowRight size={13} />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <CardEditorModal
        open={Boolean(flashcardPrefill)}
        onOpenChange={(next) => {
          if (!next) setFlashcardPrefill(null);
        }}
        decks={decks ?? []}
        prefill={flashcardPrefill}
      />
    </div>
  );
}
