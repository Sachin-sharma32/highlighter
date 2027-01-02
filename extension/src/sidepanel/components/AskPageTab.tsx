import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  NotebookPen,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import {
  buildCompanionQuickPrompt,
  type CompanionPromptKind,
} from "@/lib/companionContent";
import { DASHBOARD_URL } from "@/lib/dashboard";
import { friendlyErrorMessage } from "@/lib/errors";
import type { PageContextSnapshot } from "@/lib/messages";
import type { Highlight } from "../types";
import { MarkdownView } from "./MarkdownView";

let companionTurnSeq = 1;
function nextTurnId(prefix: "u" | "a"): string {
  return `${prefix}-${companionTurnSeq++}`;
}

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
}

interface AskPageTabProps {
  tabId: number | null;
  tabUrl: string;
  tabTitle: string;
  isYouTube: boolean;
  pageHighlights: Highlight[];
  onSendAnswerToNote: (text: string, heading: string) => Promise<void>;
}

const STARTERS: Array<{ kind: CompanionPromptKind; label: string }> = [
  { kind: "summarize", label: "Summarize" },
  { kind: "explain", label: "Explain simply" },
  { kind: "takeaways", label: "Key takeaways" },
  { kind: "flashcards", label: "3 Anki cards" },
];

export function AskPageTab({
  tabId,
  tabUrl,
  tabTitle,
  isYouTube,
  pageHighlights,
  onSendAnswerToNote,
}: AskPageTabProps) {
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [includePage, setIncludePage] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  const lastUrlRef = useRef(tabUrl);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (lastUrlRef.current !== tabUrl) {
      lastUrlRef.current = tabUrl;
      setMessages([]);
      setError("");
    }
  }, [tabUrl]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  async function readActivePageContext(): Promise<PageContextSnapshot | null> {
    if (!tabId || !includePage) return null;
    try {
      const res = await chrome.tabs.sendMessage(tabId, {
        type: "GET_PAGE_CONTEXT",
      });
      if (res?.ok && res.data) {
        return res.data as PageContextSnapshot;
      }
    } catch {
      /* restricted page (chrome://, PDF, etc.) */
    }
    return null;
  }

  async function sendPrompt(rawPrompt: string) {
    const prompt = rawPrompt.trim();
    if (!prompt || loading) return;
    setError("");
    const userTurn: ChatTurn = {
      id: nextTurnId("u"),
      role: "user",
      content: prompt,
    };
    const history = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    setMessages((prev) => [...prev, userTurn]);
    setInput("");
    setLoading(true);

    try {
      const pageCtx = await readActivePageContext();
      const res = await chrome.runtime.sendMessage({
        type: "ASK_PAGE",
        payload: {
          prompt,
          pageUrl: pageCtx?.url || tabUrl || undefined,
          pageTitle: pageCtx?.title || tabTitle || undefined,
          pageText: includePage ? pageCtx?.text : undefined,
          highlights: pageHighlights.map((h) => ({
            text: h.text,
            note: h.note,
          })),
          history,
        },
      });
      if (!res?.ok) {
        throw new Error(res?.error ?? "Could not reach Marginalia AI.");
      }
      const data = res.data as { answer: string; model?: string };
      setMessages((prev) => [
        ...prev,
        {
          id: nextTurnId("a"),
          role: "assistant",
          content: data.answer,
          model: data.model,
        },
      ]);
    } catch (err) {
      setError(
        friendlyErrorMessage(
          err,
          "Could not get an answer. Check your AI key in Settings → AI & MCP.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleCopy(turn: ChatTurn) {
    try {
      await navigator.clipboard.writeText(turn.content);
      setCopiedId(turn.id);
      window.setTimeout(
        () => setCopiedId((cur) => (cur === turn.id ? null : cur)),
        1200,
      );
    } catch {
      /* ignore */
    }
  }

  async function handleSaveToNote(turn: ChatTurn) {
    await onSendAnswerToNote(
      turn.content,
      `AI notes — ${tabTitle || tabUrl || "Current page"}`,
    );
    setSavedId(turn.id);
    window.setTimeout(
      () => setSavedId((cur) => (cur === turn.id ? null : cur)),
      1800,
    );
  }

  const missingKeyError = /api key|settings/i.test(error);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
      {/* Context strip */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rule bg-paper-2/70 px-3 py-2">
        <button
          type="button"
          onClick={() => setIncludePage((v) => !v)}
          className={`inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] transition-colors ${
            includePage
              ? "border-accent/35 bg-accent-tint text-accent-2"
              : "border-rule bg-paper text-ink-4"
          }`}
        >
          <Sparkles size={10} className="shrink-0" />
          <span className="truncate">
            {includePage
              ? `Page + ${pageHighlights.length} hl`
              : "Page context off"}
          </span>
        </button>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setError("");
            }}
            title="Clear conversation"
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 font-mono text-[10px] text-ink-4 hover:bg-paper-3 hover:text-ink"
          >
            <RotateCcw size={10} />
            Reset
          </button>
        )}
      </div>

      {/* Chat body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        {messages.length === 0 ? (
          <div className="space-y-4 pt-3">
            <div className="space-y-1 text-center">
              <div className="font-display text-[15px] font-medium text-ink">
                Ask about this {isYouTube ? "video" : "page"}
              </div>
              <p className="m-0 text-[11.5px] leading-relaxed text-ink-3">
                Reads the active tab alongside your highlights. Push any reply
                straight into your pinned note.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {STARTERS.map((s) => (
                <button
                  key={s.kind}
                  type="button"
                  data-testid={`companion-ai-${s.kind}`}
                  onClick={() =>
                    void sendPrompt(
                      buildCompanionQuickPrompt(s.kind, {
                        isYouTube,
                        hasHighlights: pageHighlights.length > 0,
                      }),
                    )
                  }
                  className="rounded-lg border border-rule bg-paper-2/60 px-2.5 py-2 text-left text-[11.5px] font-medium text-ink transition-colors hover:border-rule-2 hover:bg-paper-2"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((turn) => (
            <div
              key={turn.id}
              className={
                turn.role === "user"
                  ? "ml-6 rounded-xl rounded-br-sm bg-ink px-3 py-2 text-[12px] leading-snug text-paper"
                  : "space-y-2 rounded-xl border border-rule bg-paper-2/40 p-3"
              }
            >
              {turn.role === "user" ? (
                turn.content
              ) : (
                <>
                  <MarkdownView content={turn.content} />
                  <div className="flex items-center justify-between gap-2 border-t border-rule/70 pt-1.5">
                    <span className="truncate font-mono text-[9.5px] text-ink-4">
                      {turn.model || "Marginalia AI"}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleSaveToNote(turn)}
                        className={`inline-flex h-6 items-center gap-1 rounded border px-1.5 font-mono text-[9.5px] font-medium transition-colors ${
                          savedId === turn.id
                            ? "border-accent bg-accent-tint text-accent-2"
                            : "border-rule bg-paper text-ink-2 hover:bg-paper-2"
                        }`}
                      >
                        {savedId === turn.id ? (
                          <Check size={9} />
                        ) : (
                          <NotebookPen size={9} />
                        )}
                        {savedId === turn.id ? "Added" : "→ Note"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(turn)}
                        title="Copy answer"
                        className="flex h-6 w-6 items-center justify-center rounded text-ink-4 hover:bg-paper-2 hover:text-ink"
                      >
                        {copiedId === turn.id ? (
                          <Check size={10} className="text-accent-2" />
                        ) : (
                          <Copy size={10} />
                        )}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          ))
        )}

        {loading && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-rule bg-paper-2/40 px-3 py-2 text-[11.5px] text-ink-3">
            <Loader2 size={12} className="animate-spin text-accent-2" />
            Reading this {isYouTube ? "video" : "page"}…
          </div>
        )}

        {error && (
          <div className="space-y-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
            <p className="m-0">{error}</p>
            {missingKeyError && (
              <a
                href={DASHBOARD_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium underline"
              >
                Open Dashboard Settings <ExternalLink size={10} />
              </a>
            )}
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendPrompt(input);
        }}
        className="flex shrink-0 items-end gap-1.5 border-t border-rule bg-paper-2/60 p-2.5"
      >
        <Textarea
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void sendPrompt(input);
            }
          }}
          placeholder={`Ask about this ${isYouTube ? "video" : "page"}…`}
          className="max-h-24 min-h-[34px] flex-1 resize-none bg-paper py-2 text-xs leading-snug"
        />
        <button
          type="submit"
          disabled={!input.trim() || loading}
          aria-label="Send prompt"
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg bg-ink text-paper transition-colors hover:bg-ink-2 disabled:opacity-40"
        >
          <ArrowUp size={14} />
        </button>
      </form>
    </div>
  );
}
