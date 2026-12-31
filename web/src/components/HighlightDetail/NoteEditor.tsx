import { useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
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
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const lastSavedRef = useRef(initialNote);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-grow height so longer annotations never feel cramped.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 108)}px`;
  }, [note]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function flushSave(value: string) {
    if (value === lastSavedRef.current) return;
    setStatus("saving");
    try {
      await onSave({ id: highlightId, note: value });
      lastSavedRef.current = value;
      setStatus("saved");
    } catch {
      setStatus("idle");
    }
  }

  function handleChange(next: string) {
    setNote(next);
    setStatus("idle");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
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
          if (timerRef.current) clearTimeout(timerRef.current);
          void flushSave(note);
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            if (timerRef.current) clearTimeout(timerRef.current);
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
          ) : (
            "⌘↵"
          )}
        </span>
      </div>
    </div>
  );
}
