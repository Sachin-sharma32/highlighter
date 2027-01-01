import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import {
  BookMarked,
  Highlighter,
  Loader2,
  Pause,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useTtsAudio } from "@/contexts/TtsAudioContext";
import { EqualizerBars } from "@/components/NoteDetail/NoteTtsDock";
import { Button } from "@/components/ui/button";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { parseBookFile } from "@/lib/bookParser";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type BookListItem = {
  _id: Id<"books">;
  title: string;
  author?: string;
  format: "epub" | "txt" | "md";
  chapterCount: number;
  currentChapter: number;
  currentScrollPct: number;
  highlightCount: number;
  updatedAt: number;
};

// Muted, editorial hardcover palette harmonizing with Marginalia's warm paper.
const COVER_PALETTE = [
  "bg-[oklch(92%_0.035_40)] border-[oklch(82%_0.04_40)] dark:bg-[oklch(28%_0.04_40)] dark:border-[oklch(36%_0.045_40)]", // terracotta linen
  "bg-[oklch(92%_0.03_145)] border-[oklch(81%_0.035_145)] dark:bg-[oklch(27%_0.035_145)] dark:border-[oklch(35%_0.04_145)]", // sage cloth
  "bg-[oklch(92%_0.025_230)] border-[oklch(81%_0.03_230)] dark:bg-[oklch(27%_0.03_230)] dark:border-[oklch(35%_0.035_230)]", // slate blue
  "bg-[oklch(92%_0.03_85)] border-[oklch(81%_0.035_85)] dark:bg-[oklch(28%_0.035_85)] dark:border-[oklch(36%_0.04_85)]", // warm ochre
  "bg-[oklch(91%_0.025_305)] border-[oklch(80%_0.03_305)] dark:bg-[oklch(27%_0.03_305)] dark:border-[oklch(35%_0.035_305)]", // muted plum
  "bg-[oklch(91%_0.015_60)] border-[oklch(80%_0.02_60)] dark:bg-[oklch(27%_0.015_60)] dark:border-[oklch(35%_0.02_60)]", // stone parchment
] as const;

function coverClassFor(title: string): string {
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) | 0;
  }
  return COVER_PALETTE[Math.abs(hash) % COVER_PALETTE.length]!;
}

export function BooksView() {
  const navigate = useNavigate();
  const tts = useTtsAudio();
  const books = (useQuery(api.books.list) ?? []) as BookListItem[];
  const createBook = useMutation(api.books.createBook);
  const addChapter = useMutation(api.books.addChapter);
  const removeBook = useMutation(api.books.remove);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState<{
    title: string;
    done: number;
    total: number;
  } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<BookListItem | null>(null);

  async function handleFile(file: File) {
    if (uploading) return;
    setUploading({ title: file.name, done: 0, total: 1 });
    try {
      const parsed = await parseBookFile(file);
      setUploading({
        title: parsed.title,
        done: 0,
        total: parsed.chapters.length,
      });

      const bookId = await createBook({
        title: parsed.title,
        author: parsed.author,
        format: parsed.format,
        chapterCount: parsed.chapters.length,
        totalChars: parsed.totalChars,
      });

      for (let i = 0; i < parsed.chapters.length; i++) {
        const ch = parsed.chapters[i]!;
        await addChapter({
          bookId,
          index: ch.index,
          title: ch.title,
          html: ch.html,
          plainText: ch.plainText,
        });
        setUploading({
          title: parsed.title,
          done: i + 1,
          total: parsed.chapters.length,
        });
      }

      toast.success(
        `Added “${parsed.title}” (${parsed.chapters.length} chapters)`,
      );
      navigate(`/books/${encodeURIComponent(bookId)}`);
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "Could not import this book. Try an .epub, .txt, or .md file.",
        ),
      );
    } finally {
      setUploading(null);
    }
  }

  async function handleDelete(book: BookListItem) {
    try {
      await removeBook({ id: book._id });
      tts.stopIfSourceMatches({ kind: "book", ids: [book._id] });
      toast.success(`Moved “${book.title}” to Archive`);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not delete this book."));
    }
  }

  return (
    <div
      data-testid="books-view"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleFile(file);
      }}
      className={cn(
        "relative flex flex-1 flex-col overflow-hidden bg-paper transition-colors",
        dragging && "bg-accent-tint/40",
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".epub,.txt,.md,.markdown"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void handleFile(file);
        }}
      />

      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-rule px-5 py-4 sm:px-8">
        <div className="flex items-baseline gap-2.5">
          <h2 className="m-0 font-display text-[22px] font-medium tracking-tight text-ink">
            Books
          </h2>
          <span className="rounded-full border border-rule bg-paper-2 px-2 py-px font-mono text-[10px] tabular-nums text-ink-4">
            {books.length}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={Boolean(uploading)}
          onClick={() => fileInputRef.current?.click()}
          data-testid="upload-book-button"
          className="h-8 gap-1.5 rounded-lg bg-ink px-3 text-xs font-medium text-paper hover:bg-ink-2"
        >
          {uploading ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Upload size={13} />
          )}
          {uploading ? "Importing…" : "Upload book"}
        </Button>
      </div>

      {/* Upload progress strip */}
      {uploading && (
        <div className="shrink-0 border-b border-rule bg-paper-2 px-5 py-2.5 sm:px-8">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="truncate text-ink-2">
              Importing{" "}
              <strong className="font-medium">{uploading.title}</strong>
            </span>
            <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-3">
              {uploading.done} / {uploading.total} chapters
            </span>
          </div>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-paper-3">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
              style={{
                width: `${Math.max(
                  5,
                  Math.round(
                    (uploading.done / Math.max(1, uploading.total)) * 100,
                  ),
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Bookshelf grid or empty dropzone */}
      <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 sm:py-8">
        {books.length === 0 && !uploading ? (
          <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center gap-5 text-center">
            <div className="flex h-24 w-[72px] flex-col justify-between rounded-r-md rounded-l-sm border border-rule-2 bg-paper-2 p-2.5 shadow-paper-2">
              <div className="h-1.5 w-3/4 rounded-full bg-paper-3" />
              <div className="space-y-1.5">
                <div className="h-1 w-full rounded-full bg-paper-3" />
                <div className="h-1 w-4/5 rounded-full bg-paper-3" />
              </div>
              <div className="h-1 w-1/2 rounded-full bg-hl-amber" />
            </div>
            <div className="space-y-1.5">
              <h3 className="m-0 font-display text-lg font-medium text-ink">
                Your personal bookshelf
              </h3>
              <p className="m-0 text-xs leading-relaxed text-ink-3">
                Upload an <strong>.epub</strong>, <strong>.txt</strong>, or{" "}
                <strong>.md</strong> book from your computer to read in
                Marginalia’s warm paper style, listen with Kokoro, and keep
                highlights saved per book.
              </p>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-dashed border-rule-2 bg-paper-2 px-4 text-xs font-medium text-ink-2 transition-colors hover:border-accent/60 hover:bg-accent-tint/50 hover:text-ink"
            >
              <Upload size={13} />
              Choose or drop an e-book here
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {books.map((book) => {
              const isPlayingBook =
                tts.source?.kind === "book" &&
                tts.source.bookId === book._id &&
                tts.status !== "idle";
              const progressPct =
                book.chapterCount > 0
                  ? Math.min(
                      100,
                      Math.round(
                        ((book.currentChapter + book.currentScrollPct) /
                          book.chapterCount) *
                          100,
                      ),
                    )
                  : 0;
              return (
                <div
                  key={book._id}
                  data-testid="book-card"
                  className="group relative flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() =>
                      navigate(`/books/${encodeURIComponent(book._id)}`)
                    }
                    className={cn(
                      "relative flex aspect-[3/4] w-full flex-col justify-between overflow-hidden rounded-r-xl rounded-l-sm border p-5 text-left shadow-paper-1 transition-all duration-200 ease-out hover:-translate-y-0.5 hover:shadow-paper-2",
                      coverClassFor(book.title),
                    )}
                  >
                    {/* Subtle book spine crease */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-2.5 w-px bg-black/10"
                    />
                    <div className="flex items-center justify-between gap-1.5 pl-2">
                      <span className="font-mono text-[9px] font-medium uppercase tracking-[0.14em] text-ink-3">
                        {book.format}
                      </span>
                      <div className="flex items-center gap-1">
                        {isPlayingBook && (
                          <span
                            data-testid="book-card-audio-badge"
                            className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-paper/90 px-1.5 py-0.5 font-mono text-[9px] font-medium text-ink shadow-sm"
                          >
                            {tts.status === "playing" ? (
                              <EqualizerBars className="h-2.5 text-accent" />
                            ) : (
                              <Pause size={8} className="text-accent" />
                            )}
                            <span>
                              {tts.status === "playing"
                                ? "Listening"
                                : "Paused"}
                            </span>
                          </span>
                        )}
                        {book.highlightCount > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-paper/75 px-1.5 py-0.5 font-mono text-[9.5px] tabular-nums text-ink-2">
                            <Highlighter size={9} className="text-accent-2" />
                            {book.highlightCount}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5 pl-2">
                      <h3 className="m-0 line-clamp-4 font-display text-[19px] font-medium leading-[1.2] tracking-tight text-ink">
                        {book.title}
                      </h3>
                      {book.author && (
                        <p className="m-0 line-clamp-1 text-[12px] text-ink-2">
                          {book.author}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5 pl-2">
                      <div className="flex items-center justify-between font-mono text-[9.5px] tabular-nums text-ink-3">
                        <span>
                          Ch{" "}
                          {Math.min(book.currentChapter + 1, book.chapterCount)}{" "}
                          / {book.chapterCount}
                        </span>
                        <span>{progressPct}%</span>
                      </div>
                      <div className="h-[3px] w-full overflow-hidden rounded-full bg-ink/10">
                        <div
                          className="h-full rounded-full bg-ink/70"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPendingDelete(book)}
                    title="Delete book"
                    aria-label={`Delete ${book.title}`}
                    className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-paper/90 text-ink-4 opacity-100 shadow-sm transition-opacity hover:text-red-500 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Drag overlay */}
      {dragging && (
        <div className="pointer-events-none absolute inset-4 z-30 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-accent bg-paper/85 backdrop-blur-sm">
          <BookMarked size={24} className="text-accent-2" />
          <span className="font-display text-base font-medium text-ink">
            Drop your e-book to add it to your bookshelf
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-4">
            EPUB · TXT · MD
          </span>
        </div>
      )}

      <ConfirmDeleteDialog
        open={Boolean(pendingDelete)}
        title="Move book to Archive?"
        description={
          pendingDelete
            ? `“${pendingDelete.title}” and its saved highlights will move to Archive and can be restored before being automatically deleted.`
            : ""
        }
        confirmLabel="Move to Archive"
        onOpenChange={(open) => !open && setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          await handleDelete(pendingDelete);
          setPendingDelete(null);
        }}
      />
    </div>
  );
}
