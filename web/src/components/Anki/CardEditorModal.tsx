import { useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { ImagePlus, Loader2, Settings2, Sparkles, Volume2 } from "lucide-react";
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
import { extractReferencedMedia, stripHtml } from "@/lib/anki/templateRenderer";
import { loadKokoro, synthesizeChunk } from "@/lib/tts/kokoroClient";
import { friendlyErrorMessage } from "@/lib/errors";
import { NotetypeManagerModal } from "./NotetypeManagerModal";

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

const TTS_LANGS = [
  { code: "de-DE", label: "DE" },
  { code: "en-US", label: "EN-US" },
  { code: "en-GB", label: "EN-GB" },
  { code: "fr-FR", label: "FR" },
  { code: "es-ES", label: "ES" },
  { code: "it-IT", label: "IT" },
  { code: "pt-BR", label: "PT" },
  { code: "ja-JP", label: "JA" },
  { code: "hi-IN", label: "HI" },
  { code: "zh-CN", label: "ZH" },
] as const;

function guessFieldLang(fieldName: string, text: string): string {
  const n = fieldName.toLowerCase();
  if (/(^|[_ -])(de|ger|german|deutsch)([_ -]|$)/.test(n)) return "de-DE";
  if (/(^|[_ -])(fr|french)([_ -]|$)/.test(n)) return "fr-FR";
  if (/(^|[_ -])(es|spanish)([_ -]|$)/.test(n)) return "es-ES";
  if (/(^|[_ -])(it|italian)([_ -]|$)/.test(n)) return "it-IT";
  if (/(^|[_ -])(ja|jp|japanese)([_ -]|$)/.test(n)) return "ja-JP";
  if (/(^|[_ -])(en|eng|english)([_ -]|$)/.test(n)) return "en-US";
  if (/[äöüßÄÖÜ]/.test(text)) return "de-DE";
  return "de-DE";
}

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

function base64ToBlob(base64: string, mimeType: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

function makeGeneratedAudioName(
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
  const synthesizeFlashcardAudio = useAction(api.tts.synthesizeFlashcardAudio);
  const notetypes = useQuery(
    api.flashcards.listNotetypes,
    open && !editingNote ? {} : "skip",
  );

  const [deckId, setDeckId] = useState<string>("");
  const [newDeckName, setNewDeckName] = useState("");
  const [notetypeChoice, setNotetypeChoice] = useState<string>("basic");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [dynamicFields, setDynamicFields] = useState<string[]>([]);
  const [tagsText, setTagsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [generatingField, setGeneratingField] = useState<string | null>(null);
  const [fieldLangs, setFieldLangs] = useState<Record<string, string>>({});
  const [ntManagerOpen, setNtManagerOpen] = useState(false);

  const pendingUploadRef = useRef<{
    target: number | "front" | "back";
    kind: "image" | "audio";
  } | null>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const selectedCustomNotetype = useMemo(() => {
    if (
      editingNote ||
      ["basic", "basic-reversed", "cloze"].includes(notetypeChoice)
    ) {
      return null;
    }
    return notetypes?.find((nt) => nt._id === notetypeChoice) ?? null;
  }, [editingNote, notetypeChoice, notetypes]);

  const kind: "basic" | "basic-reversed" | "cloze" =
    notetypeChoice === "cloze"
      ? "cloze"
      : notetypeChoice === "basic-reversed"
        ? "basic-reversed"
        : "basic";

  useEffect(() => {
    if (!open) return;
    if (editingNote) {
      setDynamicFields([...editingNote.fields]);
      setTagsText(editingNote.tags.join(" "));
    } else {
      setDeckId(defaultDeckId ?? decks[0]?._id ?? "__new__");
      setNewDeckName("");
      setNotetypeChoice("basic");
      setFront(prefill?.front ?? "");
      setBack(prefill?.back ?? "");
      setDynamicFields([]);
      setTagsText((prefill?.tags ?? []).join(" "));
    }
    setFieldLangs({});
  }, [open, editingNote, defaultDeckId, decks, prefill]);

  // Resize dynamicFields when switching to a custom note type.
  useEffect(() => {
    if (!selectedCustomNotetype || editingNote) return;
    setDynamicFields((prev) =>
      selectedCustomNotetype.fields.map((_f, idx) => prev[idx] ?? ""),
    );
  }, [editingNote, selectedCustomNotetype]);

  const referencedMedia = useMemo(() => {
    if (!open) return [];
    const texts =
      editingNote || selectedCustomNotetype ? dynamicFields : [front, back];
    return extractReferencedMedia(texts);
  }, [back, dynamicFields, editingNote, front, open, selectedCustomNotetype]);

  const rawMediaUrls = useQuery(
    api.flashcards.resolveMediaUrls,
    open && referencedMedia.length > 0
      ? { filenames: referencedMedia }
      : "skip",
  );
  const mediaUrls = useMemo(() => rawMediaUrls ?? {}, [rawMediaUrls]);

  function getFieldText(target: number | "front" | "back"): string {
    if (typeof target === "number") return dynamicFields[target] ?? "";
    return target === "front" ? front : back;
  }

  function getFieldLang(
    target: number | "front" | "back",
    fieldName: string,
  ): string {
    const key = String(target);
    return fieldLangs[key] ?? guessFieldLang(fieldName, getFieldText(target));
  }

  function wrapCloze(fieldIdx?: number) {
    if ((editingNote || selectedCustomNotetype) && fieldIdx !== undefined) {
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

  async function storeAudioBlob(
    blob: Blob,
    filename: string,
    mime: string,
    target: number | "front" | "back",
  ) {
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
    await registerMedia({
      filename,
      storageId,
      contentType: mime,
    });
    appendSnippet(target, `[sound:${filename}]`);
  }

  async function handleGenerateAudio(
    target: number | "front" | "back",
    fieldName: string,
  ) {
    const text = stripHtml(getFieldText(target)).trim();
    if (!text) {
      toast.error("Type some text in this field first.");
      return;
    }
    const lang = getFieldLang(target, fieldName);
    const fieldKey = String(target);
    setGeneratingField(fieldKey);
    try {
      const result = await synthesizeFlashcardAudio({ text, lang });
      if (result.fallback === null) {
        const blob = base64ToBlob(result.audioBase64, result.mimeType);
        const filename = makeGeneratedAudioName("tts", lang, text, "mp3");
        await storeAudioBlob(blob, filename, result.mimeType, target);
        toast.success(`Generated ${lang} audio (${result.provider})`);
        return;
      }
      if (result.fallback === "kokoro") {
        toast.info(`Generating ${lang} audio locally with Kokoro…`);
        await loadKokoro();
        const blob = await synthesizeChunk(text, result.kokoroVoice);
        const filename = makeGeneratedAudioName("kokoro", lang, text, "wav");
        await storeAudioBlob(blob, filename, blob.type || "audio/wav", target);
        toast.success(`Generated ${lang} audio with Kokoro`);
        return;
      }
      toast.error(result.reason, { duration: 7000 });
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Couldn’t generate pronunciation audio."),
      );
    } finally {
      setGeneratingField(null);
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
    fieldName: string,
    showCloze?: () => void,
  ) {
    const key = String(target);
    const busy = uploadingField === key || generatingField === key;
    const lang = getFieldLang(target, fieldName);
    return (
      <div className="flex flex-wrap items-center gap-1">
        {busy && (
          <Loader2 size={12} className="mr-0.5 animate-spin text-ink-4" />
        )}
        {showCloze && (
          <button
            type="button"
            onClick={showCloze}
            className="rounded border border-rule px-2 py-0.5 font-mono text-[10px] text-ink-3 hover:bg-paper-2 hover:text-ink"
          >
            + Cloze
          </button>
        )}
        <select
          value={lang}
          onChange={(e) =>
            setFieldLangs((prev) => ({ ...prev, [key]: e.target.value }))
          }
          title="Pronunciation language for Generate Audio"
          className="h-[22px] rounded border border-rule bg-paper px-1 font-mono text-[9.5px] text-ink-3 focus:outline-none"
        >
          {TTS_LANGS.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleGenerateAudio(target, fieldName)}
          title="Generate pronunciation audio for this field"
          className="inline-flex items-center gap-1 rounded border border-accent-2/40 bg-accent-2/10 px-2 py-0.5 font-mono text-[10px] text-accent-2 hover:bg-accent-2/20 disabled:opacity-50"
        >
          <Sparkles size={10} /> Audio
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => openPicker(target, "image")}
          title="Attach image (or paste with Ctrl+V)"
          className="inline-flex items-center gap-1 rounded border border-rule px-1.5 py-0.5 font-mono text-[10px] text-ink-3 hover:bg-paper-2 hover:text-ink disabled:opacity-50"
        >
          <ImagePlus size={11} />
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => openPicker(target, "audio")}
          title="Upload existing audio file (MP3, OGG, Opus, M4A, WAV)"
          className="inline-flex items-center gap-1 rounded border border-rule px-1.5 py-0.5 font-mono text-[10px] text-ink-3 hover:bg-paper-2 hover:text-ink disabled:opacity-50"
        >
          <Volume2 size={11} />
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

      if (selectedCustomNotetype) {
        await createCard({
          deckId: targetDeckId,
          kind: "basic",
          front: dynamicFields[0] ?? "",
          back: dynamicFields[1] ?? "",
          notetypeId: selectedCustomNotetype._id,
          fields: dynamicFields,
          tags,
          sourceHighlightId: prefill?.sourceHighlightId,
        });
        toast.success(`Created card using "${selectedCustomNotetype.name}"`);
      } else {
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
      }
      onOpenChange(false);
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t save card."));
    } finally {
      setSaving(false);
    }
  }

  const canSave = editingNote
    ? dynamicFields.some((f) => f.trim().length > 0)
    : selectedCustomNotetype
      ? dynamicFields.some((f) => f.trim().length > 0) &&
        (deckId !== "__new__" ||
          newDeckName.trim().length > 0 ||
          decks.length === 0)
      : front.trim().length > 0 &&
        (deckId !== "__new__" ||
          newDeckName.trim().length > 0 ||
          decks.length === 0);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="font-display">
              {editingNote
                ? `Edit ${editingNote.notetypeName}`
                : "New flashcard"}
            </DialogTitle>
            <DialogDescription>
              Use custom Anki note types (e.g.{" "}
              <span className="font-mono text-[11px]">de_word</span>,{" "}
              <span className="font-mono text-[11px]">de_sentence</span>),
              paste/upload images, or generate pronunciation audio per field.
            </DialogDescription>
          </DialogHeader>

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
            {!editingNote && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                    <div className="flex items-center justify-between">
                      <Label>Note type</Label>
                      <button
                        type="button"
                        onClick={() => setNtManagerOpen(true)}
                        className="inline-flex items-center gap-1 font-mono text-[10px] text-accent-2 hover:underline"
                      >
                        <Settings2 size={10} /> Manage fields
                      </button>
                    </div>
                    <Select
                      value={notetypeChoice}
                      onValueChange={setNotetypeChoice}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="basic">
                          Basic (Front / Back)
                        </SelectItem>
                        <SelectItem value="basic-reversed">
                          Basic (and reversed)
                        </SelectItem>
                        <SelectItem value="cloze">Cloze deletion</SelectItem>
                        {(notetypes ?? []).map((nt) => (
                          <SelectItem key={nt._id} value={nt._id}>
                            {nt.name} ({nt.fields.length} fields)
                          </SelectItem>
                        ))}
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
              </>
            )}

            {editingNote || selectedCustomNotetype ? (
              (editingNote?.fieldNames ?? selectedCustomNotetype!.fields).map(
                (fieldName, idx) => (
                  <div key={fieldName + idx} className="grid gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor={`card-field-${idx}`}>{fieldName}</Label>
                      {renderFieldActions(
                        idx,
                        fieldName,
                        (editingNote?.isCloze ??
                          selectedCustomNotetype?.isCloze) &&
                          idx === 0
                          ? () => wrapCloze(idx)
                          : undefined,
                      )}
                    </div>
                    <Textarea
                      id={`card-field-${idx}`}
                      rows={idx === 0 ? 3 : 2}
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
                ),
              )
            ) : (
              <>
                <div className="grid gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="card-front">
                      {kind === "cloze" ? "Text (use {{c1::...}})" : "Front"}
                    </Label>
                    {renderFieldActions(
                      "front",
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
                        : "der Hund — paste an image or generate audio…"
                    }
                  />
                  {renderMediaPreview(front)}
                </div>

                <div className="grid gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="card-back">
                      {kind === "cloze" ? "Back Extra (optional)" : "Back"}
                    </Label>
                    {renderFieldActions("back", "back")}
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
              disabled={
                saving ||
                uploadingField !== null ||
                generatingField !== null ||
                !canSave
              }
              onClick={() => void handleSave()}
              className="bg-ink text-paper hover:bg-ink-2"
            >
              {saving ? "Saving…" : editingNote ? "Save changes" : "Add card"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <NotetypeManagerModal
        open={ntManagerOpen}
        onOpenChange={setNtManagerOpen}
        onCreated={(id) => setNotetypeChoice(id)}
      />
    </>
  );
}
