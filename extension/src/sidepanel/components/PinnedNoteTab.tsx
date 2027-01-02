import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Link2, Loader2, Plus, Quote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  appendTextBlockToLexicalJson,
  hasStructuredLexicalBlocks,
  lexicalToPlainText,
  lexicalToReadableMarkdown,
} from "@/lib/companionContent";
import { buildLexicalContentFromText } from "@/lib/noteContent";
import { friendlyErrorMessage } from "@/lib/errors";
import type { Note } from "../types";
import { MarkdownView } from "./MarkdownView";

interface PinnedNoteTabProps {
  notes: Note[];
  pinnedNoteId: string | null;
  onSelectPinnedNote: (noteId: string) => void;
  onCreatePinnedNote: () => Promise<Note | null>;
  onUpdatePinnedNote: (
    noteId: string,
    patch: { title?: string; content?: string },
  ) => Promise<void>;
  onAppendPageLink: () => Promise<void>;
  onAppendSelection: () => Promise<void>;
  onOpenInDashboard: (note: Note) => void;
}

export function PinnedNoteTab({
  notes,
  pinnedNoteId,
  onSelectPinnedNote,
  onCreatePinnedNote,
  onUpdatePinnedNote,
  onAppendPageLink,
  onAppendSelection,
  onOpenInDashboard,
}: PinnedNoteTabProps) {
  const textNotes = notes.filter((n) => n.type !== "whiteboard");
  const activeNote =
    textNotes.find((n) => n._id === pinnedNoteId) ?? textNotes[0] ?? null;

  const isStructured = activeNote
    ? hasStructuredLexicalBlocks(activeNote.content)
    : false;
  const readablePreview =
    activeNote && isStructured
      ? lexicalToReadableMarkdown(activeNote.content)
      : "";

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [appendDraft, setAppendDraft] = useState("");
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [statusError, setStatusError] = useState("");
  const [inserting, setInserting] = useState<"link" | "selection" | null>(null);
  const [creating, setCreating] = useState(false);

  const hydratedRef = useRef<{ id: string; content: string } | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!activeNote) {
      setTitle("");
      setBody("");
      hydratedRef.current = null;
      return;
    }
    const prev = hydratedRef.current;
    // Sync when switching notes OR when an external append (`→ Note`, AI reply,
    // Insert link/selection) updated the active note's content.
    if (
      !prev ||
      prev.id !== activeNote._id ||
      prev.content !== activeNote.content
    ) {
      hydratedRef.current = { id: activeNote._id, content: activeNote.content };
      setTitle(activeNote.title);
      if (!hasStructuredLexicalBlocks(activeNote.content)) {
        setBody(lexicalToPlainText(activeNote.content));
      }
    }
  }, [activeNote]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null)
        window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  function scheduleSave(nextTitle: string, nextBody: string, note: Note) {
    if (saveTimerRef.current !== null)
      window.clearTimeout(saveTimerRef.current);
    setSaveState("saving");
    setStatusError("");
    const nextContent = buildLexicalContentFromText(nextBody);
    saveTimerRef.current = window.setTimeout(() => {
      void (async () => {
        try {
          hydratedRef.current = { id: note._id, content: nextContent };
          await onUpdatePinnedNote(note._id, {
            title: nextTitle.trim() || "Untitled note",
            content: nextContent,
          });
          setSaveState("saved");
          window.setTimeout(
            () => setSaveState((s) => (s === "saved" ? "idle" : s)),
            1400,
          );
        } catch (err) {
          setSaveState("error");
          setStatusError(friendlyErrorMessage(err, "Couldn’t save note."));
        }
      })();
    }, 650);
  }

  async function handleAppendRichThought() {
    if (!activeNote || !appendDraft.trim()) return;
    setSaveState("saving");
    setStatusError("");
    try {
      const nextContent = appendTextBlockToLexicalJson(
        activeNote.content,
        appendDraft.trim(),
      );
      await onUpdatePinnedNote(activeNote._id, { content: nextContent });
      setAppendDraft("");
      setSaveState("saved");
      window.setTimeout(
        () => setSaveState((s) => (s === "saved" ? "idle" : s)),
        1400,
      );
    } catch (err) {
      setSaveState("error");
      setStatusError(friendlyErrorMessage(err, "Couldn’t append to note."));
    }
  }

  async function handleQuickCreate() {
    if (creating) return;
    setCreating(true);
    setStatusError("");
    try {
      await onCreatePinnedNote();
    } catch (err) {
      setStatusError(friendlyErrorMessage(err, "Couldn’t create note."));
    } finally {
      setCreating(false);
    }
  }

  async function handleInsert(kind: "link" | "selection") {
    setInserting(kind);
    setStatusError("");
    try {
      if (kind === "link") await onAppendPageLink();
      else await onAppendSelection();
    } catch (err) {
      setStatusError(
        friendlyErrorMessage(
          err,
          kind === "link"
            ? "Couldn’t insert page link."
            : "Select some text on the page first.",
        ),
      );
    } finally {
      setInserting(null);
    }
  }

  if (!activeNote) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="font-display text-[15px] font-medium text-ink">
          Pin a research note
        </div>
        <p className="m-0 max-w-[240px] text-xs leading-relaxed text-ink-3">
          Keep one note pinned here across every tab. Drop in highlights,
          YouTube timestamps, and AI summaries while you read.
        </p>
        <Button
          type="button"
          size="sm"
          disabled={creating}
          onClick={() => void handleQuickCreate()}
          className="h-8 gap-1.5 px-4 text-xs"
        >
          <Plus size={12} />
          Create pinned note
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
      {/* Pinned note picker */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-rule bg-paper-2/70 px-3 py-2">
        <select
          aria-label="Pinned note"
          data-testid="companion-pinned-note-select"
          value={activeNote._id}
          onChange={(e) => onSelectPinnedNote(e.target.value)}
          className="h-7 min-w-0 flex-1 rounded-md border border-rule bg-paper px-2 text-xs font-medium text-ink outline-none"
        >
          {textNotes.map((n) => (
            <option key={n._id} value={n._id}>
              {n.title || "Untitled note"}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          size="icon"
          title="New pinned note"
          disabled={creating}
          onClick={() => void handleQuickCreate()}
          className="h-7 w-7 shrink-0"
        >
          <Plus size={12} />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          title="Open note in Dashboard"
          onClick={() => onOpenInDashboard(activeNote)}
          className="h-7 w-7 shrink-0"
        >
          <ExternalLink size={12} />
        </Button>
      </div>

      {/* Quick-insert toolbar that stays pinned across scrolls & tabs */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-rule px-3 py-2">
        <button
          type="button"
          data-testid="companion-insert-link"
          disabled={inserting !== null}
          onClick={() => void handleInsert("link")}
          className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md border border-rule bg-paper-2/70 px-2 font-mono text-[10px] font-medium text-ink-2 transition-colors hover:border-rule-2 hover:bg-paper-2"
        >
          {inserting === "link" ? (
            <Loader2 size={10} className="animate-spin" />
          ) : (
            <Link2 size={10} />
          )}
          Page link
        </button>
        <button
          type="button"
          data-testid="companion-insert-selection"
          disabled={inserting !== null}
          onClick={() => void handleInsert("selection")}
          className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md border border-rule bg-paper-2/70 px-2 font-mono text-[10px] font-medium text-ink-2 transition-colors hover:border-rule-2 hover:bg-paper-2"
        >
          {inserting === "selection" ? (
            <Loader2 size={10} className="animate-spin" />
          ) : (
            <Quote size={10} />
          )}
          Selection
        </button>
        <span className="w-12 shrink-0 text-right font-mono text-[9.5px] text-ink-4">
          {saveState === "saving" ? (
            "Saving…"
          ) : saveState === "saved" ? (
            <span className="inline-flex items-center gap-0.5 text-emerald-600">
              <Check size={9} /> Saved
            </span>
          ) : saveState === "error" ? (
            <span className="text-red-500">Error</span>
          ) : (
            "Pinned"
          )}
        </span>
      </div>

      {statusError && (
        <div className="shrink-0 border-b border-rule bg-red-50 px-3 py-1.5 text-[10.5px] text-red-600">
          {statusError}
        </div>
      )}

      {isStructured ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3.5 py-3">
            <div className="font-display text-[15px] font-medium text-ink">
              {activeNote.title || "Untitled note"}
            </div>
            {readablePreview ? (
              <MarkdownView content={readablePreview} />
            ) : (
              <p className="m-0 text-xs text-ink-4">Empty note.</p>
            )}
          </div>
          <div className="shrink-0 space-y-2 border-t border-rule bg-paper-2/60 p-3">
            <Textarea
              rows={2}
              value={appendDraft}
              onChange={(e) => setAppendDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && appendDraft.trim()) {
                  e.preventDefault();
                  void handleAppendRichThought();
                }
              }}
              placeholder="Add a note below (preserves links, quotes & formatting)…"
              className="w-full resize-none bg-paper text-xs leading-relaxed"
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onOpenInDashboard(activeNote)}
                className="text-[10.5px] text-ink-4 hover:text-ink"
              >
                Edit rich blocks in Dashboard ↗
              </button>
              <Button
                type="button"
                size="sm"
                disabled={!appendDraft.trim() || saveState === "saving"}
                onClick={() => void handleAppendRichThought()}
                className="h-7 bg-ink px-3 text-[11px] text-paper hover:bg-ink-2"
              >
                Append
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3.5">
          <Input
            value={title}
            onChange={(e) => {
              const next = e.target.value;
              setTitle(next);
              scheduleSave(next, body, activeNote);
            }}
            placeholder="Note title"
            className="h-8 border-none bg-transparent px-0 font-display text-[16px] font-medium text-ink shadow-none focus-visible:ring-0"
          />
          <Textarea
            value={body}
            onChange={(e) => {
              const next = e.target.value;
              setBody(next);
              scheduleSave(title, next, activeNote);
            }}
            placeholder="Synthesize ideas across tabs here… Use “→ Note” on any highlight or the buttons above to pull in quotes and links."
            className="min-h-0 flex-1 resize-none border-none bg-transparent p-0 text-[12.5px] leading-relaxed text-ink shadow-none focus-visible:ring-0"
          />
        </div>
      )}
    </div>
  );
}
