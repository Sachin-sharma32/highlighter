import { useMemo, useState } from "react";
import {
  FileText,
  PenLine,
  Plus,
  Search,
  Trash2,
  X,
  ExternalLink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  buildLexicalContentFromText,
  formatNoteTime,
  previewFromNoteContent,
} from "@/lib/noteContent";
import { friendlyErrorMessage } from "@/lib/errors";
import type { Note } from "../types";

interface NotesListProps {
  notes: Note[];
  loading: boolean;
  onOpen: (note: Note) => void;
  onCreate: (title: string, content: string) => Promise<void>;
  onDelete: (note: Note) => Promise<void>;
  onOpenAllNotes: () => void;
}

export function NotesList({
  notes,
  loading,
  onOpen,
  onCreate,
  onDelete,
  onOpenAllNotes,
}: NotesListProps) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return notes;
    return notes.filter((n) => {
      const preview = previewFromNoteContent(n.content).toLowerCase();
      return n.title.toLowerCase().includes(needle) || preview.includes(needle);
    });
  }, [notes, query]);

  async function handleSave() {
    if (!title.trim() && !body.trim()) {
      setError("Add a title or some text first.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onCreate(
        title.trim() || "Untitled note",
        buildLexicalContentFromText(body.trim()),
      );
      setTitle("");
      setBody("");
      setCreating(false);
    } catch (err) {
      setError(
        friendlyErrorMessage(err, "Could not save note. Please try again."),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-rule px-4 py-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search
            size={12}
            className="pointer-events-none absolute left-2.5 text-ink-4"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes…"
            className="h-7 w-full rounded-md border-rule bg-paper-2 pl-7 pr-2 text-xs text-ink placeholder:text-ink-4"
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant={creating ? "outline" : "default"}
          onClick={() => {
            setCreating((v) => !v);
            setError("");
          }}
          className="h-7 shrink-0 gap-1 px-2 text-[11px]"
        >
          {creating ? <X size={11} /> : <Plus size={11} />}
          {creating ? "Cancel" : "New"}
        </Button>
      </div>

      {creating && (
        <div className="shrink-0 space-y-2 border-b border-rule bg-paper-2 px-4 py-2.5">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Note title"
            className="h-8 bg-paper text-xs"
            autoFocus
          />
          <Textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write a quick note…"
            rows={3}
            className="resize-none bg-paper text-xs"
          />
          {error && <p className="text-[11px] text-red-600">{error}</p>}
          <div className="flex items-center justify-end gap-1.5">
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void handleSave()}
              className="h-7 px-3 text-[11px]"
            >
              {saving ? "Saving…" : "Save note"}
            </Button>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        {loading ? (
          <div className="space-y-3 pt-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-2 py-1">
                <div className="skeleton h-3 w-2/3" />
                <div className="skeleton h-3 w-full" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="pt-8 text-center text-xs leading-6 text-ink-4">
            <p className="font-display text-[13px] text-ink-3">
              {notes.length === 0 ? "No notes yet" : "No matching notes"}
            </p>
            <p className="mt-1">
              {notes.length === 0
                ? "Create a quick note above or open the dashboard."
                : "Try a different search term."}
            </p>
            {notes.length === 0 && (
              <button
                type="button"
                onClick={onOpenAllNotes}
                className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-accent-2 hover:underline"
              >
                Open Notes in dashboard <ExternalLink size={10} />
              </button>
            )}
          </div>
        ) : (
          filtered.map((n, i) => {
            const isWhiteboard = n.type === "whiteboard";
            const preview = isWhiteboard
              ? "Whiteboard"
              : previewFromNoteContent(n.content) || "Empty note";
            const label =
              n.title ||
              (isWhiteboard ? "Untitled whiteboard" : "Untitled note");
            return (
              <div
                key={n._id}
                data-testid="popup-note-row"
                className={`group relative flex w-full items-start gap-2.5 py-2.5 transition-colors hover:bg-paper-2 ${
                  i < filtered.length - 1 ? "border-b border-rule" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpen(n)}
                  className="flex min-w-0 flex-1 items-start gap-2.5 pr-8 text-left"
                >
                  <span className="mt-0.5 shrink-0 text-ink-4">
                    {isWhiteboard ? (
                      <PenLine size={13} />
                    ) : (
                      <FileText size={13} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-display text-[13px] font-medium text-ink">
                        {label}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-ink-4">
                        {formatNoteTime(n.updatedAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 overflow-hidden text-[11.5px] leading-snug text-ink-3 [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]">
                      {preview}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void onDelete(n)}
                  title="Delete note"
                  className="absolute right-0 top-2.5 flex items-center justify-center rounded p-1 text-ink-4 opacity-0 transition-opacity hover:text-red-500 focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
