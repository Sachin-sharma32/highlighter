import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  ArrowUp,
  Check,
  Copy,
  FilePlus2,
  Highlighter,
  Inbox,
  Layers,
  ListChecks,
  Loader2,
  RotateCcw,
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
import { SimpleMarkdown } from "@/components/SimpleMarkdown";
import { friendlyErrorMessage } from "@/lib/errors";
import { lexicalJsonFromMarkdown } from "@/lib/noteContent";
import { notePath } from "@/lib/routes";

type ThreadMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
};

const QUICK_PROMPTS = [
  {
    icon: Highlighter,
    label: "Summarize highlights",
    prompt: "Summarize my recent highlights with key takeaways and sources.",
  },
  {
    icon: Layers,
    label: "Find recurring themes",
    prompt: "What recurring themes connect my highlights and notes?",
  },
  {
    icon: Inbox,
    label: "Organize my Inbox",
    prompt:
      "Review my Inbox highlights and suggest collections to organize them into.",
  },
  {
    icon: ListChecks,
    label: "Extract action items",
    prompt:
      "Extract concrete action items and next steps from my saved notes and highlights.",
  },
] as const;

let msgSeq = 1;
const nextMsgId = () => `m-${msgSeq++}`;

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

  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, loading, open]);

  async function runPrompt(inputPrompt: string) {
    const trimmed = inputPrompt.trim();
    if (!trimmed || loading) return;

    const historyPayload = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMessage: ThreadMessage = {
      id: nextMsgId(),
      role: "user",
      content: trimmed,
    };

    setMessages((prev) => [...prev, userMessage]);
    setPrompt("");
    setLoading(true);

    try {
      const result = await askLibrary({
        prompt: trimmed,
        scope: "all",
        history: historyPayload,
      });

      const assistantMessage: ThreadMessage = {
        id: nextMsgId(),
        role: "assistant",
        content: result.answer,
        model: result.model,
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
      setPrompt(trimmed);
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

  async function handleSaveAsNote(message: ThreadMessage, index: number) {
    setSavingId(message.id);
    try {
      const prevUser = messages
        .slice(0, index)
        .reverse()
        .find((m) => m.role === "user");
      const title = prevUser?.content.trim().slice(0, 64) || "AI note";
      const id = await createNote({
        type: "note",
        title,
        content: lexicalJsonFromMarkdown(message.content),
      });
      toast.success("Saved AI response as a note");
      onOpenChange(false);
      navigate(notePath(id));
    } catch (err) {
      toast.error(friendlyErrorMessage(err, "Could not save note."));
    } finally {
      setSavingId(null);
    }
  }

  async function handleCopy(message: ThreadMessage) {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      setTimeout(() => {
        setCopiedId((cur) => (cur === message.id ? null : cur));
      }, 1500);
    } catch {
      toast.error("Could not copy response.");
    }
  }

  function handleNewChat() {
    if (loading) return;
    setMessages([]);
    setPrompt("");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden bg-paper p-0 font-ui sm:max-w-[660px]"
      >
        {/* Clean header */}
        <DialogHeader className="shrink-0 border-b border-rule px-5 py-4">
          <div className="flex items-center justify-between gap-2 pr-7">
            <DialogTitle className="flex items-center gap-2 font-display text-[19px] font-medium text-ink">
              <Sparkles size={15} className="text-accent-2" />
              Ask Marginalia
            </DialogTitle>
            {messages.length > 0 && (
              <button
                type="button"
                disabled={loading}
                onClick={handleNewChat}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-rule bg-paper-2 px-2.5 font-mono text-[10px] text-ink-3 transition-colors hover:border-ink-4 hover:text-ink disabled:opacity-50"
              >
                <RotateCcw size={10} />
                New chat
              </button>
            )}
          </div>
        </DialogHeader>

        {aiConfig && !aiConfig.hasKey && (
          <div className="mx-5 mt-4 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-paper-2 px-3.5 py-2.5 text-xs text-ink-3">
            <span>
              Add a free OpenRouter, Groq, or Gemini API key (or connect via
              MCP) in AI &amp; MCP settings.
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
              <Settings size={12} /> Configure AI &amp; MCP
            </Button>
          </div>
        )}

        {/* Scrollable conversation thread or tidy empty state */}
        <div className="min-h-[220px] flex-1 overflow-y-auto px-5 py-5">
          {messages.length === 0 && !loading ? (
            <div className="flex h-full flex-col justify-center gap-4">
              <div className="space-y-1 text-center">
                <p className="text-[13px] text-ink-2">
                  Ask about your notes, highlights, Inbox — or anything in
                  general.
                </p>
                <p className="text-[11px] text-ink-4">
                  Just say what you need and Marginalia will use the right
                  context automatically.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {QUICK_PROMPTS.map(({ icon: Icon, label, prompt: q }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => void runPrompt(q)}
                    className="flex items-start gap-2.5 rounded-xl border border-rule bg-paper-2/70 px-3.5 py-3 text-left transition-colors hover:border-rule-2 hover:bg-paper-2"
                  >
                    <Icon
                      size={14}
                      className="mt-0.5 shrink-0 text-accent-2/85"
                    />
                    <span className="text-[12.5px] font-medium leading-snug text-ink">
                      {label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {messages.map((message, index) => {
                if (message.role === "user") {
                  return (
                    <div key={message.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-ink px-3.5 py-2 text-[13px] leading-relaxed text-paper">
                        <div className="whitespace-pre-wrap">
                          {message.content}
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={message.id}
                    className="space-y-2.5 rounded-xl border border-rule bg-paper-2 px-4 py-3"
                  >
                    <SimpleMarkdown content={message.content} />
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-2">
                      <span className="font-mono text-[10px] text-ink-4">
                        {message.model ?? ""}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleCopy(message)}
                          className="h-6 gap-1 px-2 text-[10px]"
                        >
                          {copiedId === message.id ? (
                            <Check size={10} />
                          ) : (
                            <Copy size={10} />
                          )}
                          {copiedId === message.id ? "Copied" : "Copy"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={savingId === message.id}
                          onClick={() => void handleSaveAsNote(message, index)}
                          className="h-6 gap-1 px-2 text-[10px]"
                        >
                          <FilePlus2 size={10} />
                          {savingId === message.id ? "Saving…" : "Save as note"}
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {loading && (
                <div className="flex items-center gap-2 rounded-xl border border-rule bg-paper-2 px-4 py-3 text-xs text-ink-3">
                  <Loader2 size={13} className="animate-spin text-accent" />
                  Thinking…
                </div>
              )}
              <div ref={threadEndRef} />
            </div>
          )}
        </div>

        {/* Pinned composer */}
        <div className="shrink-0 space-y-2 border-t border-rule bg-paper px-5 pb-4 pt-3.5">
          <div className="flex items-end gap-2 rounded-xl border border-rule-2 bg-paper-2 p-2 transition-colors focus-within:border-accent/60">
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void runPrompt(prompt);
                }
              }}
              placeholder={
                messages.length > 0
                  ? "Ask a follow-up…"
                  : "Ask about your notes, highlights, or anything else…"
              }
              rows={2}
              className="min-h-[44px] flex-1 resize-none border-0 bg-transparent p-1 text-sm shadow-none focus-visible:ring-0"
            />
            <Button
              type="button"
              size="sm"
              disabled={loading || !prompt.trim()}
              onClick={() => void runPrompt(prompt)}
              aria-label="Send message"
              className="h-8 w-8 shrink-0 rounded-full p-0"
            >
              {loading ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <ArrowUp size={14} />
              )}
            </Button>
          </div>
          <div className="flex items-center justify-between px-0.5">
            <span className="font-mono text-[10px] text-ink-4">
              {aiStatus?.chat
                ? aiStatus.chat.dailyLimit
                  ? `${aiStatus.chat.provider} · ${aiStatus.chat.requestsToday} / ${aiStatus.chat.dailyLimit} today`
                  : `${aiStatus.chat.provider} · ${aiStatus.chat.requestsToday} sent today`
                : ""}
            </span>
            <span className="font-mono text-[10px] text-ink-4">
              Enter to send · Shift+Enter newline
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
