import { v } from "convex/values";
import { action, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";
import { noteContentToText } from "./noteFormat";
import { fetchWebPageText, formatClipTimestamp } from "./aiContext";
import {
  DEFAULT_ANTHROPIC_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GROQ_MODEL,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENROUTER_MODEL,
} from "./settings";

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

const MAX_HISTORY_MESSAGES = 12;

function envVar(name: string): string | undefined {
  return (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env?.[name];
}

function formatApiError(
  providerLabel: string,
  status: number,
  body: string,
): string {
  if (status === 429) {
    return `${providerLabel} rate limit reached (429). Wait a moment or try another free model/provider in Settings → AI & MCP.`;
  }
  if (status === 401 || status === 403) {
    return `${providerLabel} rejected the API key (${status}). Check your key in Settings → AI & MCP.`;
  }
  return `${providerLabel} API returned ${status}: ${body.slice(0, 220)}`;
}

async function callOpenAiCompatible(opts: {
  url: string;
  apiKey?: string | null;
  model: string;
  systemInstruction: string;
  messages: ChatMessage[];
  providerLabel: string;
  temperature?: number;
  extraHeaders?: Record<string, string>;
}): Promise<
  | { ok: true; answer: string; resolvedModel: string }
  | { ok: false; status: number; message: string }
> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts.extraHeaders ?? {}),
  };
  if (opts.apiKey) {
    headers.Authorization = `Bearer ${opts.apiKey}`;
  }

  const res = await fetch(opts.url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: opts.model,
      temperature: opts.temperature ?? 0.3,
      messages: [
        { role: "system", content: opts.systemInstruction },
        ...opts.messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    return {
      ok: false,
      status: res.status,
      message: formatApiError(opts.providerLabel, res.status, errText),
    };
  }

  const data = (await res.json()) as {
    model?: string;
    choices?: Array<{
      message?: { content?: string | Array<{ type?: string; text?: string }> };
    }>;
  };
  const rawContent = data.choices?.[0]?.message?.content;
  const answer =
    typeof rawContent === "string"
      ? rawContent.trim()
      : Array.isArray(rawContent)
        ? rawContent
            .map((part) => part.text ?? "")
            .join("")
            .trim()
        : "";

  return {
    ok: true,
    answer: answer || "No response generated.",
    resolvedModel: data.model || opts.model,
  };
}

export async function runAiChat(opts: {
  ctx: ActionCtx;
  userId: Id<"users">;
  systemInstruction: string;
  messages: ChatMessage[];
  temperature?: number;
}): Promise<{ answer: string; model: string }> {
  const { ctx, userId, systemInstruction, messages, temperature = 0.3 } = opts;

  const config = await ctx.runQuery(internal.settings.getAiConfigForUser, {
    userId,
  });
  const provider = config.provider;

  const record = (ok: boolean, status?: number, message?: string) =>
    ctx.runMutation(internal.aiUsage.recordUsage, {
      userId,
      bucket: "chat",
      provider,
      ok,
      errorStatus: status,
      errorMessage: message,
    });

  if (
    provider === "openrouter" ||
    provider === "groq" ||
    provider === "openai" ||
    provider === "custom"
  ) {
    let url: string;
    let apiKey: string | null | undefined;
    let model: string;
    let providerLabel: string;
    let extraHeaders: Record<string, string> | undefined;

    if (provider === "openrouter") {
      apiKey = config.openrouterApiKey || envVar("OPENROUTER_API_KEY");
      model = config.openrouterModel || DEFAULT_OPENROUTER_MODEL;
      url = "https://openrouter.ai/api/v1/chat/completions";
      providerLabel = "OpenRouter";
      extraHeaders = {
        "HTTP-Referer": "https://highlighter-web-gdqs.vercel.app",
        "X-Title": "Marginalia",
      };
      if (!apiKey) {
        throw appError(
          "INVALID_INPUT",
          "Add your free OpenRouter API key in Settings → AI & MCP (openrouter.ai/keys).",
        );
      }
    } else if (provider === "groq") {
      apiKey = config.groqApiKey || envVar("GROQ_API_KEY");
      model = config.groqModel || DEFAULT_GROQ_MODEL;
      url = "https://api.groq.com/openai/v1/chat/completions";
      providerLabel = "Groq";
      if (!apiKey) {
        throw appError(
          "INVALID_INPUT",
          "Add your free Groq API key in Settings → AI & MCP (console.groq.com/keys).",
        );
      }
    } else if (provider === "openai") {
      apiKey = config.openaiApiKey || envVar("OPENAI_API_KEY");
      model = config.openaiModel || DEFAULT_OPENAI_MODEL;
      url = "https://api.openai.com/v1/chat/completions";
      providerLabel = "OpenAI";
      if (!apiKey) {
        throw appError(
          "INVALID_INPUT",
          "Add your OpenAI API key in Settings → AI & MCP (or use your ChatGPT subscription via MCP).",
        );
      }
    } else {
      const baseUrl = config.customAiBaseUrl?.trim().replace(/\/+$/, "");
      model = config.customAiModel?.trim() || "";
      apiKey = config.customAiApiKey;
      providerLabel = "Custom AI";
      if (!baseUrl || !model) {
        throw appError(
          "INVALID_INPUT",
          "Enter a Base URL and Model ID for your Custom OpenAI-compatible provider in Settings → AI & MCP.",
        );
      }
      url = baseUrl.endsWith("/chat/completions")
        ? baseUrl
        : `${baseUrl}/chat/completions`;
    }

    const result = await callOpenAiCompatible({
      url,
      apiKey,
      model,
      systemInstruction,
      messages,
      providerLabel,
      temperature,
      extraHeaders,
    });
    await record(
      result.ok,
      result.ok ? undefined : result.status,
      result.ok ? undefined : result.message,
    );
    if (!result.ok) {
      throw appError("INVALID_INPUT", result.message);
    }
    return {
      answer: result.answer,
      model: result.resolvedModel,
    };
  }

  if (provider === "anthropic") {
    const apiKey = config.anthropicApiKey || envVar("ANTHROPIC_API_KEY");
    const model = config.anthropicModel || DEFAULT_ANTHROPIC_MODEL;
    if (!apiKey) {
      throw appError(
        "INVALID_INPUT",
        "Add your Anthropic API key in Settings → AI & MCP (or use your Claude subscription via MCP).",
      );
    }
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        system: systemInstruction,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      const msg = formatApiError("Anthropic", res.status, errText);
      await record(false, res.status, msg);
      throw appError("INVALID_INPUT", msg);
    }
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    await record(true);
    const answer =
      data.content
        ?.filter((b) => b.type === "text")
        .map((b) => b.text ?? "")
        .join("")
        .trim() || "No response generated.";
    return { answer, model };
  }

  // Default: Google Gemini
  const apiKey = config.geminiApiKey || envVar("GEMINI_API_KEY");
  const model = config.geminiModel || DEFAULT_GEMINI_MODEL;
  if (!apiKey) {
    throw appError(
      "INVALID_INPUT",
      "Add your free Gemini API key in Settings → AI & MCP (aistudio.google.com/apikey), or switch to OpenRouter / Groq.",
    );
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      contents: messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      generationConfig: {
        temperature,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    const msg = formatApiError("Gemini", res.status, errText);
    await record(false, res.status, msg);
    throw appError("INVALID_INPUT", msg);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  await record(true);

  const answer =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim() || "No response generated.";

  return { answer, model };
}

export function normalizeHistory(
  history: ChatMessage[] | undefined,
): ChatMessage[] {
  if (!history?.length) return [];
  const trimmed = history
    .map((m) => ({ role: m.role, content: m.content.trim() }))
    .filter((m) => m.content.length > 0)
    .slice(-MAX_HISTORY_MESSAGES);

  // Ensure conversations always start with a user turn for strict providers
  // (such as Anthropic and Gemini).
  while (trimmed.length > 0 && trimmed[0].role !== "user") {
    trimmed.shift();
  }
  return trimmed;
}

export const askLibrary = action({
  args: {
    prompt: v.string(),
    scope: v.optional(
      v.union(
        v.literal("all"),
        v.literal("inbox"),
        v.literal("notes"),
        v.literal("collection"),
        v.literal("general"),
      ),
    ),
    collectionId: v.optional(v.id("collections")),
    focusNoteId: v.optional(v.id("notes")),
    focusHighlightId: v.optional(v.id("highlights")),
    history: v.optional(
      v.array(
        v.object({
          role: v.union(v.literal("user"), v.literal("assistant")),
          content: v.string(),
        }),
      ),
    ),
  },
  handler: async (
    ctx,
    {
      prompt,
      scope = "all",
      collectionId,
      focusNoteId,
      focusHighlightId,
      history,
    },
  ): Promise<{
    answer: string;
    model: string;
    highlightsUsed: number;
    notesUsed: number;
    contextNote?: string;
  }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again.",
      );
    }

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      throw appError("INVALID_INPUT", "Enter a question first.");
    }

    const priorTurns = normalizeHistory(history);

    // Focused context mode: the user currently has a note, highlight, or
    // YouTube video clip open and attached in Ask Marginalia.
    if (focusNoteId) {
      const focusedNote = await ctx.runQuery(internal.aiContext.getNoteForAi, {
        userId,
        id: focusNoteId,
      });

      if (focusedNote) {
        const systemInstruction = [
          "You are Marginalia AI, a sharp, concise, and helpful assistant.",
          "PRIMARY FOCUS: The user currently has the note below open. Base your answer primarily on THIS note.",
          "Only draw on general knowledge if the user asks a broader follow-up or asks for outside context.",
          "If a detail isn't in the note, say so clearly rather than inventing it.",
          "Respond in clean, well-spaced GitHub-Flavored Markdown with blank lines around headings, lists, blockquotes, tables (each row on its own line starting and ending with |), and code blocks. Prefer readable Unicode math (e.g. α, ≤, S_t) over raw LaTeX backslashes.",
          "",
          "# PRIMARY FOCUS — Currently Open Note",
          `Title: ${focusedNote.title}`,
          "",
          focusedNote.text || "(empty note)",
        ].join("\n");

        const result = await runAiChat({
          ctx,
          userId,
          systemInstruction,
          messages: [...priorTurns, { role: "user", content: trimmedPrompt }],
          temperature: 0.3,
        });

        return {
          answer: result.answer,
          model: result.model,
          highlightsUsed: 0,
          notesUsed: 1,
          contextNote: "Full note",
        };
      }
    }

    if (focusHighlightId) {
      const focused = await ctx.runQuery(internal.aiContext.getHighlightForAi, {
        userId,
        id: focusHighlightId,
      });

      if (focused) {
        const isVideo = focused.sourceType === "youtube";

        if (isVideo) {
          const clipWindow = `${formatClipTimestamp(focused.clipStart)}–${formatClipTimestamp(focused.clipEnd)}`;
          const siblingClipsBlock = focused.siblings.length
            ? focused.siblings
                .map((s, i) => {
                  const range = `${formatClipTimestamp(s.clipStart)}–${formatClipTimestamp(s.clipEnd)}`;
                  return `[Clip ${i + 1}] ${range}${s.note ? `\nAnnotation: ${s.note}` : ""}${
                    s.transcript ? `\nTranscript: ${s.transcript}` : ""
                  }`;
                })
                .join("\n\n")
            : "";

          const systemInstruction = [
            "You are Marginalia AI, a sharp, concise, and helpful assistant.",
            "PRIMARY FOCUS: Put the MOST weight on the selected YouTube video clip's TITLE, TIMESTAMPED RANGE, TRANSCRIPT, and user annotation below.",
            "Other saved clips from the same video (if present) are supporting context.",
            focused.transcript
              ? "Answer accurately using the clip transcript and metadata."
              : "No transcript is saved for this clip — rely only on the video title, metadata, and user annotation, and clearly note if the user asks for exact spoken words.",
            "Respond in clean, well-spaced GitHub-Flavored Markdown with blank lines around headings, lists, blockquotes, tables (each row on its own line starting and ending with |), and code blocks. Prefer readable Unicode math (e.g. α, ≤, S_t) over raw LaTeX backslashes.",
            "",
            "# PRIMARY FOCUS — YouTube Video Clip",
            `Video Title: ${focused.title}`,
            focused.youtubeChannelTitle
              ? `Channel: ${focused.youtubeChannelTitle}`
              : "",
            `Clip Window: ${clipWindow}`,
            `URL: ${focused.url}`,
            focused.tags.length ? `Tags: ${focused.tags.join(", ")}` : "",
            focused.note ? `User Annotation: ${focused.note}` : "",
            "",
            focused.transcript
              ? `## Clip Transcript\n${focused.transcript}`
              : "## Clip Transcript\n(No transcript saved for this clip.)",
            siblingClipsBlock
              ? `\n## Other Saved Clips From This Video (supporting context)\n${siblingClipsBlock}`
              : "",
          ]
            .filter((line) => line !== undefined)
            .join("\n");

          const result = await runAiChat({
            ctx,
            userId,
            systemInstruction,
            messages: [...priorTurns, { role: "user", content: trimmedPrompt }],
            temperature: 0.3,
          });

          return {
            answer: result.answer,
            model: result.model,
            highlightsUsed: 1 + focused.siblings.length,
            notesUsed: 0,
            contextNote: focused.transcript
              ? "Clip + transcript"
              : "Clip metadata (no transcript)",
          };
        }

        // Web highlight: attach full page text as supporting background while
        // keeping primary emphasis on the highlight title and quote.
        const pageText = await fetchWebPageText(focused.url);
        const surroundingSnippet =
          focused.textContext ||
          [focused.anchorPrefix, focused.text, focused.anchorSuffix]
            .filter(Boolean)
            .join(" ");

        const siblingBlock = focused.siblings.length
          ? focused.siblings
              .map(
                (s, i) =>
                  `[S${i + 1}] "${s.text}"${s.note ? ` (Annotation: ${s.note})` : ""}`,
              )
              .join("\n")
          : "";

        const systemInstruction = [
          "You are Marginalia AI, a sharp, concise, and helpful assistant.",
          "PRIMARY FOCUS: Put the MOST focus and weight on the selected HIGHLIGHT and its TITLE (plus the user's annotation and tags) below.",
          "The full webpage text (if available) and sibling highlights are SUPPORTING BACKGROUND ONLY — use them to clarify context and answer follow-ups accurately, but do NOT treat the entire article as the main subject unless the user explicitly asks about the whole page.",
          "Respond in clean, well-spaced GitHub-Flavored Markdown with blank lines around headings, lists, blockquotes, tables (each row on its own line starting and ending with |), and code blocks. Prefer readable Unicode math (e.g. α, ≤, S_t) over raw LaTeX backslashes.",
          "",
          "# PRIMARY FOCUS — Selected Highlight",
          `Title: ${focused.title}`,
          focused.author ? `Author: ${focused.author}` : "",
          `URL: ${focused.url}`,
          `Highlighted Quote: "${focused.text}"`,
          surroundingSnippet && surroundingSnippet !== focused.text
            ? `Nearby Context: ${surroundingSnippet}`
            : "",
          focused.note ? `User Annotation: ${focused.note}` : "",
          focused.tags.length ? `Tags: ${focused.tags.join(", ")}` : "",
          siblingBlock
            ? `\n## Other Highlights From This Same Page (supporting context)\n${siblingBlock}`
            : "",
          pageText
            ? `\n## Full Webpage Text (supporting background only — keep primary focus on the highlight & title above)\n${pageText}`
            : "\n## Full Webpage Text\n(Could not fetch the source page live; using the saved highlight and nearby context.)",
        ]
          .filter(Boolean)
          .join("\n");

        const result = await runAiChat({
          ctx,
          userId,
          systemInstruction,
          messages: [...priorTurns, { role: "user", content: trimmedPrompt }],
          temperature: 0.3,
        });

        return {
          answer: result.answer,
          model: result.model,
          highlightsUsed: 1 + focused.siblings.length,
          notesUsed: 0,
          contextNote: pageText ? "Highlight + webpage" : "Highlight + snippet",
        };
      }
    }

    // General mode bypasses the user's saved library completely.
    if (scope === "general") {
      const systemInstruction = [
        "You are Marginalia AI, a helpful, concise, and knowledgeable general assistant.",
        "Answer the user's question directly using your general knowledge. Do NOT assume access to the user's private notes or highlights.",
        "Respond in clean, well-spaced GitHub-Flavored Markdown with blank lines around headings, lists, blockquotes, tables (each row on its own line starting and ending with |), and code blocks. Prefer readable Unicode math (e.g. α, ≤, S_t) over raw LaTeX backslashes.",
      ].join(" ");

      const result = await runAiChat({
        ctx,
        userId,
        systemInstruction,
        messages: [...priorTurns, { role: "user", content: trimmedPrompt }],
        temperature: 0.5,
      });

      return {
        answer: result.answer,
        model: result.model,
        highlightsUsed: 0,
        notesUsed: 0,
      };
    }

    const highlights =
      scope === "notes" || (scope === "collection" && !collectionId)
        ? []
        : await ctx.runQuery(internal.mcpInternal.listHighlights, {
            userId,
            collectionId: scope === "collection" ? collectionId : undefined,
            onlyUncollected: scope === "inbox",
            limit: 60,
          });

    const notes =
      scope === "collection" && !collectionId
        ? []
        : await ctx.runQuery(internal.mcpInternal.listNotes, {
            userId,
            collectionId: scope === "collection" ? collectionId : undefined,
            limit: 25,
          });

    const highlightsBlock = highlights
      .map(
        (h, i) =>
          `[H${i + 1}]${h.collectionId ? "" : " [Inbox]"} "${h.text}"\nSource: ${h.title} (${h.url})${
            h.note ? `\nAnnotation: ${h.note}` : ""
          }${h.tags.length ? `\nTags: ${h.tags.join(", ")}` : ""}`,
      )
      .join("\n\n");

    const textNotes = notes.filter((n) => n.type === "note" && n.preview);
    const notesBlock = textNotes
      .map((n, i) => `[N${i + 1}] ${n.title}\n${n.preview}`)
      .join("\n\n");

    const contextHeader = [
      highlightsBlock
        ? `## Highlights (${highlights.length})\n${highlightsBlock}`
        : "## Highlights\n(none)",
      notesBlock ? `## Notes\n${notesBlock}` : "## Notes\n(none)",
    ].join("\n\n");

    const systemInstruction = [
      "You are Marginalia AI, a sharp, concise, and helpful assistant with access to the user's saved highlights and notes below.",
      "Infer what the user wants naturally from their message:",
      "- If they ask about their highlights, notes, inbox (items tagged [Inbox]), or saved library, answer using ONLY the matching items below and cite them cleanly at the end of bullets/sentences using [H1] or [N2] labels (never put citation labels inside headings).",
      "- If they ask specifically about only notes, only highlights, or only inbox items, focus strictly on that subset.",
      "- If they ask a general-knowledge question unrelated to their saved library (or explicitly ask you not to look at their notes/highlights), answer directly from your general knowledge without forcing irrelevant library citations.",
      "- If they ask about their library and there isn't enough saved material to answer, say so clearly instead of inventing facts.",
      "Respond in clean, well-spaced GitHub-Flavored Markdown with blank lines around headings, lists, blockquotes, tables (each row on its own line starting and ending with |), and code blocks. Prefer readable Unicode math (e.g. α, ≤, S_t) over raw LaTeX backslashes.",
      "",
      "# Saved Library Context",
      contextHeader,
    ].join("\n");

    const result = await runAiChat({
      ctx,
      userId,
      systemInstruction,
      messages: [...priorTurns, { role: "user", content: trimmedPrompt }],
      temperature: 0.3,
    });

    return {
      answer: result.answer,
      model: result.model,
      highlightsUsed: highlights.length,
      notesUsed: textNotes.length,
    };
  },
});

export const summarizeNote = action({
  args: {
    noteId: v.optional(v.id("notes")),
    title: v.string(),
    content: v.string(),
    mode: v.optional(v.union(v.literal("summary"), v.literal("layman"))),
  },
  handler: async (
    ctx,
    { noteId, title, content, mode = "summary" },
  ): Promise<{
    summary: string;
    model: string;
  }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again.",
      );
    }

    const plainText = noteContentToText(content, "note").trim();
    const cleanTitle = title.trim();
    if (
      !plainText &&
      (!cleanTitle || cleanTitle.toLowerCase() === "untitled note")
    ) {
      throw appError(
        "INVALID_INPUT",
        "This note doesn’t have enough text to process yet.",
      );
    }

    const systemInstruction =
      mode === "layman"
        ? [
            "You are Marginalia AI explaining a note in plain, everyday language (layman's terms).",
            "Explain as if talking to a curious, smart friend with zero background in the topic.",
            "Avoid jargon — if a technical term is essential, explain it in a few plain words. Use a simple analogy only when it genuinely clarifies things.",
            "Keep it crisp and easy to scan (aim for ~120–220 words max). Do NOT invent facts.",
            "Use clean GitHub-Flavored Markdown with this exact structure:",
            "## In Plain English",
            "(2–3 short, simple sentences on what this is really saying and why it matters)",
            "",
            "## Simple Breakdown",
            "(3–5 short bullet points — plain words, everyday analogies where helpful)",
            "",
            "## Bottom Line",
            "(1 punchy takeaway sentence)",
          ].join("\n")
        : [
            "You are Marginalia AI writing a SHORT executive summary of a note so the reader does NOT have to read the whole note.",
            "Be ruthlessly concise — aim for roughly 15–25% of the note's length (never rewrite or mirror the entire note).",
            "Keep only the single most important facts, numbers, decisions, or conclusions. Cut all examples, filler, repetition, and verbose explanations.",
            "If the entire summary exceeds ~150–180 words for a normal note, shorten it further.",
            "Do NOT invent facts.",
            "Use clean GitHub-Flavored Markdown with this exact structure:",
            "## TL;DR",
            "(1–2 crisp sentences max, ≤ 35 words)",
            "",
            "## Key Points",
            "(3–6 tight bullet points max, each ≤ 18 words — core details only)",
            "",
            "## Next Steps",
            "(ONLY if the note has concrete action items — max 3 short bullets)",
          ].join("\n");

    const userContent = [
      cleanTitle ? `# ${cleanTitle}` : "",
      plainText || "(empty body)",
    ]
      .filter(Boolean)
      .join("\n\n");

    const result = await runAiChat({
      ctx,
      userId,
      systemInstruction,
      messages: [{ role: "user", content: userContent }],
      temperature: mode === "layman" ? 0.35 : 0.2,
    });

    if (noteId) {
      await ctx.runMutation(internal.notes.saveAiInsight, {
        userId,
        id: noteId,
        mode,
        text: result.answer,
        model: result.model,
      });
    }

    return {
      summary: result.answer,
      model: result.model,
    };
  },
});
