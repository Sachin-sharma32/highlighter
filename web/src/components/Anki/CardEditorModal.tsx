import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { ImagePlus, Loader2, Volume2 } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { extractReferencedMedia } from "@/lib/anki/templateRenderer";
import { friendlyErrorMessage } from "@/lib/errors";

export interface EditableNoteTarget {
  noteId: Id<"flashcardNotes">;
  notetypeName: string;
  fieldNames: string[];
  fields: string[];
  tags: string[];
  isCloze: boolean;
}

interface CardEditorModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  decks: { _id: Id<"flashcardDecks">; name: string }[];
  defaultDeckId?: Id<"flashcardDecks">;
  /** When set, edits an existing note (supports arbitrary imported Anki fields). */
  editingNote?: EditableNoteTarget | null;
  /** Optional pre-fill when creating a card from a Marginalia highlight. */
  prefill?: {
    front?: string;
    back?: string;
    tags?: string[];
    sourceHighlightId?: Id<"highlights">;
  } | null;
}

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const AUDIO_EXT_RE = /\.(mp3|ogg|oga|opus|wav|m4a|mp4|aac|flac|webm|3gp)$/i;

function safeMediaFilename(file: File, kind: "image" | "audio"): string {
  const raw = (file.name || "").trim().normalize("NFC");
  if (raw && raw !== "image.png") {
    return raw.replace(/[[<>\]"]/g, "_");
  }
  const ext =
    file.type.split("/")[1]?.replace("jpeg", "jpg").replace("mpeg", "mp3") ||
    (kind === "image" ? "png" : "mp3");
  return `marginalia-${kind}-${Date.now()}.${ext}`;
}

export function CardEditorModal({
  open,
  onOpenChange,
  decks,
  defaultDeckId,
  editingNote,
  prefill,
}: CardEditorModalProps) {
  const createCard = useMutation(api.flashcards.createCard);
  const updateCardNote = useMutation(api.flashcards.updateCardNote);
  const createDeck = useMutation(api.flashcards.createDeck);
  const generateMediaUploadUrl = useMutation(
    api.flashcards.generateMediaUploadUrl,
  );
  const registerMedia = useMutation(api.flashcards.registerMedia);

  const [deckId, setDeckId] = useState<string>("");
  const [newDeckName, setNewDeckName] = useState("");
  const [kind, setKind] = useState<"basic" | "basic-reversed" | "cloze">(
    "basic",
  );
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [dynamicFields, setDynamicFields] = useState<string[]>([]);
  const [tagsText, setTagsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const pendingUploadRef = useRef<{
    target: number | "front" | "back";
    kind: "image" | "audio";
  } | null>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    if (editingNote) {
      setDynamicFields([...editingNote.fields]);
      setTagsText(editingNote.tags.join(" "));
    } else {
      setDeckId(defaultDeckId ?? decks[0]?._id ?? "__new__");
      setNewDeckName("");
      setKind("basic");
      setFront(prefill?.front ?? "");
      setBack(prefill?.back ?? "");
      setTagsText((prefill?.tags ?? []).join(" "));
    }
  }, [open, editingNote, defaultDeckId, decks, prefill]);

  const referencedMedia = useMemo(() => {
    if (!open) return [];
    const texts = editingNote ? dynamicFields : [front, back];
    return extractReferencedMedia(texts);
  }, [back, dynamicFields, editingNote, front, open]);

  const rawMediaUrls = useQuery(
    api.flashcards.resolveMediaUrls,
    open && referencedMedia.length > 0
      ? { filenames: referencedMedia }
      : "skip",
  );
  const mediaUrls = useMemo(() => rawMediaUrls ?? {}, [rawMediaUrls]);

  function wrapCloze(fieldIdx?: number) {
    if (editingNote && fieldIdx !== undefined) {
      const val = dynamicFields[fieldIdx] ?? "";
      const next = `${val} {{c1::answer}}`.trim();
      setDynamicFields((prev) =>
        prev.map((item, i) => (i === fieldIdx ? next : item)),
      );
      return;
    }
    const existing = Array.from(front.matchAll(/\{\{c(\d+)::/gi)).map((m) =>
      Number(m[1]),
    );
    const nextN = existing.length > 0 ? Math.max(...existing) + 1 : 1;
    setFront((prev) =>
      prev ? `${prev} {{c${nextN}::answer}}` : `{{c${nextN}::answer}}`,
    );
  }

  function appendSnippet(target: number | "front" | "back", snippet: string) {
    if (typeof target === "number") {
      setDynamicFields((prev) =>
        prev.map((v, i) =>
          i === target ? (v ? `${v}\n${snippet}` : snippet) : v,
        ),
      );
    } else if (target === "front") {
      setFront((prev) => (prev ? `${prev}\n${snippet}` : snippet));
    } else {
      setBack((prev) => (prev ? `${prev}\n${snippet}` : snippet));
    }
  }

  async function uploadMediaFile(
    file: File,
    target: number | "front" | "back",
    mediaKind: "image" | "audio",
  ) {
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error("Media file exceeds the 15 MB limit.");
      return;
    }
    const mime =
      file.type || (mediaKind === "image" ? "image/png" : "audio/mpeg");
    if (mediaKind === "image" && !mime.startsWith("image/")) {
      toast.error("Please choose an image file.");
      return;
    }
    if (
      mediaKind === "audio" &&
      !mime.startsWith("audio/") &&
      !AUDIO_EXT_RE.test(file.name)
    ) {
      toast.error("Please choose an audio file (MP3, OGG, Opus, M4A, WAV…).");
      return;
    }

    const fieldKey = String(target);
    setUploadingField(fieldKey);
    try {
      const filename = safeMediaFilename(file, mediaKind);
      const effectiveMime = mime.startsWith("audio/")
        ? mime
        : mediaKind === "audio"
          ? "audio/mpeg"
          : mime;
      const uploadUrl = await generateMediaUploadUrl({});
      const res = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": effectiveMime },
        body: file,
      });
      if (!res.ok) throw new Error("Upload failed.");
      const { storageId } = (await res.json()) as {
        storageId: Id<"_storage">;
      };
      await registerMedia({
        filename,
        storageId,
        contentType: effectiveMime,
      });
      const snippet =
        mediaKind === "image"
          ? `<img src="${filename.replace(/"/g, "&quot;")}">`
          : `[sound:${filename}]`;
      appendSnippet(target, snippet);
      toast.success(
        mediaKind === "image" ? "Image attached" : "Audio clip attached",
      );
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t upload media file."));
    } finally {
      setUploadingField(null);
    }
  }

  function openPicker(
    target: number | "front" | "back",
    mediaKind: "image" | "audio",
  ) {
    pendingUploadRef.current = { target, kind: mediaKind };
    if (mediaKind === "image") imgInputRef.current?.click();
    else audioInputRef.current?.click();
  }

  function handlePasteImage(
    e: React.ClipboardEvent<HTMLTextAreaElement>,
    target: number | "front" | "back",
  ) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void uploadMediaFile(file, target, "image");
          return;
        }
      }
    }
  }

  function renderFieldActions(
    target: number | "front" | "back",
    showCloze?: () => void,
  ) {
    const busy = uploadingField === String(target);
    return (
      <div className="flex items-center gap-1">
        {busy && <Loader2 size={12} className="mr-1 animate-spin text-ink-4" />}
        {showCloze && (
          <button
            type="button"
            onClick={showCloze}
            className="rounded border border-rule px-2 py-0.5 font-mono text-[10px] text-ink-3 hover:bg-paper-2 hover:text-ink"
          >
            + Cloze
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => openPicker(target, "image")}
          title="Attach image (or paste with Ctrl+V)"
          className="inline-flex items-center gap-1 rounded border border-rule px-2 py-0.5 font-mono text-[10px] text-ink-3 hover:bg-paper-2 hover:text-ink disabled:opacity-50"
        >
          <ImagePlus size={11} /> Image
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => openPicker(target, "audio")}
          title="Attach audio clip (MP3, OGG, Opus, M4A, WAV)"
          className="inline-flex items-center gap-1 rounded border border-rule px-2 py-0.5 font-mono text-[10px] text-ink-3 hover:bg-paper-2 hover:text-ink disabled:opacity-50"
        >
          <Volume2 size={11} /> Audio
        </button>
      </div>
    );
  }

  function renderMediaPreview(fieldText: string) {
    const names = extractReferencedMedia([fieldText]);
    if (names.length === 0) return null;
    return (
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {names.map((name) => {
          const url = mediaUrls[name];
          if (!url) return null;
          if (AUDIO_EXT_RE.test(name)) {
            return (
              <div
                key={name}
                className="flex items-center gap-2 rounded-lg border border-rule bg-paper-2/60 px-2.5 py-1.5"
              >
                <audio controls src={url} className="h-7 max-w-[200px]" />
                <span className="max-w-[110px] truncate font-mono text-[10px] text-ink-4">
                  {name}
                </span>
              </div>
            );
          }
          return (
            <img
              key={name}
              src={url}
              alt={name}
              className="h-14 w-auto rounded-md border border-rule object-cover"
            />
          );
        })}
      </div>
    );
  }

  async function handleSave() {
    setSaving(true);
    try {
      const tags = tagsText
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean);

      if (editingNote) {
        await updateCardNote({
          noteId: editingNote.noteId,
          fields: dynamicFields,
          tags,
        });
        toast.success("Card updated");
        onOpenChange(false);
        return;
      }

      let targetDeckId = deckId as Id<"flashcardDecks">;
      if (deckId === "__new__" || !deckId) {
        const cleanName = newDeckName.trim() || "Marginalia Highlights";
        targetDeckId = await createDeck({ name: cleanName });
      }

      await createCard({
        deckId: targetDeckId,
        kind,
        front,
        back,
        tags,
        sourceHighlightId: prefill?.sourceHighlightId,
      });
      toast.success(
        kind === "basic-reversed"
          ? "Created 2 cards (Basic & Reversed)"
          : "Card added",
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t save card."));
    } finally {
      setSaving(false);
    }
  }

  const canSave = editingNote
    ? dynamicFields.some((f) => f.trim().length > 0)
    : front.trim().length > 0 &&
      (deckId !== "__new__" ||
        newDeckName.trim().length > 0 ||
        decks.length === 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display">
            {editingNote ? `Edit ${editingNote.notetypeName}` : "New flashcard"}
          </DialogTitle>
          <DialogDescription>
            {editingNote
              ? "Changes sync across devices immediately without resetting FSRS scheduling. Attach images (or paste with Ctrl+V) and audio clips."
              : "Supports Basic, Basic (and reversed), Cloze ({{c1::answer}}), images, and audio clips."}
          </DialogDescription>
        </DialogHeader>

        {/* Hidden shared file inputs for image & audio attachment */}
        <input
          ref={imgInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            const pending = pendingUploadRef.current;
            if (file && pending) {
              void uploadMediaFile(file, pending.target, "image");
            }
            e.target.value = "";
          }}
        />
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*,.mp3,.ogg,.oga,.opus,.wav,.m4a,.mp4,.aac,.flac,.webm"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            const pending = pendingUploadRef.current;
            if (file && pending) {
              void uploadMediaFile(file, pending.target, "audio");
            }
            e.target.value = "";
          }}
        />

        <div className="grid gap-4 py-2">
          {editingNote ? (
            editingNote.fieldNames.map((fieldName, idx) => (
              <div key={fieldName + idx} className="grid gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor={`card-field-${idx}`}>{fieldName}</Label>
                  {renderFieldActions(
                    idx,
                    editingNote.isCloze && idx === 0
                      ? () => wrapCloze(idx)
                      : undefined,
                  )}
                </div>
                <Textarea
                  id={`card-field-${idx}`}
                  rows={idx === 0 ? 4 : 3}
                  value={dynamicFields[idx] ?? ""}
                  onPaste={(e) => handlePasteImage(e, idx)}
                  onChange={(e) =>
                    setDynamicFields((prev) =>
                      prev.map((v, i) => (i === idx ? e.target.value : v)),
                    )
                  }
                  className="font-sans text-sm"
                />
                {renderMediaPreview(dynamicFields[idx] ?? "")}
              </div>
            ))
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <Label>Deck</Label>
                  <Select value={deckId} onValueChange={setDeckId}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Choose deck" />
                    </SelectTrigger>
                    <SelectContent>
                      {decks.map((d) => (
                        <SelectItem key={d._id} value={d._id}>
                          {d.name}
                        </SelectItem>
                      ))}
                      <SelectItem value="__new__">
                        + Create new deck…
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label>Note type</Label>
                  <Select
                    value={kind}
                    onValueChange={(v) =>
                      setKind(v as "basic" | "basic-reversed" | "cloze")
                    }
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="basic">Basic</SelectItem>
                      <SelectItem value="basic-reversed">
                        Basic (and reversed)
                      </SelectItem>
                      <SelectItem value="cloze">Cloze deletion</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {deckId === "__new__" && (
                <div className="grid gap-1.5">
                  <Label htmlFor="new-deck-inline">New deck name</Label>
                  <Input
                    id="new-deck-inline"
                    value={newDeckName}
                    onChange={(e) => setNewDeckName(e.target.value)}
                    placeholder="German::Vocabulary"
                  />
                </div>
              )}

              <div className="grid gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="card-front">
                    {kind === "cloze" ? "Text (use {{c1::...}})" : "Front"}
                  </Label>
                  {renderFieldActions(
                    "front",
                    kind === "cloze" ? () => wrapCloze() : undefined,
                  )}
                </div>
                <Textarea
                  id="card-front"
                  rows={4}
                  value={front}
                  onPaste={(e) => handlePasteImage(e, "front")}
                  onChange={(e) => setFront(e.target.value)}
                  placeholder={
                    kind === "cloze"
                      ? "Ich gehe {{c1::nach Hause}}."
                      : "der Hund — paste an image or attach audio…"
                  }
                />
                {renderMediaPreview(front)}
              </div>

              <div className="grid gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="card-back">
                    {kind === "cloze" ? "Back Extra (optional)" : "Back"}
                  </Label>
                  {renderFieldActions("back")}
                </div>
                <Textarea
                  id="card-back"
                  rows={3}
                  value={back}
                  onPaste={(e) => handlePasteImage(e, "back")}
                  onChange={(e) => setBack(e.target.value)}
                  placeholder={
                    kind === "cloze"
                      ? "Context, translation, or audio…"
                      : "the dog"
                  }
                />
                {renderMediaPreview(back)}
              </div>
            </>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="card-tags">Tags (space separated)</Label>
            <Input
              id="card-tags"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="german a1 audio"
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={saving || uploadingField !== null || !canSave}
            onClick={() => void handleSave()}
            className="bg-ink text-paper hover:bg-ink-2"
          >
            {saving ? "Saving…" : editingNote ? "Save changes" : "Add card"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
