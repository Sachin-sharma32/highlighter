import { useEffect, useRef, useState } from "react";
import { Check, Loader2, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "../../../../convex/_generated/dataModel";

export function NoteEditor({
  highlightId,
  initialNote,
  onSave,
}: {
  highlightId: Id<"highlights">;
  initialNote: string;
  onSave: (args: { id: Id<"highlights">; note: string }) => Promise<unknown>;
}) {
  const [note, setNote] = useState(initialNote);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  const lastSavedRef = useRef(initialNote);
  const latestNoteRef = useRef(initialNote);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const onSaveRef = useRef(onSave);
  const highlightIdRef = useRef(highlightId);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    highlightIdRef.current = highlightId;
  }, [highlightId]);

  useEffect(() => {
    latestNoteRef.current = note;
  }, [note]);

  // Auto-grow height so longer annotations never feel cramped.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 108)}px`;
  }, [note]);

  // Flush any pending annotation edit when switching highlights or unmounting.
  useEffect(() => {
    const idAtMount = highlightId;
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const pending = latestNoteRef.current;
      if (pending !== lastSavedRef.current) {
        lastSavedRef.current = pending;
        void onSaveRef.current({ id: idAtMount, note: pending }).catch(() => {
          toast.error("Couldn’t save your highlight note.");
        });
      }
    };
  }, [highlightId]);

  async function flushSave(value: string) {
    if (value === lastSavedRef.current) return;
    setStatus("saving");
    try {
      await onSaveRef.current({ id: highlightIdRef.current, note: value });
      lastSavedRef.current = value;
      setStatus("saved");
    } catch {
      setStatus("error");
      toast.error("Couldn’t save your highlight note. Try again.");
    }
  }

  function handleChange(next: string) {
    setNote(next);
    latestNoteRef.current = next;
    setStatus("idle");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void flushSave(next);
    }, 550);
  }

  return (
    <div className="group relative rounded-xl border border-rule bg-paper-2/60 transition-colors focus-within:border-rule-2 focus-within:bg-paper">
      <textarea
        ref={textareaRef}
        id="marginal-note"
        data-testid="highlight-note-input"
        value={note}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={() => {
          if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          void flushSave(note);
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            if (timerRef.current) {
              clearTimeout(timerRef.current);
              timerRef.current = null;
            }
            void flushSave(note);
          }
        }}
        placeholder="Capture why this matters, a question, or how it connects to what you’re working on…"
        className="w-full resize-none overflow-hidden rounded-xl bg-transparent px-4 py-3.5 text-[14px] leading-[1.68] text-ink outline-none placeholder:text-ink-4"
      />
      <div className="flex items-center justify-between border-t border-rule/60 px-4 py-2 font-mono text-[10px] text-ink-4">
        <span>Auto-saves silently</span>
        <span className="inline-flex items-center gap-1">
          {status === "saving" ? (
            <>
              <Loader2 size={10} className="animate-spin" /> Saving…
            </>
          ) : status === "saved" ? (
            <>
              <Check size={10} className="text-emerald-600" /> Saved
            </>
          ) : status === "error" ? (
            <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400">
              <AlertCircle size={10} /> Save failed
            </span>
          ) : (
            "⌘↵"
          )}
        </span>
      </div>
    </div>
  );
}
