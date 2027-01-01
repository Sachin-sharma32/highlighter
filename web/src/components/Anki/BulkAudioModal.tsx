import { useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { CheckCircle2, Loader2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { stripHtml } from "@/lib/anki/templateRenderer";
import { loadKokoro, synthesizeChunk } from "@/lib/tts/kokoroClient";
import { friendlyErrorMessage } from "@/lib/errors";

export interface BulkAudioNote {
  noteId: Id<"flashcardNotes">;
  notetypeName: string;
  fieldNames: string[];
  fields: string[];
  tags: string[];
}

interface BulkAudioModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notes: BulkAudioNote[];
}

const TTS_LANGS = [
  { code: "de-DE", label: "German (de-DE)" },
  { code: "en-US", label: "English US (en-US)" },
  { code: "en-GB", label: "English UK (en-GB)" },
  { code: "fr-FR", label: "French (fr-FR)" },
  { code: "es-ES", label: "Spanish (es-ES)" },
  { code: "it-IT", label: "Italian (it-IT)" },
  { code: "pt-BR", label: "Portuguese (pt-BR)" },
  { code: "ja-JP", label: "Japanese (ja-JP)" },
  { code: "hi-IN", label: "Hindi (hi-IN)" },
  { code: "zh-CN", label: "Chinese (zh-CN)" },
] as const;

function guessFieldLang(fieldName: string, sampleText: string): string {
  const n = fieldName.toLowerCase();
  if (/(^|[_ -])(de|ger|german|deutsch)([_ -]|$)/.test(n)) return "de-DE";
  if (/(^|[_ -])(fr|french)([_ -]|$)/.test(n)) return "fr-FR";
  if (/(^|[_ -])(es|spanish)([_ -]|$)/.test(n)) return "es-ES";
  if (/(^|[_ -])(it|italian)([_ -]|$)/.test(n)) return "it-IT";
  if (/(^|[_ -])(ja|jp|japanese)([_ -]|$)/.test(n)) return "ja-JP";
  if (/(^|[_ -])(en|eng|english)([_ -]|$)/.test(n)) return "en-US";
  if (/[äöüßÄÖÜ]/.test(sampleText)) return "de-DE";
  return "de-DE";
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

function makeAudioName(
  prefix: string,
  lang: string,
  text: string,
  ext: string,
): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9äöüß]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 28);
  return `${prefix}-${lang}-${slug || "clip"}-${Date.now()}.${ext}`;
}

export function BulkAudioModal({
  open,
  onOpenChange,
  notes,
}: BulkAudioModalProps) {
  const synthesizeFlashcardAudio = useAction(api.tts.synthesizeFlashcardAudio);
  const generateMediaUploadUrl = useMutation(
    api.flashcards.generateMediaUploadUrl,
  );
  const registerMedia = useMutation(api.flashcards.registerMedia);
  const updateCardNote = useMutation(api.flashcards.updateCardNote);

  // Gather unique field names across the selected notes (preserving first-seen order).
  const fieldOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const n of notes) {
      for (const f of n.fieldNames) {
        if (!seen.has(f)) {
          seen.add(f);
          list.push(f);
        }
      }
    }
    return list;
  }, [notes]);

  const [sourceField, setSourceField] = useState("");
  const [targetField, setTargetField] = useState("__same__");
  const [lang, setLang] = useState("de-DE");
  const [skipExisting, setSkipExisting] = useState(true);

  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [currentLabel, setCurrentLabel] = useState("");
  const [summary, setSummary] = useState<{
    generated: number;
    skipped: number;
    failed: number;
    stoppedReason?: string;
  } | null>(null);
  const cancelRef = useRef(false);

  // Smart defaults when opening for a new selection (e.g. pick `de_word` -> `de_audio`, `de-DE`).
  useEffect(() => {
    if (!open || fieldOptions.length === 0) return;
    const preferredSource =
      fieldOptions.find((f) => /de_?word|german|word|front/i.test(f)) ??
      fieldOptions.find((f) => !/id|audio|sound/i.test(f)) ??
      fieldOptions[0];
    const preferredAudioTarget = fieldOptions.find((f) =>
      /de_?audio|audio|sound/i.test(f),
    );
    setSourceField(preferredSource);
    setTargetField(preferredAudioTarget ?? "__same__");
    const sample =
      notes
        .map((n) => {
          const i = n.fieldNames.indexOf(preferredSource);
          return i >= 0 ? stripHtml(n.fields[i] ?? "") : "";
        })
        .find(Boolean) ?? "";
    setLang(guessFieldLang(preferredSource, sample));
    setSummary(null);
    setDoneCount(0);
    setCurrentLabel("");
    cancelRef.current = false;
  }, [open, fieldOptions, notes]);

  async function storeBlob(
    blob: Blob,
    filename: string,
    mime: string,
  ): Promise<void> {
    const uploadUrl = await generateMediaUploadUrl({});
    const res = await fetch(uploadUrl, {
      method: "POST",
      headers: { "Content-Type": mime },
      body: blob,
    });
    if (!res.ok) throw new Error("Upload failed.");
    const { storageId } = (await res.json()) as {
      storageId: Id<"_storage">;
    };
    await registerMedia({ filename, storageId, contentType: mime });
  }

  async function handleRun() {
    if (!sourceField || notes.length === 0 || running) return;
    cancelRef.current = false;
    setRunning(true);
    setSummary(null);
    setDoneCount(0);

    const effectiveTarget =
      targetField === "__same__" ? sourceField : targetField;
    let generated = 0;
    let skipped = 0;
    let failed = 0;
    let stoppedReason: string | undefined;
    let kokoroReady = false;

    for (let i = 0; i < notes.length; i++) {
      if (cancelRef.current) {
        stoppedReason = "Cancelled by user.";
        break;
      }

      const note = notes[i];
      const srcIdx = note.fieldNames.indexOf(sourceField);
      const dstIdx = note.fieldNames.indexOf(effectiveTarget);
      if (srcIdx < 0 || dstIdx < 0) {
        skipped += 1;
        setDoneCount(i + 1);
        continue;
      }

      const existingTarget = note.fields[dstIdx] ?? "";
      if (skipExisting && /\[sound:[^\]]+\]/i.test(existingTarget)) {
        skipped += 1;
        setDoneCount(i + 1);
        continue;
      }

      const text = stripHtml(note.fields[srcIdx] ?? "").trim();
      if (!text) {
        skipped += 1;
        setDoneCount(i + 1);
        continue;
      }

      setCurrentLabel(text.slice(0, 48));

      try {
        const result = await synthesizeFlashcardAudio({
          text: text.slice(0, 600),
          lang,
        });

        if (result.fallback === "cloud_required") {
          stoppedReason = result.reason;
          toast.error(result.reason, { duration: 7000 });
          break;
        }

        let filename: string;
        if (result.fallback === null) {
          const blob = base64ToBlob(result.audioBase64, result.mimeType);
          filename = makeAudioName("tts", lang, text, "mp3");
          await storeBlob(blob, filename, result.mimeType);
        } else {
          if (!kokoroReady) {
            await loadKokoro();
            kokoroReady = true;
          }
          const blob = await synthesizeChunk(
            text.slice(0, 600),
            result.kokoroVoice,
          );
          filename = makeAudioName("kokoro", lang, text, "wav");
          await storeBlob(blob, filename, blob.type || "audio/wav");
        }

        const nextFields = [...note.fields];
        while (nextFields.length < note.fieldNames.length) nextFields.push("");
        const tag = `[sound:${filename}]`;
        nextFields[dstIdx] = existingTarget.trim()
          ? `${existingTarget.trim()} ${tag}`
          : tag;
        await updateCardNote({
          noteId: note.noteId,
          fields: nextFields,
          tags: note.tags,
        });
        generated += 1;
      } catch (err) {
        failed += 1;
        if (i === 0 && failed === 1) {
          toast.error(
            friendlyErrorMessage(err, "Audio generation failed on first card."),
          );
        }
      } finally {
        setDoneCount(i + 1);
      }
    }

    setSummary({ generated, skipped, failed, stoppedReason });
    setRunning(false);
    setCurrentLabel("");
    if (generated > 0 && !stoppedReason) {
      toast.success(
        `Generated audio for ${generated} note${generated === 1 ? "" : "s"}`,
      );
    }
  }

  const pct =
    notes.length > 0
      ? Math.min(100, Math.round((doneCount / notes.length) * 100))
      : 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (running) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display">
            <Sparkles size={17} className="text-accent-2" />
            Generate audio in bulk
          </DialogTitle>
          <DialogDescription>
            Pick the field to read aloud across{" "}
            <strong>
              {notes.length} unique note{notes.length === 1 ? "" : "s"}
            </strong>{" "}
            (siblings sharing a note are only generated once).
          </DialogDescription>
        </DialogHeader>

        {summary ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 rounded-xl border border-rule bg-paper-2/50 p-4 text-xs text-ink-2">
              <CheckCircle2
                size={18}
                className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
              />
              <div className="space-y-1">
                <p className="font-medium text-ink">
                  {summary.stoppedReason ? "Stopped early" : "Bulk audio done"}
                </p>
                <p>
                  {summary.generated} generated · {summary.skipped} skipped
                  {summary.failed > 0 ? ` · ${summary.failed} failed` : ""}
                </p>
                {summary.stoppedReason && (
                  <p className="text-rose-600 dark:text-rose-400">
                    {summary.stoppedReason}
                  </p>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button
                size="sm"
                onClick={() => onOpenChange(false)}
                className="bg-ink text-paper hover:bg-ink-2"
              >
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="grid gap-1.5">
              <Label>Read text from field</Label>
              <Select
                value={sourceField}
                onValueChange={setSourceField}
                disabled={running}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Choose source field" />
                </SelectTrigger>
                <SelectContent>
                  {fieldOptions.map((f) => (
                    <SelectItem key={f} value={f}>
                      {f}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label>Save [sound:...] into field</Label>
              <Select
                value={targetField}
                onValueChange={setTargetField}
                disabled={running}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__same__">
                    Same field ({sourceField || "source"})
                  </SelectItem>
                  {fieldOptions.map((f) => (
                    <SelectItem key={f} value={f}>
                      {f}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label>Pronunciation language</Label>
              <Select value={lang} onValueChange={setLang} disabled={running}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TTS_LANGS.map((l) => (
                    <SelectItem key={l.code} value={l.code}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-rule bg-paper-2/40 px-3.5 py-2.5">
              <div>
                <p className="text-xs font-medium text-ink">
                  Skip notes with existing audio
                </p>
                <p className="text-[11px] text-ink-4">
                  Prevents duplicating clips or wasting TTS quota.
                </p>
              </div>
              <Switch
                checked={skipExisting}
                onCheckedChange={setSkipExisting}
                disabled={running}
              />
            </div>

            {running && (
              <div className="space-y-1.5 rounded-xl border border-rule bg-paper-2/40 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-ink">
                    <Loader2 size={13} className="shrink-0 animate-spin" />
                    <span className="truncate">
                      {currentLabel || "Generating…"}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-ink-4">
                    {doneCount} / {notes.length}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper-3">
                  <div
                    className="h-full rounded-full bg-accent-2 transition-all duration-200"
                    style={{ width: `${Math.max(4, pct)}%` }}
                  />
                </div>
              </div>
            )}

            <DialogFooter>
              {running ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    cancelRef.current = true;
                  }}
                  className="gap-1.5 border-rose-500/40 text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                >
                  <X size={13} /> Cancel
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenChange(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!sourceField || notes.length === 0}
                    onClick={() => void handleRun()}
                    className="gap-1.5 bg-ink text-paper hover:bg-ink-2"
                  >
                    <Sparkles size={12} /> Generate ({notes.length})
                  </Button>
                </>
              )}
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
