import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { EyeOff, Pencil, RotateCcw, Search, Trash2 } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { stripHtml } from "@/lib/anki/templateRenderer";
import { friendlyErrorMessage } from "@/lib/errors";
import type { EditableNoteTarget } from "./CardEditorModal";

interface CardBrowserModalProps {
  deck: { _id: Id<"flashcardDecks">; name: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEditNote: (note: EditableNoteTarget) => void;
}

export function CardBrowserModal({
  deck,
  open,
  onOpenChange,
  onEditNote,
}: CardBrowserModalProps) {
  const [search, setSearch] = useState("");
  const rows = useQuery(
    api.flashcards.listCardsForDeck,
    deck && open
      ? { deckId: deck._id, search: search || undefined, limit: 200 }
      : "skip",
  );
  const setCardAction = useMutation(api.flashcards.setCardAction);
  const deleteCardNote = useMutation(api.flashcards.deleteCardNote);
  const tzOffsetMinutes = -new Date().getTimezoneOffset();

  async function handleAction(
    cardId: Id<"flashcards">,
    action: "suspend" | "unsuspend" | "reset",
  ) {
    try {
      await setCardAction({ cardId, action, tzOffsetMinutes });
      toast.success(
        action === "suspend"
          ? "Card suspended"
          : action === "unsuspend"
            ? "Card unsuspended"
            : "Card reset to New",
      );
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t update card."));
    }
  }

  async function handleDeleteNote(noteId: Id<"flashcardNotes">) {
    try {
      await deleteCardNote({ noteId });
      toast.success("Note deleted");
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Couldn’t delete note."));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-display">
            Browse cards — {deck?.name ?? ""}
          </DialogTitle>
          <DialogDescription>
            Search cards, inspect FSRS stability & difficulty, suspend, reset,
            edit, or delete notes.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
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

        <div className="min-h-[260px] flex-1 overflow-y-auto rounded-xl border border-rule">
          {rows === undefined ? (
            <div className="p-6 text-center text-xs text-ink-4">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="p-8 text-center text-xs text-ink-4">
              No matching cards in this deck.
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 border-b border-rule bg-paper-2 font-mono text-[10px] uppercase tracking-wider text-ink-4">
                <tr>
                  <th className="px-3 py-2 font-medium">Front</th>
                  <th className="px-2 py-2 font-medium">State</th>
                  <th className="hidden px-2 py-2 font-medium sm:table-cell">
                    Ivl / S / D
                  </th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule/70">
                {rows.map((r) => {
                  const isSuspended = r.card.queue === "suspended";
                  const preview = stripHtml(r.fields[0] ?? "").slice(0, 90);
                  return (
                    <tr
                      key={r.card._id}
                      className={`hover:bg-paper-2/50 ${isSuspended ? "opacity-55" : ""}`}
                    >
                      <td className="max-w-[340px] px-3 py-2.5">
                        <div className="truncate font-medium text-ink">
                          {preview || "(empty)"}
                        </div>
                        <div className="truncate font-mono text-[10px] text-ink-4">
                          {r.notetypeName}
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
                      <td className="hidden whitespace-nowrap px-2 py-2.5 font-mono text-[10.5px] tabular-nums text-ink-3 sm:table-cell">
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
                            title={isSuspended ? "Unsuspend" : "Suspend"}
                            className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
                          >
                            <EyeOff size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleAction(r.card._id, "reset")
                            }
                            title="Reset to New"
                            className="rounded p-1.5 text-ink-4 hover:bg-paper-3 hover:text-ink"
                          >
                            <RotateCcw size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteNote(r.noteId)}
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
      </DialogContent>
    </Dialog>
  );
}
