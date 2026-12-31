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
import { EmptyState } from "./EmptyState";

interface NotesTabProps {
  notes: Note[];
  onOpen: (note: Note) => void;
  onCreate: (title: string, content: string) => Promise<void>;
  onDelete: (note: Note) => Promise<void>;
  onOpenDashboardNotes: () => void;
}

export function NotesTab({
  notes,
  onOpen,
  onCreate,
  onDelete,
  onOpenDashboardNotes,
}: NotesTabProps) {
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
    <div className="flex min-h-full w-full flex-col">
      <div className="flex w-full shrink-0 items-center gap-2 border-b border-rule px-4 py-2.5">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search
            size={12}
            className="pointer-events-none absolute left-2.5 text-ink-4"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes…"
            className="h-8 w-full rounded-md border-rule bg-paper-2 pl-7 pr-2 text-xs text-ink placeholder:text-ink-4"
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
          className="h-8 shrink-0 gap-1 px-2.5 text-xs"
        >
          {creating ? <X size={12} /> : <Plus size={12} />}
          {creating ? "Cancel" : "New note"}
        </Button>
      </div>

      {creating && (
        <div className="w-full shrink-0 space-y-2 border-b border-rule bg-paper-2 px-4 py-3">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Note title"
            className="h-8 w-full bg-paper text-xs"
            autoFocus
          />
          <Textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write a quick note…"
            rows={4}
            className="w-full resize-y bg-paper text-xs"
          />
          {error && <p className="text-[11px] text-red-600">{error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={onOpenDashboardNotes}
              className="inline-flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink"
            >
              Open full editor <ExternalLink size={10} />
            </button>
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void handleSave()}
              className="h-7 px-3 text-xs"
            >
              {saving ? "Saving…" : "Save note"}
            </Button>
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          text={
            notes.length === 0 ? "No notes saved yet." : "No matching notes."
          }
          sub={
            notes.length === 0
              ? "Create a note above or open the dashboard."
              : "Try a different search term."
          }
        />
      ) : (
        <div className="w-full flex-1">
          {filtered.map((n, index) => {
            const isWhiteboard = n.type === "whiteboard";
            const label =
              n.title ||
              (isWhiteboard ? "Untitled whiteboard" : "Untitled note");
            const preview = isWhiteboard
              ? "Whiteboard"
              : previewFromNoteContent(n.content) || "Empty note";

            return (
              <div
                key={n._id}
                data-testid="sidepanel-note-row"
                className={`group relative flex w-full items-start gap-3 px-4 py-3 transition-colors hover:bg-paper-2 ${
                  index < filtered.length - 1 ? "border-b border-rule" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpen(n)}
                  className="flex min-w-0 flex-1 items-start gap-2.5 pr-8 text-left"
                >
                  <span className="mt-0.5 shrink-0 text-ink-4">
                    {isWhiteboard ? (
                      <PenLine size={14} />
                    ) : (
                      <FileText size={14} />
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
                    <p className="mt-0.5 overflow-hidden text-xs leading-relaxed text-ink-3 [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]">
                      {preview}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void onDelete(n)}
                  title="Delete note"
                  className="absolute right-4 top-3 flex items-center justify-center rounded p-1 text-ink-4 opacity-0 transition-opacity hover:text-red-500 focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
