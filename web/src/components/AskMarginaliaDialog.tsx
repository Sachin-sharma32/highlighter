import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  ArrowUp,
  Check,
  Copy,
  FilePlus2,
  Globe,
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
import { cn } from "@/lib/utils";

type Scope = "all" | "inbox" | "notes" | "general";

type ThreadMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  scope: Scope;
  meta?: {
    model: string;
    highlightsUsed: number;
    notesUsed: number;
  };
};

const LIBRARY_QUICK_PROMPTS = [
  "Summarize my recent highlights with key takeaways and sources.",
  "What recurring themes connect my highlights and notes?",
  "Review my Inbox highlights and suggest collections to organize them into.",
  "Extract concrete action items and experiments from my saved library.",
];

const GENERAL_QUICK_PROMPTS = [
  "Explain a complex concept simply with an analogy.",
  "Help me brainstorm ideas for a project I'm working on.",
  "Compare two approaches with clear pros and cons.",
];

const SCOPE_OPTIONS: ReadonlyArray<{
  key: Scope;
  label: string;
  title: string;
}> = [
  {
    key: "all",
    label: "All library",
    title: "Search your highlights and notes",
  },
  {
    key: "inbox",
    label: "Inbox",
    title: "Search only uncollected Inbox highlights",
  },
  {
    key: "notes",
    label: "Notes only",
    title: "Search only your notes",
  },
  {
    key: "general",
    label: "General AI",
    title: "Ask anything directly without looking at your notes or highlights",
  },
];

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
  const [scope, setScope] = useState<Scope>("all");
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, loading, open]);

  async function runPrompt(inputPrompt: string, overrideScope?: Scope) {
    const trimmed = inputPrompt.trim();
    if (!trimmed || loading) return;

    const activeScope = overrideScope ?? scope;
    const historyPayload = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMessage: ThreadMessage = {
      id: nextMsgId(),
      role: "user",
      content: trimmed,
      scope: activeScope,
    };

    setMessages((prev) => [...prev, userMessage]);
    setPrompt("");
    setLoading(true);

    try {
      const result = await askLibrary({
        prompt: trimmed,
        scope: activeScope,
        history: historyPayload,
      });

      const assistantMessage: ThreadMessage = {
        id: nextMsgId(),
        role: "assistant",
        content: result.answer,
        scope: activeScope,
        meta: {
          model: result.model,
          highlightsUsed: result.highlightsUsed,
          notesUsed: result.notesUsed,
        },
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      // Remove the failed user bubble so the input can be retried cleanly.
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
      const title =
        prevUser?.content.trim().slice(0, 64) ||
        (message.scope === "general" ? "AI note" : "AI library answer");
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

  const quickPrompts =
    scope === "general" ? GENERAL_QUICK_PROMPTS : LIBRARY_QUICK_PROMPTS;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[86vh] flex-col gap-3 overflow-hidden bg-paper font-ui sm:max-w-[680px]"
      >
        <DialogHeader className="shrink-0">
          <div className="flex items-center justify-between gap-2 pr-7">
            <DialogTitle className="flex items-center gap-2 font-display text-xl">
              <Sparkles size={16} className="text-accent-2" />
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
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-paper-2 px-3.5 py-2.5 text-xs text-ink-3">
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

        {/* Scope selector pills */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {SCOPE_OPTIONS.map(({ key, label, title }) => {
            const active = scope === key;
            return (
              <button
                key={key}
                type="button"
                title={title}
                onClick={() => setScope(key)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors",
                  active
                    ? "border-accent bg-accent-tint font-medium text-ink"
                    : "border-rule bg-paper-2 text-ink-3 hover:text-ink",
                )}
              >
                {key === "general" && <Globe size={10} />}
                {label}
              </button>
            );
          })}
          {scope === "general" && (
            <span className="ml-1 text-[11px] text-ink-4">
              Not using your notes or highlights
            </span>
          )}
        </div>

        {/* Scrollable conversation thread */}
        <div className="min-h-[180px] flex-1 space-y-3 overflow-y-auto pr-1">
          {messages.length === 0 && !loading ? (
            <div className="flex h-full flex-col justify-center gap-3 py-4">
              <p className="text-center text-xs text-ink-4">
                {scope === "general"
                  ? "Ask anything freely — your saved library won’t be included."
                  : "Start a conversation grounded in your saved highlights and notes."}
              </p>
              <div className="flex flex-wrap justify-center gap-1.5">
                {quickPrompts.map((qp) => (
                  <button
                    key={qp}
                    type="button"
                    onClick={() => void runPrompt(qp)}
                    className="rounded-lg border border-rule bg-paper-2 px-2.5 py-1.5 text-left text-[11px] text-ink-3 transition-colors hover:border-rule-2 hover:text-ink"
                  >
                    {qp.length > 56 ? `${qp.slice(0, 56)}…` : qp}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {messages.map((message, index) => {
                if (message.role === "user") {
                  return (
                    <div key={message.id} className="flex justify-end">
                      <div className="max-w-[85%] space-y-1 rounded-2xl rounded-br-sm bg-ink px-3.5 py-2 text-[13px] leading-relaxed text-paper">
                        <div className="whitespace-pre-wrap">
                          {message.content}
                        </div>
                        {message.scope === "general" && (
                          <div className="flex items-center justify-end gap-1 font-mono text-[9px] uppercase tracking-wider text-paper/65">
                            <Globe size={9} /> General
                          </div>
                        )}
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
                        {message.meta
                          ? message.scope === "general"
                            ? `General · ${message.meta.model}`
                            : `${message.meta.model} · ${message.meta.highlightsUsed} highlights, ${message.meta.notesUsed} notes`
                          : ""}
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
                  {scope === "general"
                    ? "Thinking…"
                    : "Reading your library & thinking…"}
                </div>
              )}
              <div ref={threadEndRef} />
            </>
          )}
        </div>

        {/* Pinned composer */}
        <div className="shrink-0 space-y-1.5 border-t border-rule pt-3">
          <div className="relative flex items-end gap-2 rounded-xl border border-rule-2 bg-paper-2 p-2 focus-within:border-accent/60">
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
                scope === "general"
                  ? "Ask anything — no library context used… (Enter to send)"
                  : messages.length > 0
                    ? "Ask a follow-up… (Enter to send, Shift+Enter for new line)"
                    : "Ask anything grounded in your highlights and notes… (Enter to send)"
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
          <div className="flex items-center justify-between px-1">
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
