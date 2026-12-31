import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ExternalLink,
  Loader2,
  PenLine,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  buildLexicalContentFromText,
  inspectNoteContent,
} from "@/lib/noteContent";
import { friendlyErrorMessage } from "@/lib/errors";

export interface EditableNote {
  _id: string;
  title: string;
  content: string;
  type?: "note" | "whiteboard";
  updatedAt: number;
}

interface NoteEditorViewProps {
  note: EditableNote;
  onBack: () => void;
  onSave: (patch: { title?: string; content?: string }) => Promise<void>;
  onDelete: () => Promise<void>;
  onOpenInDashboard: () => void;
}

export function NoteEditorView({
  note,
  onBack,
  onSave,
  onDelete,
  onOpenInDashboard,
}: NoteEditorViewProps) {
  const inspected = useMemo(
    () => inspectNoteContent(note.content, note.type),
    // Initialize once per note id so live edits don't reset the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [note._id],
  );

  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(
    inspected.kind === "whiteboard" ? "" : inspected.text,
  );
  const [overrideRich, setOverrideRich] = useState(false);
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [error, setError] = useState("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSaveRef = useRef(onSave);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  const isWhiteboard = inspected.kind === "whiteboard";
  const isRichLocked = inspected.kind === "rich" && !overrideRich;

  function scheduleSave(next: { title?: string; content?: string }) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveState("saving");
    setError("");
    saveTimer.current = setTimeout(() => {
      void (async () => {
        try {
          await onSaveRef.current(next);
          setSaveState("saved");
        } catch (err) {
          setSaveState("error");
          setError(
            friendlyErrorMessage(err, "Could not save changes. Try again."),
          );
        }
      })();
    }, 500);
  }

  function handleTitleChange(nextTitle: string) {
    setTitle(nextTitle);
    const fallback = isWhiteboard ? "Untitled whiteboard" : "Untitled note";
    scheduleSave({
      title: nextTitle.trim() || fallback,
    });
  }

  function handleBodyChange(nextBody: string) {
    setBody(nextBody);
    scheduleSave({
      content: buildLexicalContentFromText(nextBody),
    });
  }

  async function handleBack() {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const fallback = isWhiteboard ? "Untitled whiteboard" : "Untitled note";
      const patch: { title?: string; content?: string } = {
        title: title.trim() || fallback,
      };
      if (!isWhiteboard && !isRichLocked) {
        patch.content = buildLexicalContentFromText(body);
      }
      try {
        await onSaveRef.current(patch);
      } catch {
        /* allow navigating back even if offline */
      }
    }
    onBack();
  }

  return (
    <div
      data-testid="extension-note-editor"
      className="flex min-h-0 w-full flex-1 flex-col bg-paper"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-rule px-3 py-2">
        <button
          type="button"
          onClick={() => void handleBack()}
          title="Back to notes"
          aria-label="Back to notes"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          <ArrowLeft size={14} />
        </button>

        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {saveState === "saving" && (
            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-4">
              <Loader2 size={10} className="animate-spin" /> Saving…
            </span>
          )}
          {saveState === "saved" && (
            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-4">
              <Check size={10} /> Saved
            </span>
          )}
          {saveState === "idle" && (
            <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-4">
              {isWhiteboard ? "Whiteboard" : "Note"}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenInDashboard}
          title="Open in dashboard"
          aria-label="Open in dashboard"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-ink"
        >
          <ExternalLink size={13} />
        </button>
        <button
          type="button"
          onClick={() => void onDelete()}
          title={isWhiteboard ? "Delete whiteboard" : "Delete note"}
          aria-label={isWhiteboard ? "Delete whiteboard" : "Delete note"}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-paper-2 hover:text-red-500"
        >
          <Trash2 size={13} />
        </button>
      </div>

      {error && (
        <div className="shrink-0 border-b border-rule bg-red-50 px-4 py-1.5 text-[11px] text-red-600">
          {error}
        </div>
      )}

      {/* Title */}
      <div className="shrink-0 border-b border-rule px-4 py-2.5">
        <input
          data-testid="extension-note-title-input"
          value={title}
          onChange={(e) => handleTitleChange(e.target.value)}
          placeholder={isWhiteboard ? "Untitled whiteboard" : "Untitled note"}
          className="w-full border-0 bg-transparent p-0 font-display text-[15px] font-medium text-ink outline-none placeholder:text-ink-4 focus:outline-none"
        />
      </div>

      {/* Body */}
      {isWhiteboard ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-11 items-center justify-center rounded-xl border border-rule bg-paper-2 text-ink-3">
            <PenLine size={20} />
          </div>
          <p className="font-display text-sm text-ink">Whiteboard canvas</p>
          <p className="text-xs leading-relaxed text-ink-4">
            Open this whiteboard in the dashboard to draw, arrange shapes, and
            edit the canvas.
          </p>
          <Button
            type="button"
            size="sm"
            onClick={onOpenInDashboard}
            className="mt-1 h-8 gap-1.5 px-3 text-xs"
          >
            <ExternalLink size={12} /> Open whiteboard
          </Button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {isRichLocked && (
            <div className="shrink-0 border-b border-rule bg-paper-2 px-4 py-2.5">
              <div className="flex items-start gap-2 text-[11px] leading-snug text-ink-3">
                <AlertTriangle
                  size={13}
                  className="mt-0.5 shrink-0 text-accent-2"
                />
                <div className="flex-1">
                  <p>
                    This note has rich formatting or images. Open it in the
                    dashboard to preserve formatting.
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={onOpenInDashboard}
                      className="font-medium text-accent-2 hover:underline"
                    >
                      Open in dashboard
                    </button>
                    <button
                      type="button"
                      onClick={() => setOverrideRich(true)}
                      className="text-ink-4 hover:text-ink hover:underline"
                    >
                      Edit as plain text
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
          <textarea
            data-testid="extension-note-body-input"
            value={body}
            readOnly={isRichLocked}
            onChange={(e) => handleBodyChange(e.target.value)}
            placeholder="Start writing…"
            className={`min-h-0 w-full flex-1 resize-none border-0 bg-paper px-4 pb-28 pt-3 font-ui text-[13px] leading-relaxed text-ink outline-none placeholder:text-ink-4 focus:outline-none ${
              isRichLocked ? "cursor-default text-ink-2" : ""
            }`}
          />
        </div>
      )}
    </div>
  );
}
