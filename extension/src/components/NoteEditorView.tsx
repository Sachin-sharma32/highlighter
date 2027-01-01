import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bold,
  Check,
  ExternalLink,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Loader2,
  PenLine,
  Quote,
  Trash2,
  Underline,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  hasLossyLexicalContent,
  htmlToLexicalJson,
  lexicalJsonToHtml,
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

function ToolbarBtn({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="flex h-6 w-6 items-center justify-center rounded text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink"
    >
      {children}
    </button>
  );
}

export function NoteEditorView({
  note,
  onBack,
  onSave,
  onDelete,
  onOpenInDashboard,
}: NoteEditorViewProps) {
  const initial = useMemo(
    () =>
      note.type === "whiteboard"
        ? { kind: "whiteboard" as const }
        : lexicalJsonToHtml(note.content),
    // Initialize once per note id so live edits don't overwrite the cursor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [note._id],
  );

  const [title, setTitle] = useState(note.title);
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [error, setError] = useState("");
  const editorRef = useRef<HTMLDivElement | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSaveRef = useRef(onSave);
  const hydratedRef = useRef<string | null>(null);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    if (initial.kind !== "html" || !editorRef.current) return;
    if (hydratedRef.current === note._id) return;
    editorRef.current.innerHTML = initial.html;
    hydratedRef.current = note._id;
  }, [initial, note._id]);

  const isWhiteboard = initial.kind === "whiteboard";
  const isComplexReadOnly = useMemo(
    () => !isWhiteboard && hasLossyLexicalContent(note.content),
    [isWhiteboard, note.content],
  );
  const pendingPatchRef = useRef<{ title?: string; content?: string } | null>(
    null,
  );

  function flushPendingSync() {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const pending = pendingPatchRef.current;
    if (!pending) return;
    pendingPatchRef.current = null;
    void onSaveRef.current(pending).catch(() => {});
  }

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushPendingSync();
    };
    const onPageHide = () => flushPendingSync();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      flushPendingSync();
    };
  }, []);

  function scheduleSave(next: { title?: string; content?: string }) {
    pendingPatchRef.current = {
      ...(pendingPatchRef.current ?? {}),
      ...next,
    };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveState("saving");
    setError("");
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      const toSend = pendingPatchRef.current;
      pendingPatchRef.current = null;
      if (!toSend) return;
      void (async () => {
        try {
          await onSaveRef.current(toSend);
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

  function emitBodyChange() {
    if (!editorRef.current || isComplexReadOnly) return;
    const serialized = htmlToLexicalJson(editorRef.current.innerHTML);
    scheduleSave({ content: serialized });
  }

  function handlePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    // Insert plain text only so foreign HTML styles and base64 images never pollute Convex JSON.
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    if (text) {
      document.execCommand("insertText", false, text);
    }
  }

  function handleTitleChange(nextTitle: string) {
    setTitle(nextTitle);
    const fallback = isWhiteboard ? "Untitled whiteboard" : "Untitled note";
    scheduleSave({
      title: nextTitle.trim() || fallback,
    });
  }

  function execCmd(command: string, value?: string) {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    emitBodyChange();
  }

  function handleEditorClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    // Interactive checklist checkbox toggle
    if (target instanceof HTMLInputElement && target.type === "checkbox") {
      const li = target.closest("li");
      if (li) {
        li.setAttribute("data-checked", target.checked ? "true" : "false");
        if (target.checked) target.setAttribute("checked", "");
        else target.removeAttribute("checked");
      }
      emitBodyChange();
      return;
    }
    // Open only safe links in a new tab
    const anchor = target.closest("a");
    if (anchor && anchor.href) {
      e.preventDefault();
      try {
        const parsed = new URL(anchor.href);
        if (
          parsed.protocol === "https:" ||
          parsed.protocol === "http:" ||
          parsed.protocol === "mailto:"
        ) {
          window.open(parsed.toString(), "_blank", "noopener,noreferrer");
        }
      } catch {
        // Ignore invalid URLs.
      }
    }
  }

  async function handleBack() {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const fallback = isWhiteboard ? "Untitled whiteboard" : "Untitled note";
      const patch: { title?: string; content?: string } = {
        title: title.trim() || fallback,
      };
      if (!isWhiteboard && editorRef.current) {
        patch.content = htmlToLexicalJson(editorRef.current.innerHTML);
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
          {saveState === "error" && (
            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-red-600 dark:text-red-400">
              Save failed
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
          className="w-full border-0 bg-transparent p-0 font-display text-[15px] font-medium text-ink outline-none placeholder:text-ink-4 focus:outline-none focus-visible:outline-none"
        />
      </div>

      {/* Body */}
      {isWhiteboard ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex size-11 items-center justify-center rounded-md border border-rule bg-paper-2 text-ink-3">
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
      ) : isComplexReadOnly ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule bg-paper-2 px-4 py-2 text-[11px] text-ink-3">
            <span>
              Contains rich formatting (tables or custom blocks). Edit in the
              dashboard to preserve layout.
            </span>
            <Button
              type="button"
              size="sm"
              onClick={onOpenInDashboard}
              className="h-7 shrink-0 gap-1 px-2.5 text-[11px]"
            >
              <ExternalLink size={11} /> Edit
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-3">
            <div
              ref={editorRef}
              onClick={handleEditorClick}
              className="ext-rich-editor min-h-[160px] w-full break-words font-ui text-[13px] leading-relaxed text-ink outline-none"
            />
          </div>
        </div>
      ) : (
        <>
          {/* Compact formatting bar */}
          <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-rule bg-paper-2 px-3 py-1">
            <ToolbarBtn title="Bold (Ctrl+B)" onClick={() => execCmd("bold")}>
              <Bold size={12} />
            </ToolbarBtn>
            <ToolbarBtn
              title="Italic (Ctrl+I)"
              onClick={() => execCmd("italic")}
            >
              <Italic size={12} />
            </ToolbarBtn>
            <ToolbarBtn
              title="Underline (Ctrl+U)"
              onClick={() => execCmd("underline")}
            >
              <Underline size={12} />
            </ToolbarBtn>
            <span className="mx-1 h-4 w-px bg-rule" />
            <ToolbarBtn
              title="Heading"
              onClick={() => execCmd("formatBlock", "<h2>")}
            >
              <Heading2 size={12} />
            </ToolbarBtn>
            <ToolbarBtn
              title="Bullet list"
              onClick={() => execCmd("insertUnorderedList")}
            >
              <List size={12} />
            </ToolbarBtn>
            <ToolbarBtn
              title="Numbered list"
              onClick={() => execCmd("insertOrderedList")}
            >
              <ListOrdered size={12} />
            </ToolbarBtn>
            <ToolbarBtn
              title="Quote"
              onClick={() => execCmd("formatBlock", "<blockquote>")}
            >
              <Quote size={12} />
            </ToolbarBtn>
          </div>

          {/* Rich contentEditable editor */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-28 pt-3">
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              data-testid="extension-note-body-input"
              data-placeholder="Start writing…"
              onInput={emitBodyChange}
              onPaste={handlePaste}
              onClick={handleEditorClick}
              className="ext-rich-editor min-h-[160px] w-full break-words font-ui text-[13px] leading-relaxed text-ink outline-none"
            />
          </div>
        </>
      )}
    </div>
  );
}
