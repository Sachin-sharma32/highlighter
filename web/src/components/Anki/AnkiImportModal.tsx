import { useCallback, useEffect, useRef, useState } from "react";
import { useConvex, useMutation } from "convex/react";
import { CheckCircle2, FileArchive, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  importApkgFile,
  type ImportProgress,
  type ImportSummary,
} from "@/lib/anki/apkgImporter";
import { friendlyErrorMessage } from "@/lib/errors";

interface AnkiImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Optional `.apkg`/`.colpkg` File supplied externally (e.g. Windows Explorer double-click). */
  initialFile?: File | null;
  onInitialFileConsumed?: () => void;
}

export function AnkiImportModal({
  open,
  onOpenChange,
  initialFile,
  onInitialFileConsumed,
}: AnkiImportModalProps) {
  const convex = useConvex();
  const importDecks = useMutation(api.flashcards.importDecks);
  const importNotetypes = useMutation(api.flashcards.importNotetypes);
  const importNoteCardsBatch = useMutation(api.flashcards.importNoteCardsBatch);
  const generateMediaUploadUrlsBatch = useMutation(
    api.flashcards.generateMediaUploadUrlsBatch,
  );
  const registerMediaBatch = useMutation(api.flashcards.registerMediaBatch);

  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  function resetState() {
    setProgress(null);
    setSummary(null);
    setError(null);
  }

  const handleFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (!/\.(apkg|colpkg)$/i.test(file.name)) {
        setError("Please select an Anki .apkg or .colpkg file.");
        return;
      }
      setRunning(true);
      setError(null);
      setSummary(null);
      try {
        const result = await importApkgFile(
          file,
          {
            importDecks: (args) => importDecks(args),
            importNotetypes: (args) => importNotetypes(args),
            importNoteCardsBatch: (args) => importNoteCardsBatch(args),
            getExistingMediaNames: (filenames) =>
              convex.query(api.flashcards.getExistingMediaNames, { filenames }),
            generateMediaUploadUrlsBatch: (count) =>
              generateMediaUploadUrlsBatch({ count }),
            registerMediaBatch: (items) => registerMediaBatch({ items }),
          },
          (p) => setProgress(p),
        );
        setSummary(result);
        toast.success(
          `Imported ${result.cardsImported} card${result.cardsImported === 1 ? "" : "s"} from ${file.name}`,
        );
      } catch (err) {
        const msg = friendlyErrorMessage(
          err,
          "Couldn’t import that .apkg package. Make sure it is a valid Anki export.",
        );
        setError(msg);
        toast.error(msg);
      } finally {
        setRunning(false);
      }
    },
    [
      convex,
      generateMediaUploadUrlsBatch,
      importDecks,
      importNoteCardsBatch,
      importNotetypes,
      registerMediaBatch,
    ],
  );

  // Auto-start import when an external .apkg file is passed in (e.g. Explorer double-click).
  const consumedFileRef = useRef<File | null>(null);
  useEffect(() => {
    if (!open || !initialFile || running) return;
    if (consumedFileRef.current === initialFile) return;
    consumedFileRef.current = initialFile;
    onInitialFileConsumed?.();
    void handleFile(initialFile);
  }, [handleFile, initialFile, onInitialFileConsumed, open, running]);

  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (running) return;
        if (!next) resetState();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display">
            <FileArchive size={18} className="text-accent-2" />
            Import Anki deck (.apkg)
          </DialogTitle>
          <DialogDescription>
            Supports legacy (Schema 11) and modern Anki 23.10+ Zstd/Protobuf
            packages (Schema 18), preserving scheduling, FSRS memory state,
            cloze deletions, templates, CSS, images, and audio.
          </DialogDescription>
        </DialogHeader>

        {summary ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
              <CheckCircle2
                size={18}
                className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
              />
              <div className="space-y-1 text-xs text-ink-2">
                <p className="font-medium text-ink">
                  Import complete ({summary.format})
                </p>
                <p>
                  {summary.decksImported} deck
                  {summary.decksImported === 1 ? "" : "s"} ·{" "}
                  {summary.notesImported} new note
                  {summary.notesImported === 1 ? "" : "s"} ·{" "}
                  {summary.cardsImported} card
                  {summary.cardsImported === 1 ? "" : "s"}
                </p>
                {summary.notesSkipped > 0 && (
                  <p className="text-ink-4">
                    Skipped {summary.notesSkipped} duplicate note
                    {summary.notesSkipped === 1 ? "" : "s"} already in your
                    collection.
                  </p>
                )}
                {(summary.mediaUploaded > 0 ||
                  summary.mediaSkipped > 0 ||
                  summary.mediaUnsupported > 0 ||
                  summary.mediaFailed > 0) && (
                  <p className="text-ink-4">
                    Media: {summary.mediaUploaded} uploaded
                    {summary.mediaSkipped > 0
                      ? `, ${summary.mediaSkipped} reused`
                      : ""}
                    {summary.mediaUnsupported > 0
                      ? `, ${summary.mediaUnsupported} skipped (unsupported or >15 MB)`
                      : ""}
                    {summary.mediaFailed > 0
                      ? `, ${summary.mediaFailed} failed`
                      : ""}
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => resetState()}>
                Import another
              </Button>
              <Button
                size="sm"
                className="bg-ink text-paper hover:bg-ink-2"
                onClick={() => {
                  resetState();
                  onOpenChange(false);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!running) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (!running) void handleFile(e.dataTransfer.files[0]);
              }}
              onClick={() => !running && inputRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
                dragging
                  ? "border-accent-2 bg-accent-2/5"
                  : "border-rule bg-paper-2/40 hover:border-rule-2 hover:bg-paper-2/70"
              } ${running ? "pointer-events-none opacity-75" : ""}`}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".apkg,.colpkg"
                className="hidden"
                onChange={(e) => {
                  void handleFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {running ? (
                <Loader2
                  size={24}
                  className="mb-3 animate-spin text-accent-2"
                />
              ) : (
                <Upload size={24} className="mb-3 text-ink-3" />
              )}
              <p className="text-sm font-medium text-ink">
                {running
                  ? progress?.message || "Importing…"
                  : "Drop an .apkg or .colpkg file here"}
              </p>
              <p className="mt-1 text-xs text-ink-4">
                {running
                  ? "Keep this tab open until finished"
                  : "Parsed locally in your browser and synced across devices"}
              </p>
              {running && progress && (
                <div className="mt-4 h-1.5 w-full max-w-[260px] overflow-hidden rounded-full bg-paper-3">
                  <div
                    className="h-full rounded-full bg-accent-2 transition-all duration-200"
                    style={{ width: `${Math.max(6, pct)}%` }}
                  />
                </div>
              )}
            </div>

            {error && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
