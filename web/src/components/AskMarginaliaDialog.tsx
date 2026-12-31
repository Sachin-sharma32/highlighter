import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Check,
  Copy,
  FilePlus2,
  Loader2,
  Settings,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { friendlyErrorMessage } from "@/lib/errors";
import { lexicalJsonFromMarkdown } from "@/lib/noteContent";
import { notePath } from "@/lib/routes";

type Scope = "all" | "inbox" | "notes";

const QUICK_PROMPTS = [
  "Summarize my recent highlights with key takeaways and sources.",
  "What recurring themes connect my highlights and notes?",
  "Review my Inbox highlights and suggest collections to organize them into.",
  "Extract concrete action items and experiments from my saved library.",
];

export function AskMarginaliaDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const aiConfig = useQuery(api.settings.getAiConfig);
  const aiStatus = useQuery(api.aiUsage.getStatus);
  const askLibrary = useAction(api.ai.askLibrary);
  const createNote = useMutation(api.notes.create);

  const [prompt, setPrompt] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [meta, setMeta] = useState<{
    model: string;
    highlightsUsed: number;
    notesUsed: number;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  async function runPrompt(inputPrompt: string) {
    const trimmed = inputPrompt.trim();
    if (!trimmed) return;
    setPrompt(trimmed);
    setLoading(true);
    setAnswer(null);
    setMeta(null);
    try {
      const result = await askLibrary({ prompt: trimmed, scope });
      setAnswer(result.answer);
      setMeta({
        model: result.model,
        highlightsUsed: result.highlightsUsed,
        notesUsed: result.notesUsed,
      });
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "Could not get an AI response. Check your API key in Settings → AI & MCP.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveAsNote() {
    if (!answer) return;
    setSavingNote(true);
    try {
      const title = prompt.trim().slice(0, 64) || "AI summary";
      const id = await createNote({
        type: "note",
        title,
        content: lexicalJsonFromMarkdown(answer),
      });
      toast.success("Saved AI response as a note");
      onOpenChange(false);
      navigate(notePath(id));
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save note."));
    } finally {
      setSavingNote(false);
    }
  }

  async function handleCopy() {
    if (!answer) return;
    try {
      await navigator.clipboard.writeText(answer);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy response.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[85vh] gap-3 overflow-y-auto bg-paper font-ui sm:max-w-[640px]"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-xl">
            <Sparkles size={16} className="text-accent-2" />
            Ask Marginalia
          </DialogTitle>
        </DialogHeader>

        {aiConfig && !aiConfig.hasKey && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-paper-2 px-3.5 py-2.5 text-xs text-ink-3">
            <span>
              Add a free OpenRouter, Groq, or Gemini API key (or connect via
              MCP) in AI & MCP settings.
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
                navigate("/settings/ai");
              }}
              className="h-7 gap-1.5 text-xs"
            >
              <Settings size={12} /> Configure AI & MCP
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", "All library"],
              ["inbox", "Inbox"],
              ["notes", "Notes only"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setScope(key)}
              className={`rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors ${
                scope === key
                  ? "border-accent bg-accent-tint font-medium text-ink"
                  : "border-rule bg-paper-2 text-ink-3 hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <Textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void runPrompt(prompt);
            }
          }}
          placeholder="Ask anything grounded in your highlights and notes… (Ctrl/Cmd+Enter to send)"
          rows={3}
          className="resize-none bg-paper text-sm"
        />

        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((qp) => (
            <button
              key={qp}
              type="button"
              onClick={() => void runPrompt(qp)}
              className="rounded-md border border-rule bg-paper-2 px-2 py-1 text-left text-[11px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
            >
              {qp.length > 48 ? `${qp.slice(0, 48)}…` : qp}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] text-ink-4">
            {aiStatus?.chat
              ? aiStatus.chat.dailyLimit
                ? `${aiStatus.chat.provider} · ${aiStatus.chat.requestsToday} / ${aiStatus.chat.dailyLimit} today`
                : `${aiStatus.chat.provider} · ${aiStatus.chat.requestsToday} sent today`
              : ""}
          </span>
          <Button
            type="button"
            disabled={loading || !prompt.trim()}
            onClick={() => void runPrompt(prompt)}
            className="h-8 gap-1.5 text-xs"
          >
            {loading ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Sparkles size={13} />
            )}
            {loading ? "Thinking…" : "Ask library"}
          </Button>
        </div>

        {answer && (
          <div className="space-y-2.5 rounded-lg border border-rule bg-paper-2 p-4">
            <div className="max-h-72 overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed text-ink">
              {answer}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-2.5">
              <span className="font-mono text-[10px] text-ink-4">
                {meta
                  ? `${meta.model} · ${meta.highlightsUsed} highlights, ${meta.notesUsed} notes`
                  : ""}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleCopy()}
                  className="h-7 gap-1 text-[11px]"
                >
                  {copied ? <Check size={11} /> : <Copy size={11} />}
                  Copy
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={savingNote}
                  onClick={() => void handleSaveAsNote()}
                  className="h-7 gap-1 text-[11px]"
                >
                  <FilePlus2 size={11} />
                  {savingNote ? "Saving…" : "Save as note"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
