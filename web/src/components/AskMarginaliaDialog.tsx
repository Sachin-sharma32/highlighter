import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  ArrowUp,
  Check,
  Copy,
  Cpu,
  FilePlus2,
  FileText,
  Highlighter,
  Inbox,
  Layers,
  ListChecks,
  Loader2,
  Play,
  RotateCcw,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { SimpleMarkdown } from "@/components/SimpleMarkdown";
import { useAppStore } from "@/store";
import { useIsMobile } from "@/hooks/useIsMobile";
import { IosSheet } from "@/components/mobile/IosSheet";
import { friendlyErrorMessage } from "@/lib/errors";
import { lexicalJsonFromMarkdown } from "@/lib/noteContent";
import { lexicalJsonToMarkdown } from "@/lib/lexicalToMarkdown";
import { notePath } from "@/lib/routes";
import { askLocalAi, isDesktopApp, searchOfflineMirror } from "@/lib/desktop";
import {
  activeLocalAiBaseUrl,
  buildLocalAiSystemPrompt,
  isLocalAiReady,
  LOCAL_AI_PREFS_EVENT,
  readLocalAiPrefs,
  saveLocalAiPrefs,
  type LocalAiPrefs,
} from "@/lib/localAiStore";

type AttachedContext =
  | { kind: "note"; id: Id<"notes"> }
  | { kind: "highlight"; id: Id<"highlights"> }
  | null;

type ThreadMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  contextNote?: string;
};

const LIBRARY_QUICK_PROMPTS = [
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

const FOCUSED_QUICK_PROMPTS = [
  {
    icon: Sparkles,
    label: "Summarize this",
    prompt: "Give me a concise summary of this with the main points.",
  },
  {
    icon: Layers,
    label: "Explain simply",
    prompt: "Explain this in simple, everyday language (layman's terms).",
  },
  {
    icon: ListChecks,
    label: "Key takeaways",
    prompt: "List the key takeaways and practical action items from this.",
  },
  {
    icon: Highlighter,
    label: "Questions to explore",
    prompt: "What are 3 thoughtful follow-up questions I should explore next?",
  },
] as const;

function formatClipTime(seconds?: number): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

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
  const location = useLocation();
  const isMobile = useIsMobile();
  const {
    selectedNoteId,
    selectedHighlightId,
    lastSelectedKind,
    openSettings,
  } = useAppStore();
  const aiConfig = useQuery(api.settings.getAiConfig);
  const aiStatus = useQuery(api.aiUsage.getStatus);
  const askLibrary = useAction(api.ai.askLibrary);
  const createNote = useMutation(api.notes.create);

  const [attached, setAttached] = useState<AttachedContext>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [localAiPrefs, setLocalAiPrefs] = useState<LocalAiPrefs>(() =>
    readLocalAiPrefs(),
  );
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const prevOpenRef = useRef(false);

  const desktop = isDesktopApp();
  const localAiActive = desktop && isLocalAiReady(localAiPrefs);

  useEffect(() => {
    if (!desktop) return;
    const syncPrefs = () => setLocalAiPrefs(readLocalAiPrefs());
    window.addEventListener(LOCAL_AI_PREFS_EVENT, syncPrefs);
    window.addEventListener("storage", syncPrefs);
    return () => {
      window.removeEventListener(LOCAL_AI_PREFS_EVENT, syncPrefs);
      window.removeEventListener("storage", syncPrefs);
    };
  }, [desktop]);

  // Auto-attach the currently open note, highlight, or video clip every time
  // the dialog opens (never attach stale context when on /books, /tasks, /review, /settings).
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;

    const onNonItemRoute = /^\/(books|tasks|review|settings)(?:\/|$)/.test(
      location.pathname,
    );

    let nextAttached: AttachedContext = null;
    if (!onNonItemRoute) {
      if (lastSelectedKind === "note" && selectedNoteId) {
        nextAttached = { kind: "note", id: selectedNoteId };
      } else if (lastSelectedKind === "highlight" && selectedHighlightId) {
        nextAttached = { kind: "highlight", id: selectedHighlightId };
      } else if (selectedNoteId) {
        nextAttached = { kind: "note", id: selectedNoteId };
      } else if (selectedHighlightId) {
        nextAttached = { kind: "highlight", id: selectedHighlightId };
      }
    }

    setAttached((prev) => {
      const same =
        prev?.kind === nextAttached?.kind && prev?.id === nextAttached?.id;
      if (!same) setMessages([]);
      return nextAttached;
    });
  }, [
    lastSelectedKind,
    location.pathname,
    open,
    selectedHighlightId,
    selectedNoteId,
  ]);

  const attachedNote = useQuery(
    api.notes.byId,
    open && attached?.kind === "note" ? { id: attached.id } : "skip",
  );
  const attachedHighlight = useQuery(
    api.highlights.byId,
    open && attached?.kind === "highlight" ? { id: attached.id } : "skip",
  );

  useEffect(() => {
    if (!open) return;
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, loading, open]);

  const hasValidAttached = Boolean(
    (attached?.kind === "note" && attachedNote) ||
    (attached?.kind === "highlight" && attachedHighlight),
  );

  const isVideoClip =
    attached?.kind === "highlight" &&
    attachedHighlight?.sourceType === "youtube";

  const attachedLabel =
    attached?.kind === "note"
      ? "Note"
      : isVideoClip
        ? "Video clip"
        : "Highlight";

  const attachedTitle =
    attached?.kind === "note"
      ? attachedNote?.title || "Untitled note"
      : attachedHighlight
        ? isVideoClip
          ? `${attachedHighlight.title} (${formatClipTime(attachedHighlight.clipStart)}–${formatClipTime(attachedHighlight.clipEnd)})`
          : attachedHighlight.title
        : "";

  const attachedHint =
    attached?.kind === "note"
      ? "Full note"
      : isVideoClip
        ? attachedHighlight?.transcript
          ? "Title + transcript"
          : "Title + metadata"
        : "Title + page context";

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
      if (localAiActive) {
        let contextPayload: Parameters<typeof buildLocalAiSystemPrompt>[0] = {};
        if (attached?.kind === "note" && attachedNote) {
          contextPayload = {
            attachedNote: {
              title: attachedNote.title,
              markdown: lexicalJsonToMarkdown(
                attachedNote.content,
                attachedNote.type,
              ),
            },
          };
        } else if (attached?.kind === "highlight" && attachedHighlight) {
          contextPayload = {
            attachedHighlight: {
              title: attachedHighlight.title,
              text: attachedHighlight.text,
              url: attachedHighlight.url,
              note: attachedHighlight.note,
              transcript: attachedHighlight.transcript,
            },
          };
        } else {
          const mirrorHits = await searchOfflineMirror(trimmed, 8);
          contextPayload = { mirrorHits };
        }

        const { systemPrompt, contextNote } =
          buildLocalAiSystemPrompt(contextPayload);

        const localRes = await askLocalAi({
          provider: localAiPrefs.provider,
          baseUrl: activeLocalAiBaseUrl(localAiPrefs),
          model: localAiPrefs.model,
          systemPrompt,
          messages: [...historyPayload, { role: "user", content: trimmed }],
        });

        const assistantMessage: ThreadMessage = {
          id: nextMsgId(),
          role: "assistant",
          content: localRes.answer,
          model: `${localRes.provider === "ollama" ? "Ollama" : "LM Studio"} · ${localRes.model}`,
          contextNote,
        };
        setMessages((prev) => [...prev, assistantMessage]);
      } else {
        const result = await askLibrary({
          prompt: trimmed,
          scope: "all",
          focusNoteId: attached?.kind === "note" ? attached.id : undefined,
          focusHighlightId:
            attached?.kind === "highlight" ? attached.id : undefined,
          history: historyPayload,
        });

        const assistantMessage: ThreadMessage = {
          id: nextMsgId(),
          role: "assistant",
          content: result.answer,
          model: result.model,
          contextNote: result.contextNote,
        };
        setMessages((prev) => [...prev, assistantMessage]);
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
      setPrompt(trimmed);
      toast.error(
        friendlyErrorMessage(
          err,
          localAiActive
            ? "Could not reach your local AI server. Verify Ollama / LM Studio is running in Settings → AI & MCP."
            : "Could not get an AI response. Check your API key in Settings → AI & MCP.",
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

  const quickPrompts = hasValidAttached
    ? FOCUSED_QUICK_PROMPTS
    : LIBRARY_QUICK_PROMPTS;

  if (isMobile) {
    return (
      <IosSheet
        open={open}
        onOpenChange={onOpenChange}
        title="Ask Marginalia"
        height="full"
        keyboardAware
        bodyClassName="flex flex-col"
        leftAction={
          messages.length > 0 ? (
            <button
              type="button"
              disabled={loading}
              onClick={handleNewChat}
              className="inline-flex min-h-[36px] items-center gap-1 text-[14px] font-medium text-ink-3 disabled:opacity-40"
            >
              <RotateCcw size={13} />
              New
            </button>
          ) : undefined
        }
        footer={
          <div className="space-y-1.5">
            <div className="flex items-end gap-2 rounded-[20px] border border-rule-2 bg-paper p-1.5 pl-3.5 focus-within:border-accent/60">
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void runPrompt(prompt);
                  }
                }}
                placeholder={
                  hasValidAttached
                    ? `Ask about this ${attachedLabel.toLowerCase()}…`
                    : "Ask about your notes or highlights…"
                }
                rows={1}
                className="max-h-28 min-h-[36px] flex-1 resize-none border-0 bg-transparent py-1.5 text-[16px] leading-snug text-ink outline-none placeholder:text-ink-4"
              />
              <button
                type="button"
                disabled={loading || !prompt.trim()}
                onClick={() => void runPrompt(prompt)}
                aria-label="Send message"
                className="ios-chrome flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink text-paper active:scale-90 disabled:opacity-35"
              >
                {loading ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <ArrowUp size={17} strokeWidth={2.4} />
                )}
              </button>
            </div>
            {aiStatus?.chat && (
              <div className="px-2 font-mono text-[10px] text-ink-4">
                {aiStatus.chat.dailyLimit
                  ? `${aiStatus.chat.provider} · ${aiStatus.chat.requestsToday}/${aiStatus.chat.dailyLimit} today`
                  : `${aiStatus.chat.provider} · ${aiStatus.chat.requestsToday} today`}
              </div>
            )}
          </div>
        }
      >
        {hasValidAttached && (
          <div
            data-testid="ask-attached-context"
            className="shrink-0 border-b border-rule/70 bg-paper px-4 py-2.5"
          >
            <div className="flex items-center gap-2 rounded-xl border border-accent/35 bg-accent-tint/75 px-3 py-1.5">
              {attached?.kind === "note" ? (
                <FileText size={13} className="shrink-0 text-accent-2" />
              ) : isVideoClip ? (
                <Play
                  size={12}
                  className="shrink-0 fill-current text-accent-2"
                />
              ) : (
                <Highlighter size={13} className="shrink-0 text-accent-2" />
              )}
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                {attachedTitle}
              </span>
              <button
                type="button"
                data-testid="ask-detach-context"
                onClick={() => setAttached(null)}
                aria-label="Remove attached context"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-3 active:bg-paper"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {!localAiActive && aiConfig && !aiConfig.hasKey && (
          <div className="mx-4 mt-4 flex items-center justify-between gap-2 rounded-2xl border border-rule bg-paper px-4 py-3 text-[13px] text-ink-3">
            <span>Add a free AI API key in Settings.</span>
            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                openSettings("ai");
              }}
              className="shrink-0 rounded-full bg-ink px-3 py-1.5 text-[12.5px] font-semibold text-paper"
            >
              Configure
            </button>
          </div>
        )}

        <div className="flex-1 px-4 py-4">
          {messages.length === 0 && !loading ? (
            <div className="space-y-4 pt-4">
              <div className="space-y-1 text-center">
                <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-tint text-accent-2">
                  <Sparkles size={22} />
                </div>
                <p className="m-0 font-display text-[19px] font-medium text-ink">
                  {hasValidAttached
                    ? `Ask about this ${attachedLabel.toLowerCase()}`
                    : "Ask Your Library"}
                </p>
                <p className="m-0 text-[13.5px] text-ink-4">
                  {hasValidAttached
                    ? "Attached above as focused context."
                    : "Synthesize highlights, notes, and ideas instantly."}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2">
                {quickPrompts.map(({ icon: Icon, label, prompt: q }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => void runPrompt(q)}
                    className="ios-chrome flex min-h-[48px] items-center gap-3 rounded-[14px] border border-rule/70 bg-[var(--ios-grouped-card)] px-4 py-3 text-left active:scale-[0.98]"
                  >
                    <Icon size={16} className="shrink-0 text-accent-2" />
                    <span className="text-[14.5px] font-medium text-ink">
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
                      <div className="max-w-[84%] rounded-[18px] rounded-br-[4px] bg-ink px-4 py-2.5 text-[15px] leading-relaxed text-paper">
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
                    className="space-y-3 rounded-[18px] rounded-bl-[4px] border border-rule/70 bg-[var(--ios-grouped-card)] px-4 py-3.5"
                  >
                    <SimpleMarkdown
                      content={message.content}
                      className="text-[15px]"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ios-hairline)] pt-2.5">
                      <span className="font-mono text-[10px] text-ink-4">
                        {[message.contextNote, message.model]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopy(message)}
                          className="inline-flex min-h-[30px] items-center gap-1 rounded-full border border-rule bg-paper-2 px-3 text-[12px] font-medium text-ink-2"
                        >
                          {copiedId === message.id ? (
                            <Check size={12} />
                          ) : (
                            <Copy size={12} />
                          )}
                          {copiedId === message.id ? "Copied" : "Copy"}
                        </button>
                        <button
                          type="button"
                          disabled={savingId === message.id}
                          onClick={() => void handleSaveAsNote(message, index)}
                          className="inline-flex min-h-[30px] items-center gap-1 rounded-full bg-ink px-3 text-[12px] font-semibold text-paper disabled:opacity-45"
                        >
                          <FilePlus2 size={12} />
                          {savingId === message.id ? "Saving…" : "Save"}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {loading && (
                <div className="flex items-center gap-2 rounded-[16px] border border-rule/70 bg-[var(--ios-grouped-card)] px-4 py-3 text-[14px] text-ink-3">
                  <Loader2 size={15} className="animate-spin text-accent" />
                  Thinking…
                </div>
              )}
              <div ref={threadEndRef} />
            </div>
          )}
        </div>
      </IosSheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden bg-paper p-0 font-ui sm:max-w-[720px]"
      >
        {/* Clean header */}
        <DialogHeader className="shrink-0 border-b border-rule px-5 py-4">
          <div className="flex items-center justify-between gap-2 pr-7">
            <DialogTitle className="flex items-center gap-2 font-display text-[19px] font-medium text-ink">
              <Sparkles size={15} className="text-accent-2" />
              Ask Marginalia
            </DialogTitle>
            <div className="flex items-center gap-1.5">
              {desktop && localAiPrefs.model.trim().length > 0 && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    const next = saveLocalAiPrefs({
                      enabled: !localAiPrefs.enabled,
                    });
                    setLocalAiPrefs(next);
                  }}
                  title={
                    localAiActive
                      ? `Using local model (${localAiPrefs.model}) — click to switch to cloud AI`
                      : `Switch to local model (${localAiPrefs.model})`
                  }
                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 font-mono text-[10px] outline-none transition-colors disabled:opacity-50 ${
                    localAiActive
                      ? "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                      : "border-rule bg-paper-2 text-ink-3 hover:border-ink-4 hover:text-ink"
                  }`}
                >
                  <Cpu size={10} />
                  {localAiActive ? `Local · ${localAiPrefs.model}` : "Cloud"}
                </button>
              )}
              {messages.length > 0 && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleNewChat}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-rule bg-paper-2 px-2.5 font-mono text-[10px] text-ink-3 outline-none transition-colors hover:border-ink-4 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4 disabled:opacity-50"
                >
                  <RotateCcw size={10} />
                  New chat
                </button>
              )}
            </div>
          </div>
        </DialogHeader>

        {/* Auto-attached context chip (removable with ×) */}
        {hasValidAttached && (
          <div
            data-testid="ask-attached-context"
            className="flex shrink-0 items-center gap-2 border-b border-rule bg-paper-2/70 px-5 py-2"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-accent/35 bg-accent-tint/75 py-1 pl-2.5 pr-1.5">
              {attached?.kind === "note" ? (
                <FileText size={11} className="shrink-0 text-accent-2" />
              ) : isVideoClip ? (
                <Play
                  size={10}
                  className="shrink-0 fill-current text-accent-2"
                />
              ) : (
                <Highlighter size={11} className="shrink-0 text-accent-2" />
              )}
              <span className="shrink-0 font-mono text-[9.5px] font-semibold uppercase tracking-[0.06em] text-accent-2">
                {attachedLabel}
              </span>
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">
                {attachedTitle}
              </span>
              <span className="hidden shrink-0 font-mono text-[9.5px] text-ink-3 sm:inline">
                {attachedHint}
              </span>
              <button
                type="button"
                data-testid="ask-detach-context"
                onClick={() => setAttached(null)}
                title="Remove attached context"
                aria-label="Remove attached context"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-ink-3 outline-none transition-colors hover:bg-paper hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink-4"
              >
                <X size={11} />
              </button>
            </div>
          </div>
        )}

        {!localAiActive && aiConfig && !aiConfig.hasKey && (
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
                openSettings("ai");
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
                  {hasValidAttached
                    ? `Focused on this ${attachedLabel.toLowerCase()}. Ask anything about it.`
                    : "Ask about your notes, highlights, Inbox — or anything in general."}
                </p>
                <p className="text-[11px] text-ink-4">
                  {hasValidAttached
                    ? attached?.kind === "note"
                      ? "The full note is attached as context. Remove it above to ask across your library."
                      : isVideoClip
                        ? "Prioritizing the video title & clip transcript. Remove above to ask across your library."
                        : "Prioritizing the highlight & title with the source page as background."
                    : "Just say what you need and Marginalia will use the right context automatically."}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {quickPrompts.map(({ icon: Icon, label, prompt: q }) => (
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
                        {[message.contextNote, message.model]
                          .filter(Boolean)
                          .join(" · ")}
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
                  {hasValidAttached
                    ? attached?.kind === "highlight" && !isVideoClip
                      ? "Reading highlight & source page…"
                      : "Thinking…"
                    : "Thinking…"}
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
                hasValidAttached
                  ? `Ask about this ${attachedLabel.toLowerCase()}…`
                  : messages.length > 0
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
              className="h-8 w-8 shrink-0 rounded-lg p-0"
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
              {localAiActive
                ? `Local (${localAiPrefs.provider}) · ${localAiPrefs.model} · 100% offline`
                : aiStatus?.chat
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
