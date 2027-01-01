import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { renderAnkiSide, stripHtml } from "@/lib/anki/templateRenderer";
import { friendlyErrorMessage } from "@/lib/errors";
import type { EditableNoteTarget } from "./CardEditorModal";
import { BulkAudioModal, type BulkAudioNote } from "./BulkAudioModal";

interface CardBrowserModalProps {
  deck: { _id: Id<"flashcardDecks">; name: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEditNote: (note: EditableNoteTarget) => void;
}

function getDisplayFront(row: {
  fields: string[];
  fieldNames: string[];
  isCloze: boolean;
  templateName: string;
  qfmt: string;
  tags: string[];
  card: { templateOrd: number };
  deckName: string;
}): string {
  if (row.qfmt) {
    const fieldMap: Record<string, string> = {};
    row.fieldNames.forEach((name, idx) => {
      fieldMap[name] = row.fields[idx] ?? "";
    });
    const rendered = renderAnkiSide(row.qfmt, "front", {
      fields: fieldMap,
      fieldValues: row.fields,
      fieldNames: row.fieldNames,
      deckName: row.deckName,
      cardName: row.templateName,
      tags: row.tags,
      isCloze: row.isCloze,
      templateOrd: row.card.templateOrd,
    });
    const clean = stripHtml(rendered.html);
    if (clean) return clean.slice(0, 110);
  }
  // Fallback: prefer the first non-empty field that isn't purely a numeric ID.
  const stripped = row.fields.map((f) => stripHtml(f)).filter(Boolean);
  const meaningful =
    stripped.find((f) => !/^\d{5,}$/.test(f)) ?? stripped[0] ?? "(empty)";
  return meaningful.slice(0, 110);
}

const PAGE_SIZE = 200;

export function CardBrowserModal({
  deck,
  open,
  onOpenChange,
  onEditNote,
}: CardBrowserModalProps) {
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<Id<"flashcards">>>(
    () => new Set(),
  );
  const [deleteTarget, setDeleteTarget] = useState<{
    noteIds: Id<"flashcardNotes">[];
    label: string;
  } | null>(null);
  const [bulkAudioOpen, setBulkAudioOpen] = useState(false);

  useEffect(() => {
    setOffset(0);
    setSelectedIds(new Set());
  }, [deck?._id, search, open]);

  const pageResult = useQuery(
    api.flashcards.listCardsForDeck,
    deck && open
      ? {
          deckId: deck._id,
          search: search || undefined,
          limit: PAGE_SIZE,
          offset,
        }
      : "skip",
  );
  const rows = pageResult?.items;
  const totalDeckCards = pageResult?.totalCount ?? 0;
  const hasMore = pageResult?.hasMore ?? false;
  const setCardAction = useMutation(api.flashcards.setCardAction);
  const setCardActionsBulk = useMutation(api.flashcards.setCardActionsBulk);
  const deleteCardNote = useMutation(api.flashcards.deleteCardNote);
  const deleteCardNotesBulk = useMutation(api.flashcards.deleteCardNotesBulk);
  const tzOffsetMinutes = useMemo(() => -new Date().getTimezoneOffset(), []);

  const visibleIds = useMemo(() => (rows ?? []).map((r) => r.card._id), [rows]);
  const selectedRows = useMemo(
    () => (rows ?? []).filter((r) => selectedIds.has(r.card._id)),
    [rows, selectedIds],
  );
  const selectedUniqueNotes = useMemo<BulkAudioNote[]>(() => {
    const seen = new Set<string>();
    const out: BulkAudioNote[] = [];
    for (const r of selectedRows) {
      if (seen.has(r.noteId)) continue;
      seen.add(r.noteId);
      out.push({
        noteId: r.noteId,
        notetypeName: r.notetypeName,
        fieldNames: r.fieldNames,
        fields: r.fields,
        tags: r.tags,
      });
    }
    return out;
  }, [selectedRows]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  function toggleRow(cardId: Id<"flashcards">) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(cardId)) next.delete(cardId);
      else next.add(cardId);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  }

  async function handleAction(
    cardId: Id<"flashcards">,
    action: "suspend" | "unsuspend" | "reset",
  ) {
    try {
      await setCardAction({ cardId, action, tzOffsetMinutes });
      toast.success(
        action === "suspend"
          ? "Card suspended (paused from daily reviews)"
          : action === "unsuspend"
            ? "Card unsuspended"
            : "Card reset to New",
      );
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t update card."));
    }
  }

  async function handleBulkAction(action: "suspend" | "unsuspend") {
    if (selectedRows.length === 0) return;
    try {
      const res = await setCardActionsBulk({
        cardIds: selectedRows.map((r) => r.card._id),
        action,
        tzOffsetMinutes,
      });
      toast.success(
        action === "suspend"
          ? `Suspended ${res.updated} card${res.updated === 1 ? "" : "s"}`
          : `Unsuspended ${res.updated} card${res.updated === 1 ? "" : "s"}`,
      );
      setSelectedIds(new Set());
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t update selected cards."));
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.noteIds.length === 1) {
        await deleteCardNote({ noteId: deleteTarget.noteIds[0] });
        toast.success("Flashcard moved to Archive");
      } else {
        const res = await deleteCardNotesBulk({
          noteIds: deleteTarget.noteIds,
        });
        toast.success(
          `Moved ${res.deletedNotes} flashcard note${res.deletedNotes === 1 ? "" : "s"} (${res.deletedCards} card${res.deletedCards === 1 ? "" : "s"}) to Archive`,
        );
      }
      setSelectedIds(new Set());
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t delete note(s)."));
    } finally {
      setDeleteTarget(null);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setSelectedIds(new Set());
          onOpenChange(next);
        }}
      >
        <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="font-display">
              Browse cards — {deck?.name ?? ""}
            </DialogTitle>
            <DialogDescription>
              Search cards, inspect Interval / FSRS Stability / Difficulty,
              suspend (pause from reviews without deleting), or bulk manage.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-4"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by text or tag…"
                className="h-9 pl-9 text-xs"
              />
            </div>

            {selectedRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-rule bg-paper-2 px-2 py-1">
                <span className="px-1 font-mono text-[10.5px] text-ink-3">
                  {selectedRows.length} selected
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setBulkAudioOpen(true)}
                  className="h-7 gap-1 px-2 text-xs text-accent-2 hover:bg-accent-2/10"
                >
                  <Sparkles size={12} /> Generate audio
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleBulkAction("suspend")}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <EyeOff size={12} /> Suspend
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleBulkAction("unsuspend")}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <Eye size={12} /> Unsuspend
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const uniqueNotes = Array.from(
                      new Set(selectedRows.map((r) => r.noteId)),
                    );
                    setDeleteTarget({
                      noteIds: uniqueNotes,
                      label: `${uniqueNotes.length} selected note${uniqueNotes.length === 1 ? "" : "s"} (and any sibling cards)`,
                    });
                  }}
                  className="h-7 gap-1 px-2 text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400"
                >
                  <Trash2 size={12} /> Delete
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds(new Set())}
                  className="h-7 px-2 text-xs text-ink-4"
                >
                  Clear
                </Button>
              </div>
            )}
          </div>

          <div className="min-h-[260px] flex-1 overflow-y-auto rounded-xl border border-rule">
            {rows === undefined ? (
              <div className="p-6 text-center text-xs text-ink-4">Loading…</div>
            ) : rows.length === 0 ? (
              <div className="p-8 text-center text-xs text-ink-4">
                No matching cards in this deck.
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-rule bg-paper-2 font-mono text-[10px] uppercase tracking-wider text-ink-4">
                  <tr>
                    <th className="w-9 px-3 py-2">
                      <Checkbox
                        checked={allVisibleSelected}
                        onCheckedChange={toggleSelectAll}
                        aria-label="Select all visible cards"
                      />
                    </th>
                    <th className="px-2 py-2 font-medium">Front</th>
                    <th className="px-2 py-2 font-medium">State</th>
                    <th
                      className="hidden px-2 py-2 font-medium sm:table-cell"
                      title="Interval (days until next review) / Stability (days memory stays at 90%) / Difficulty (1–10)"
                    >
                      Ivl / S / D
                    </th>
                    <th className="px-3 py-2 text-right font-medium">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule/70">
                  {rows.map((r) => {
                    const isSuspended = r.card.queue === "suspended";
                    const checked = selectedIds.has(r.card._id);
                    const preview = getDisplayFront({
                      ...r,
                      deckName: deck?.name ?? "",
                    });
                    return (
                      <tr
                        key={r.card._id}
                        className={`hover:bg-paper-2/50 ${isSuspended ? "opacity-55" : ""} ${checked ? "bg-accent-2/5" : ""}`}
                      >
                        <td className="px-3 py-2.5">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleRow(r.card._id)}
                            aria-label={`Select ${preview}`}
                          />
                        </td>
                        <td className="max-w-[320px] px-2 py-2.5">
                          <div className="truncate font-medium text-ink">
                            {preview || "(empty)"}
                          </div>
                          <div className="truncate font-mono text-[10px] text-ink-4">
                            {r.templateName} · {r.notetypeName}
                            {r.tags.length > 0 ? ` · ${r.tags.join(", ")}` : ""}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2.5 font-mono text-[10.5px]">
                          <span
                            className={
                              isSuspended
                                ? "text-amber-600 dark:text-amber-400"
                                : r.card.state === "new"
                                  ? "text-blue-600 dark:text-blue-400"
                                  : r.card.state === "review"
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-rose-600 dark:text-rose-400"
                            }
                          >
                            {isSuspended ? "suspended" : r.card.state}
                          </span>
                        </td>
                        <td
                          className="hidden whitespace-nowrap px-2 py-2.5 font-mono text-[10.5px] tabular-nums text-ink-3 sm:table-cell"
                          title="Interval / FSRS Stability / FSRS Difficulty"
                        >
                          {r.card.scheduledDays > 0
                            ? `${Math.round(r.card.scheduledDays)}d`
                            : "—"}
                          {r.card.stability > 0
                            ? ` / S:${r.card.stability.toFixed(1)} D:${r.card.difficulty.toFixed(1)}`
                            : ""}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                onEditNote({
                                  noteId: r.noteId,
                                  notetypeName: r.notetypeName,
                                  fieldNames: r.fieldNames,
                                  fields: r.fields,
                                  tags: r.tags,
                                  isCloze: r.isCloze,
                                })
                              }
                              title="Edit note"
                              className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleAction(
                                  r.card._id,
                                  isSuspended ? "unsuspend" : "suspend",
                                )
                              }
                              title={
                                isSuspended
                                  ? "Unsuspend (resume in daily reviews)"
                                  : "Suspend (pause from daily reviews without deleting)"
                              }
                              className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
                            >
                              {isSuspended ? (
                                <Eye size={12} />
                              ) : (
                                <EyeOff size={12} />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleAction(r.card._id, "reset")
                              }
                              title="Reset scheduling to New"
                              className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
                            >
                              <RotateCcw size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteTarget({
                                  noteIds: [r.noteId],
                                  label: `"${preview}" (and any sibling cards from the same note)`,
                                })
                              }
                              title="Delete note"
                              className="rounded p-1.5 text-ink-4 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {pageResult && totalDeckCards > 0 && (
            <div className="flex items-center justify-between pt-1 font-mono text-[11px] text-ink-4">
              <span>
                {rows && rows.length > 0
                  ? `Showing ${offset + 1}–${offset + rows.length}${search.trim() ? ` matching (of ${totalDeckCards} total)` : ` of ${totalDeckCards}`}`
                  : `0 matching (of ${totalDeckCards} total)`}
              </span>
              {(offset > 0 || hasMore) && (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={offset === 0}
                    onClick={() => {
                      setSelectedIds(new Set());
                      setOffset((prev) => Math.max(0, prev - PAGE_SIZE));
                    }}
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    <ChevronLeft size={12} /> Prev
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!hasMore}
                    onClick={() => {
                      setSelectedIds(new Set());
                      setOffset((prev) => prev + PAGE_SIZE);
                    }}
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    Next <ChevronRight size={12} />
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <BulkAudioModal
        open={bulkAudioOpen}
        onOpenChange={setBulkAudioOpen}
        notes={selectedUniqueNotes}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        title="Move flashcard to Archive?"
        description={`${deleteTarget?.label ?? "The selected note"} and its review history will move to Archive and can be restored before being automatically deleted.`}
        confirmLabel="Move to Archive"
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </>
  );
}
