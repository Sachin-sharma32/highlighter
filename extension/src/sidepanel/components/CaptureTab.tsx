import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Folder,
  Layers,
  Loader2,
  NotebookPen,
  Plus,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { extractClozeTemplate } from "@/lib/companionContent";
import { friendlyErrorMessage } from "@/lib/errors";
import {
  copyHighlightText,
  highlightDisplayText,
  hostnameOf,
  timeAgo,
} from "../helpers";
import {
  HL_BG_CLASS,
  type CaptureScope,
  type Collection,
  type FlashcardDeck,
  type Highlight,
} from "../types";
import { EmptyState } from "./EmptyState";

interface CaptureTabProps {
  scope: CaptureScope;
  onScopeChange: (scope: CaptureScope) => void;
  pageHighlights: Highlight[];
  allHighlights: Highlight[];
  collections: Collection[];
  decks: FlashcardDeck[];
  onRefreshDecks: () => Promise<FlashcardDeck[]>;
  onJumpToHighlight: (h: Highlight) => void;
  onDeleteHighlight: (h: Highlight) => Promise<void>;
  onUpdateHighlight: (
    id: string,
    patch: { note?: string; collectionIds?: string[] },
  ) => Promise<void>;
  onSendToPinnedNote: (h: Highlight) => Promise<void>;
}

function primaryCollectionId(h: Highlight): string {
  if (h.collectionIds && h.collectionIds.length > 0) return h.collectionIds[0];
  return h.collectionId ?? "";
}

export function CaptureTab({
  scope,
  onScopeChange,
  pageHighlights,
  allHighlights,
  collections,
  decks,
  onRefreshDecks,
  onJumpToHighlight,
  onDeleteHighlight,
  onUpdateHighlight,
  onSendToPinnedNote,
}: CaptureTabProps) {
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);

  const [cardTargetId, setCardTargetId] = useState<string | null>(null);
  const [cardKind, setCardKind] = useState<"basic" | "cloze">("basic");
  const [cardFront, setCardFront] = useState("");
  const [cardBack, setCardBack] = useState("");
  const [selectedDeckId, setSelectedDeckId] = useState<string>("");
  const [newDeckName, setNewDeckName] = useState("");
  const [creatingDeck, setCreatingDeck] = useState(false);
  const [savingCard, setSavingCard] = useState(false);
  const [cardError, setCardError] = useState("");
  const [cardSavedId, setCardSavedId] = useState<string | null>(null);

  const [sentNoteId, setSentNoteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedDeckId && decks.length > 0) {
      setSelectedDeckId(decks[0]._id);
    }
  }, [decks, selectedDeckId]);

  const items = scope === "page" ? pageHighlights : allHighlights;

  function openNoteEditor(h: Highlight) {
    setCardTargetId(null);
    if (editingNoteId === h._id) {
      setEditingNoteId(null);
      return;
    }
    setEditingNoteId(h._id);
    setNoteDraft(h.note ?? "");
  }

  async function saveNoteAnnotation(h: Highlight) {
    setSavingNoteId(h._id);
    try {
      await onUpdateHighlight(h._id, { note: noteDraft.trim() });
      setEditingNoteId(null);
    } finally {
      setSavingNoteId(null);
    }
  }

  function openCardBuilder(h: Highlight) {
    setEditingNoteId(null);
    setCardError("");
    if (cardTargetId === h._id) {
      setCardTargetId(null);
      return;
    }
    const quote = highlightDisplayText(h);
    setCardTargetId(h._id);
    setCardKind("basic");
    setCardFront(
      h.note?.trim()
        ? h.note.trim()
        : `Key idea from: ${h.title || hostnameOf(h.url)}`,
    );
    setCardBack(quote);
    if (!selectedDeckId && decks.length > 0) {
      setSelectedDeckId(decks[0]._id);
    }
  }

  function switchCardKind(kind: "basic" | "cloze", h: Highlight) {
    setCardKind(kind);
    setCardError("");
    const quote = highlightDisplayText(h);
    if (kind === "cloze") {
      setCardFront(extractClozeTemplate(quote));
      setCardBack(h.title || hostnameOf(h.url));
    } else {
      setCardFront(
        h.note?.trim()
          ? h.note.trim()
          : `Key idea from: ${h.title || hostnameOf(h.url)}`,
      );
      setCardBack(quote);
    }
  }

  async function handleCreateDeck() {
    const name = newDeckName.trim();
    if (!name || creatingDeck) return;
    setCreatingDeck(true);
    setCardError("");
    try {
      const res = await chrome.runtime.sendMessage({
        type: "CREATE_FLASHCARD_DECK",
        payload: { name },
      });
      if (!res?.ok) throw new Error(res?.error ?? "Could not create deck.");
      const createdId = (res.data as { _id: string })._id;
      await onRefreshDecks();
      setSelectedDeckId(createdId);
      setNewDeckName("");
    } catch (err) {
      setCardError(friendlyErrorMessage(err, "Could not create deck."));
    } finally {
      setCreatingDeck(false);
    }
  }

  async function handleSaveCard(h: Highlight) {
    if (!selectedDeckId) {
      setCardError("Choose or create a deck first.");
      return;
    }
    setSavingCard(true);
    setCardError("");
    try {
      const res = await chrome.runtime.sendMessage({
        type: "CREATE_FLASHCARD",
        payload: {
          deckId: selectedDeckId,
          kind: cardKind,
          front: cardFront.trim(),
          back: cardBack.trim(),
          sourceHighlightId: h._id,
          tags: h.tags ?? [],
        },
      });
      if (!res?.ok) throw new Error(res?.error ?? "Could not save flashcard.");
      setCardTargetId(null);
      setCardSavedId(h._id);
      window.setTimeout(() => {
        setCardSavedId((cur) => (cur === h._id ? null : cur));
      }, 1800);
    } catch (err) {
      setCardError(friendlyErrorMessage(err, "Could not create card."));
    } finally {
      setSavingCard(false);
    }
  }

  async function handleSendNote(h: Highlight) {
    await onSendToPinnedNote(h);
    setSentNoteId(h._id);
    window.setTimeout(() => {
      setSentNoteId((cur) => (cur === h._id ? null : cur));
    }, 1800);
  }

  async function handleCopy(h: Highlight) {
    await copyHighlightText(highlightDisplayText(h));
    setCopiedId(h._id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === h._id ? null : cur));
    }, 1200);
  }

  return (
    <div className="flex min-h-full w-full flex-col">
      {/* Scope switch + live status */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule bg-paper-2/70 px-3 py-2">
        <div className="inline-flex rounded-lg border border-rule bg-paper p-0.5">
          <button
            type="button"
            data-testid="companion-scope-page"
            onClick={() => onScopeChange("page")}
            className={`rounded-md px-2.5 py-1 font-mono text-[10px] font-medium transition-colors ${
              scope === "page"
                ? "bg-paper-2 text-ink shadow-paper-1"
                : "text-ink-4 hover:text-ink-2"
            }`}
          >
            This page ({pageHighlights.length})
          </button>
          <button
            type="button"
            data-testid="companion-scope-all"
            onClick={() => onScopeChange("all")}
            className={`rounded-md px-2.5 py-1 font-mono text-[10px] font-medium transition-colors ${
              scope === "all"
                ? "bg-paper-2 text-ink shadow-paper-1"
                : "text-ink-4 hover:text-ink-2"
            }`}
          >
            All pages
          </button>
        </div>
        <span className="inline-flex items-center gap-1 font-mono text-[9.5px] uppercase tracking-[0.06em] text-ink-4">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          Live
        </span>
      </div>

      {items.length === 0 ? (
        <EmptyState
          text={
            scope === "page"
              ? "Highlight anything on this page."
              : "No highlights saved yet."
          }
          sub={
            scope === "page"
              ? "New highlights stream in here live — ready to annotate, push to your pinned note, or turn into Anki cards."
              : "Select text on any webpage to start building your library."
          }
        />
      ) : (
        <div className="divide-y divide-rule">
          {items.map((h) => {
            const text = highlightDisplayText(h);
            const activeCol = primaryCollectionId(h);
            const isEditingNote = editingNoteId === h._id;
            const isBuildingCard = cardTargetId === h._id;
            const justSent = sentNoteId === h._id;
            const justSavedCard = cardSavedId === h._id;

            return (
              <div
                key={h._id}
                data-testid="companion-highlight-card"
                className="space-y-2 px-3.5 py-3 transition-colors hover:bg-paper-2/40"
              >
                <button
                  type="button"
                  onClick={() => onJumpToHighlight(h)}
                  className="flex w-full gap-2.5 text-left"
                >
                  <div
                    className={`w-[3px] shrink-0 rounded-full ${HL_BG_CLASS[h.color]}`}
                  />
                  <div className="min-w-0 flex-1">
                    {scope === "all" && (
                      <div className="mb-0.5 truncate font-mono text-[9.5px] text-ink-4">
                        {hostnameOf(h.url)} · {timeAgo(h.createdAt)}
                      </div>
                    )}
                    <p className="m-0 font-display text-[13px] leading-[1.5] text-ink">
                      {text}
                    </p>
                    {h.note && !isEditingNote && (
                      <p className="mt-1 rounded-md border border-rule/70 bg-paper-2/60 px-2 py-1 text-[11px] italic leading-snug text-ink-2">
                        {h.note}
                      </p>
                    )}
                  </div>
                </button>

                {/* Inline action strip: single clean row of companion actions */}
                <div className="space-y-1.5 pl-[13px]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      data-testid="companion-send-to-note"
                      onClick={() => void handleSendNote(h)}
                      title="Append quote + source link to your pinned note"
                      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 font-mono text-[10px] font-medium transition-colors ${
                        justSent
                          ? "border-accent bg-accent-tint text-accent-2"
                          : "border-rule bg-paper text-ink-2 hover:border-rule-2 hover:bg-paper-2"
                      }`}
                    >
                      {justSent ? (
                        <Check size={10} />
                      ) : (
                        <NotebookPen size={10} />
                      )}
                      {justSent ? "Added" : "→ Note"}
                    </button>

                    <button
                      type="button"
                      data-testid="companion-make-card"
                      onClick={() => openCardBuilder(h)}
                      title="Turn this highlight into an Anki flashcard"
                      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 font-mono text-[10px] font-medium transition-colors ${
                        justSavedCard
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700"
                          : isBuildingCard
                            ? "border-accent bg-accent-tint text-accent-2"
                            : "border-rule bg-paper text-ink-2 hover:border-rule-2 hover:bg-paper-2"
                      }`}
                    >
                      {justSavedCard ? (
                        <Check size={10} />
                      ) : (
                        <Layers size={10} />
                      )}
                      {justSavedCard ? "Saved" : "→ Card"}
                    </button>

                    <button
                      type="button"
                      onClick={() => openNoteEditor(h)}
                      title="Add or edit margin note"
                      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 font-mono text-[10px] transition-colors ${
                        isEditingNote
                          ? "border-rule-2 bg-paper-2 text-ink"
                          : "border-transparent text-ink-4 hover:border-rule hover:bg-paper-2 hover:text-ink-2"
                      }`}
                    >
                      <StickyNote size={10} />
                      {h.note ? "Edit" : "Note"}
                    </button>

                    <div className="ml-auto flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => void handleCopy(h)}
                        title="Copy highlight"
                        className="flex h-6 w-6 items-center justify-center rounded text-ink-4 hover:bg-paper-2 hover:text-ink"
                      >
                        {copiedId === h._id ? (
                          <Check size={11} className="text-accent-2" />
                        ) : (
                          <Copy size={11} />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteHighlight(h)}
                        title="Archive highlight"
                        className="flex h-6 w-6 items-center justify-center rounded text-ink-4 hover:bg-paper-2 hover:text-red-500"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>

                  {collections.length > 0 && (
                    <label
                      title="Assign to collection"
                      className="inline-flex h-5 max-w-[180px] items-center gap-1 rounded bg-paper-2/70 px-1.5 text-ink-4 transition-colors hover:bg-paper-3"
                    >
                      <Folder size={9.5} className="shrink-0" />
                      <select
                        aria-label="Collection"
                        value={activeCol}
                        onChange={(e) => {
                          const val = e.target.value;
                          void onUpdateHighlight(h._id, {
                            collectionIds: val ? [val] : [],
                          });
                        }}
                        className="w-full cursor-pointer truncate bg-transparent font-mono text-[9.5px] text-ink-3 outline-none"
                      >
                        <option value="">Inbox</option>
                        {collections.map((c) => (
                          <option key={c._id} value={c._id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {/* Inline Margin Note Editor */}
                {isEditingNote && (
                  <div className="ml-[13px] space-y-1.5 rounded-lg border border-rule bg-paper-2/70 p-2.5">
                    <Textarea
                      autoFocus
                      rows={2}
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Write a margin annotation…"
                      className="w-full resize-y bg-paper text-xs"
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setEditingNoteId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={savingNoteId === h._id}
                        className="h-6 px-2.5 text-[11px]"
                        onClick={() => void saveNoteAnnotation(h)}
                      >
                        {savingNoteId === h._id ? "Saving…" : "Save"}
                      </Button>
                    </div>
                  </div>
                )}

                {/* Inline Highlight → Anki Flashcard Builder */}
                {isBuildingCard && (
                  <div className="ml-[13px] space-y-2 rounded-lg border border-accent/30 bg-paper-2/80 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex rounded-md border border-rule bg-paper p-0.5">
                        {(["basic", "cloze"] as const).map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            onClick={() => switchCardKind(kind, h)}
                            className={`rounded px-2 py-0.5 font-mono text-[10px] font-medium capitalize transition-colors ${
                              cardKind === kind
                                ? "bg-accent text-paper"
                                : "text-ink-3 hover:text-ink"
                            }`}
                          >
                            {kind}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setCardTargetId(null)}
                        aria-label="Close card builder"
                        className="text-ink-4 hover:text-ink"
                      >
                        <X size={12} />
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Deck"
                          value={selectedDeckId}
                          onChange={(e) => setSelectedDeckId(e.target.value)}
                          className="h-7 min-w-0 flex-1 rounded-md border border-rule bg-paper px-2 text-[11px] text-ink outline-none"
                        >
                          {decks.length === 0 && (
                            <option value="">No decks yet — create one</option>
                          )}
                          {decks.map((d) => (
                            <option key={d._id} value={d._id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-center gap-1">
                        <Input
                          value={newDeckName}
                          onChange={(e) => setNewDeckName(e.target.value)}
                          placeholder="Or new deck name…"
                          className="h-6 flex-1 bg-paper text-[11px]"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!newDeckName.trim() || creatingDeck}
                          onClick={() => void handleCreateDeck()}
                          className="h-6 gap-0.5 px-2 text-[10px]"
                        >
                          <Plus size={10} /> Deck
                        </Button>
                      </div>
                    </div>

                    <div>
                      <label className="mb-0.5 block font-mono text-[9.5px] uppercase tracking-[0.06em] text-ink-4">
                        {cardKind === "cloze"
                          ? "Cloze text (use {{c1::answer}})"
                          : "Front (question)"}
                      </label>
                      <Textarea
                        rows={2}
                        value={cardFront}
                        onChange={(e) => setCardFront(e.target.value)}
                        className="w-full resize-y bg-paper text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-0.5 block font-mono text-[9.5px] uppercase tracking-[0.06em] text-ink-4">
                        {cardKind === "cloze"
                          ? "Extra / Source"
                          : "Back (answer)"}
                      </label>
                      <Textarea
                        rows={2}
                        value={cardBack}
                        onChange={(e) => setCardBack(e.target.value)}
                        className="w-full resize-y bg-paper text-xs"
                      />
                    </div>

                    {cardError && (
                      <p className="m-0 text-[10.5px] text-red-600">
                        {cardError}
                      </p>
                    )}

                    <div className="flex justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => setCardTargetId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={savingCard || !selectedDeckId}
                        onClick={() => void handleSaveCard(h)}
                        className="h-6 gap-1 bg-ink px-2.5 text-[11px] text-paper hover:bg-ink-2"
                      >
                        {savingCard && (
                          <Loader2 size={10} className="animate-spin" />
                        )}
                        Save card
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
