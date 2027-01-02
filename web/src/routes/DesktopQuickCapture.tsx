import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  Check,
  CheckSquare,
  Copy,
  FileText,
  Highlighter,
  Layers,
  Loader2,
  ScanText,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  getPendingCapture,
  hideOverlayWindow,
  openMainRoute,
  startScreenSnip,
  subscribeDesktopCapturePayload,
  type DesktopCapturePayload,
} from "@/lib/desktop";
import {
  buildCaptureNoteMarkdown,
  buildDesktopCaptureTags,
  buildDesktopSourceUrl,
} from "@/lib/desktopCapture";
import { lexicalJsonFromMarkdown } from "@/lib/noteContent";
import { friendlyErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type CaptureDestination = "highlight" | "note" | "flashcard" | "task";

const HIGHLIGHT_COLORS = [
  { id: "amber", label: "Amber", swatch: "var(--hl-amber)" },
  { id: "rose", label: "Rose", swatch: "var(--hl-rose)" },
  { id: "sage", label: "Sage", swatch: "var(--hl-sage)" },
  { id: "sky", label: "Sky", swatch: "var(--hl-sky)" },
  { id: "violet", label: "Violet", swatch: "var(--hl-violet)" },
] as const;

export default function DesktopQuickCapture() {
  const [payload, setPayload] = useState<DesktopCapturePayload | null>(null);
  const [destination, setDestination] =
    useState<CaptureDestination>("highlight");
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [annotation, setAnnotation] = useState("");
  const [color, setColor] = useState<string>("amber");
  const [collectionId, setCollectionId] = useState<string>("");
  const [tagsInput, setTagsInput] = useState("");
  const [cardBack, setCardBack] = useState("");
  const [cardKind, setCardKind] = useState<"basic" | "cloze">("basic");
  const [deckId, setDeckId] = useState<string>("");
  const [saving, setSaving] = useState(false);

  const tzOffsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);
  const collections = useQuery(api.collections.list) ?? [];
  const rawDecks = useQuery(api.flashcards.listDecks, {
    tzOffsetMinutes,
    includeCardCounts: false,
  });
  const decks = useMemo(() => rawDecks ?? [], [rawDecks]);

  const createHighlight = useMutation(api.highlights.create);
  const createNote = useMutation(api.notes.create);
  const createTodo = useMutation(api.todos.create);
  const createCard = useMutation(api.flashcards.createCard);
  const createDeck = useMutation(api.flashcards.createDeck);

  const applyPayload = useCallback((next: DesktopCapturePayload) => {
    setPayload(next);
    setText(next.text);
    setTitle(next.source.windowTitle || next.source.appName || "Desktop note");
    setAnnotation("");
    setCardBack("");
    setTagsInput(buildDesktopCaptureTags(next.source, next.mode).join(", "));
  }, []);

  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;

    void getPendingCapture().then((pending) => {
      if (active && pending) applyPayload(pending);
    });

    void subscribeDesktopCapturePayload((incoming) => {
      if (active) applyPayload(incoming);
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, [applyPayload]);

  useEffect(() => {
    if (!deckId && decks.length > 0) {
      setDeckId(decks[0]._id);
    }
  }, [deckId, decks]);

  const handleSave = useCallback(async () => {
    const cleanText = text.trim();
    if (!cleanText || saving) return;
    setSaving(true);
    const source = payload?.source ?? {
      windowTitle: "Desktop Capture",
      processName: "desktop",
      appName: "Desktop",
      executablePath: null,
    };
    const mode = payload?.mode ?? "highlight";

    try {
      if (destination === "highlight") {
        const parsedTags = tagsInput
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
        const tags = buildDesktopCaptureTags(source, mode, parsedTags);
        await createHighlight({
          url: buildDesktopSourceUrl(source.appName),
          title: title.trim() || source.windowTitle || source.appName,
          author: source.appName,
          text: cleanText,
          color,
          note: annotation.trim() || undefined,
          collectionId: collectionId
            ? (collectionId as Id<"collections">)
            : undefined,
          tags,
          sourceType: "web",
        });
        toast.success("Highlight saved");
      } else if (destination === "note") {
        const markdown = buildCaptureNoteMarkdown(
          cleanText,
          source,
          mode,
          annotation,
        );
        await createNote({
          title: title.trim() || source.windowTitle || "Desktop capture",
          content: lexicalJsonFromMarkdown(markdown),
          type: "note",
          collectionId: collectionId
            ? (collectionId as Id<"collections">)
            : undefined,
        });
        toast.success("Note created");
      } else if (destination === "flashcard") {
        let targetDeckId = deckId as Id<"flashcardDecks"> | "";
        if (!targetDeckId) {
          targetDeckId = await createDeck({ name: "Desktop Captures" });
          setDeckId(targetDeckId);
        }
        const parsedTags = tagsInput
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
        await createCard({
          deckId: targetDeckId,
          kind: cardKind,
          front: cleanText,
          back:
            cardKind === "cloze"
              ? cardBack.trim()
              : cardBack.trim() ||
                `${source.appName}${source.windowTitle ? ` — ${source.windowTitle}` : ""}`,
          tags: buildDesktopCaptureTags(source, mode, parsedTags),
        });
        toast.success("Flashcard added");
      } else {
        const firstLine = cleanText.split(/\r?\n/)[0]?.trim() || cleanText;
        await createTodo({
          text: firstLine.slice(0, 300),
        });
        toast.success("Task added");
      }
      await hideOverlayWindow();
    } catch (err) {
      toast.error(
        friendlyErrorMessage(err, "Could not save capture. Please try again."),
      );
    } finally {
      setSaving(false);
    }
  }, [
    annotation,
    cardBack,
    cardKind,
    collectionId,
    color,
    createCard,
    createDeck,
    createHighlight,
    createNote,
    createTodo,
    deckId,
    destination,
    payload,
    saving,
    tagsInput,
    text,
    title,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void hideOverlayWindow();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  const modeLabel = payload?.mode === "ocr" ? "Windows OCR" : "Quick Capture";
  const sourceApp = payload?.source.appName ?? "Desktop";

  return (
    <div
      data-testid="desktop-quick-capture"
      className="flex h-screen w-screen flex-col overflow-hidden border border-rule-2 bg-paper text-ink"
    >
      {/* Draggable header */}
      <div
        data-tauri-drag-region
        className="flex h-10 shrink-0 select-none items-center justify-between gap-2 border-b border-rule bg-paper-2 px-3"
      >
        <div data-tauri-drag-region className="flex min-w-0 items-center gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-ink font-display text-[11px] font-medium text-paper">
            M
          </span>
          <span data-tauri-drag-region className="text-xs font-medium text-ink">
            {modeLabel}
          </span>
          <span className="truncate rounded-md border border-rule bg-paper px-1.5 py-0.5 font-mono text-[10px] text-ink-3">
            {sourceApp}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void startScreenSnip()}
            title="Capture screen region with Windows OCR (Ctrl+Shift+O)"
            className="inline-flex h-6 items-center gap-1 rounded-md border border-rule bg-paper px-2 font-mono text-[10px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
          >
            <ScanText size={11} />
            OCR Snip
          </button>
          <button
            type="button"
            onClick={() => {
              if (!text.trim()) return;
              void navigator.clipboard.writeText(text);
              toast.success("Copied text");
            }}
            title="Copy captured text"
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            <Copy size={12} />
          </button>
          <button
            type="button"
            onClick={() => void hideOverlayWindow()}
            aria-label="Close Quick Capture"
            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Destination tabs */}
      <div className="flex shrink-0 items-center gap-1 border-b border-rule bg-paper px-3 py-2">
        {(
          [
            { id: "highlight", label: "Highlight", icon: Highlighter },
            { id: "note", label: "Note", icon: FileText },
            { id: "flashcard", label: "Flashcard", icon: Layers },
            { id: "task", label: "Task", icon: CheckSquare },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = destination === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setDestination(id)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
                active
                  ? "border-accent/50 bg-accent-tint text-ink"
                  : "border-transparent text-ink-3 hover:bg-paper-2 hover:text-ink",
              )}
            >
              <Icon size={12} className={active ? "text-accent-2" : ""} />
              {label}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5">
        <div className="flex flex-col gap-1">
          <label className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
            {destination === "flashcard"
              ? "Front / Prompt"
              : destination === "task"
                ? "Task"
                : "Captured text"}
          </label>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={destination === "task" ? 3 : 5}
            autoFocus
            placeholder={
              payload?.mode === "ocr"
                ? "No text detected — try snipping a tighter area or type here…"
                : "Selected text from your active app appears here…"
            }
            className="w-full resize-none rounded-md border border-rule bg-paper-2/60 p-2.5 text-[13px] leading-relaxed text-ink outline-none transition-colors focus:border-accent/60 focus:bg-paper"
          />
        </div>

        {(destination === "highlight" || destination === "note") && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                Source / Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Window or document title"
                className="h-8 rounded-md border border-rule bg-paper px-2.5 text-xs text-ink outline-none focus:border-accent/60"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                Collection
              </label>
              <select
                value={collectionId}
                onChange={(e) => setCollectionId(e.target.value)}
                className="h-8 rounded-md border border-rule bg-paper px-2 text-xs text-ink outline-none focus:border-accent/60"
              >
                <option value="">Inbox (no collection)</option>
                {collections.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {destination === "highlight" && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                Color
              </span>
              {HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setColor(c.id)}
                  title={c.label}
                  aria-label={`Highlight color ${c.label}`}
                  className={cn(
                    "h-5 w-5 rounded-full border border-black/15 transition-transform",
                    color === c.id
                      ? "scale-110 ring-2 ring-ink ring-offset-1 ring-offset-paper"
                      : "hover:scale-105",
                  )}
                  style={{ backgroundColor: c.swatch }}
                />
              ))}
            </div>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="Tags (comma-separated)"
              className="h-7 min-w-[180px] flex-1 rounded-md border border-rule bg-paper px-2 font-mono text-[11px] text-ink outline-none focus:border-accent/60"
            />
          </div>
        )}

        {(destination === "highlight" || destination === "note") && (
          <div className="flex flex-col gap-1">
            <label className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              Marginal note (optional)
            </label>
            <input
              type="text"
              value={annotation}
              onChange={(e) => setAnnotation(e.target.value)}
              placeholder="Add your own thought or context…"
              className="h-8 rounded-md border border-rule bg-paper px-2.5 text-xs text-ink outline-none focus:border-accent/60"
            />
          </div>
        )}

        {destination === "flashcard" && (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2">
              <select
                value={deckId}
                onChange={(e) => setDeckId(e.target.value)}
                className="h-8 rounded-md border border-rule bg-paper px-2 text-xs text-ink outline-none focus:border-accent/60"
              >
                {decks.length === 0 ? (
                  <option value="">Desktop Captures (new deck)</option>
                ) : (
                  decks.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.name}
                    </option>
                  ))
                )}
              </select>
              <select
                value={cardKind}
                onChange={(e) =>
                  setCardKind(e.target.value as "basic" | "cloze")
                }
                className="h-8 rounded-md border border-rule bg-paper px-2 text-xs text-ink outline-none focus:border-accent/60"
              >
                <option value="basic">Basic (Front / Back)</option>
                <option value="cloze">Cloze deletion</option>
              </select>
            </div>
            <input
              type="text"
              value={cardBack}
              onChange={(e) => setCardBack(e.target.value)}
              placeholder={
                cardKind === "cloze"
                  ? "Extra note (optional — use {{c1::term}} above)"
                  : "Back / Answer (defaults to source app)"
              }
              className="h-8 rounded-md border border-rule bg-paper px-2.5 text-xs text-ink outline-none focus:border-accent/60"
            />
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-rule bg-paper-2 px-3.5 py-2.5">
        <button
          type="button"
          onClick={() =>
            void openMainRoute(
              destination === "note"
                ? "/notes"
                : destination === "flashcard"
                  ? "/review"
                  : destination === "task"
                    ? "/tasks"
                    : "/inbox",
            )
          }
          className="font-mono text-[10.5px] text-ink-4 transition-colors hover:text-ink"
        >
          Open Marginalia ↗
        </button>

        <div className="flex items-center gap-2">
          <span className="hidden font-mono text-[10px] text-ink-4 sm:inline">
            Ctrl+Enter to save · Esc
          </span>
          <button
            type="button"
            disabled={!text.trim() || saving}
            onClick={() => void handleSave()}
            data-testid="quick-capture-save"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-ink px-3.5 text-xs font-medium text-paper transition-colors hover:bg-ink-2 disabled:opacity-50"
          >
            {saving ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Check size={12} />
            )}
            Save {destination}
          </button>
        </div>
      </div>
    </div>
  );
}
