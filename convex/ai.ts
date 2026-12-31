import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";
import {
  DEFAULT_ANTHROPIC_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GROQ_MODEL,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENROUTER_MODEL,
} from "./settings";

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
  userContent: string;
  providerLabel: string;
  extraHeaders?: Record<string, string>;
}): Promise<{ answer: string; resolvedModel: string }> {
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
      temperature: 0.3,
      messages: [
        { role: "system", content: opts.systemInstruction },
        { role: "user", content: opts.userContent },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw appError(
      "INVALID_INPUT",
      formatApiError(opts.providerLabel, res.status, errText),
    );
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
    answer: answer || "No response generated.",
    resolvedModel: data.model || opts.model,
  };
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
      ),
    ),
    collectionId: v.optional(v.id("collections")),
  },
  handler: async (
    ctx,
    { prompt, scope = "all", collectionId },
  ): Promise<{
    answer: string;
    model: string;
    highlightsUsed: number;
    notesUsed: number;
  }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again.",
      );
    }

    const config = await ctx.runQuery(internal.settings.getAiConfigForUser, {
      userId,
    });
    const provider = config.provider;

    const highlights =
      scope === "notes"
        ? []
        : await ctx.runQuery(internal.mcpInternal.listHighlights, {
            userId,
            collectionId: scope === "collection" ? collectionId : undefined,
            onlyUncollected: scope === "inbox",
            limit: 60,
          });

    const notes = await ctx.runQuery(internal.mcpInternal.listNotes, {
      userId,
      collectionId: scope === "collection" ? collectionId : undefined,
      limit: 25,
    });

    const highlightsBlock = highlights
      .map(
        (h, i) =>
          `[H${i + 1}] "${h.text}"\nSource: ${h.title} (${h.url})${
            h.note ? `\nAnnotation: ${h.note}` : ""
          }${h.tags.length ? `\nTags: ${h.tags.join(", ")}` : ""}`,
      )
      .join("\n\n");

    const notesBlock = notes
      .filter((n) => n.type === "note" && n.preview)
      .map((n, i) => `[N${i + 1}] ${n.title}\n${n.preview}`)
      .join("\n\n");

    const systemInstruction = [
      "You are Marginalia AI, a concise and thoughtful reading assistant grounded ONLY in the user's saved highlights and notes.",
      "Cite sources cleanly at the end of bullet points or sentences using [H1], [N2] style labels — do NOT put citation labels inside headings.",
      "If the library doesn't contain enough information to answer, say so clearly instead of inventing facts.",
      "Respond in clean, well-spaced GitHub-Flavored Markdown with blank lines around headings, lists, blockquotes, and tables.",
    ].join(" ");

    const userContent = [
      `## User Question\n${prompt.trim()}`,
      highlightsBlock
        ? `## Highlights (${highlights.length})\n${highlightsBlock}`
        : "## Highlights\n(none in this scope)",
      notesBlock ? `## Notes\n${notesBlock}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    if (provider === "openrouter") {
      const apiKey = config.openrouterApiKey || envVar("OPENROUTER_API_KEY");
      const model = config.openrouterModel || DEFAULT_OPENROUTER_MODEL;
      if (!apiKey) {
        throw appError(
          "INVALID_INPUT",
          "Add your free OpenRouter API key in Settings → AI & MCP (openrouter.ai/keys).",
        );
      }
      const { answer, resolvedModel } = await callOpenAiCompatible({
        url: "https://openrouter.ai/api/v1/chat/completions",
        apiKey,
        model,
        systemInstruction,
        userContent,
        providerLabel: "OpenRouter",
        extraHeaders: {
          "HTTP-Referer": "https://highlighter-web-gdqs.vercel.app",
          "X-Title": "Marginalia",
        },
      });
      return {
        answer,
        model: resolvedModel,
        highlightsUsed: highlights.length,
        notesUsed: notes.length,
      };
    }

    if (provider === "groq") {
      const apiKey = config.groqApiKey || envVar("GROQ_API_KEY");
      const model = config.groqModel || DEFAULT_GROQ_MODEL;
      if (!apiKey) {
        throw appError(
          "INVALID_INPUT",
          "Add your free Groq API key in Settings → AI & MCP (console.groq.com/keys).",
        );
      }
      const { answer, resolvedModel } = await callOpenAiCompatible({
        url: "https://api.groq.com/openai/v1/chat/completions",
        apiKey,
        model,
        systemInstruction,
        userContent,
        providerLabel: "Groq",
      });
      return {
        answer,
        model: resolvedModel,
        highlightsUsed: highlights.length,
        notesUsed: notes.length,
      };
    }

    if (provider === "openai") {
      const apiKey = config.openaiApiKey || envVar("OPENAI_API_KEY");
      const model = config.openaiModel || DEFAULT_OPENAI_MODEL;
      if (!apiKey) {
        throw appError(
          "INVALID_INPUT",
          "Add your OpenAI API key in Settings → AI & MCP (or use your ChatGPT subscription via MCP).",
        );
      }
      const { answer, resolvedModel } = await callOpenAiCompatible({
        url: "https://api.openai.com/v1/chat/completions",
        apiKey,
        model,
        systemInstruction,
        userContent,
        providerLabel: "OpenAI",
      });
      return {
        answer,
        model: resolvedModel,
        highlightsUsed: highlights.length,
        notesUsed: notes.length,
      };
    }

    if (provider === "custom") {
      const baseUrl = config.customAiBaseUrl?.trim().replace(/\/+$/, "");
      const model = config.customAiModel?.trim();
      if (!baseUrl || !model) {
        throw appError(
          "INVALID_INPUT",
          "Enter a Base URL and Model ID for your Custom OpenAI-compatible provider in Settings → AI & MCP.",
        );
      }
      const endpoint = baseUrl.endsWith("/chat/completions")
        ? baseUrl
        : `${baseUrl}/chat/completions`;
      const { answer, resolvedModel } = await callOpenAiCompatible({
        url: endpoint,
        apiKey: config.customAiApiKey,
        model,
        systemInstruction,
        userContent,
        providerLabel: "Custom AI",
      });
      return {
        answer,
        model: resolvedModel,
        highlightsUsed: highlights.length,
        notesUsed: notes.length,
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
          messages: [{ role: "user", content: userContent }],
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw appError(
          "INVALID_INPUT",
          formatApiError("Anthropic", res.status, errText),
        );
      }
      const data = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const answer =
        data.content
          ?.filter((b) => b.type === "text")
          .map((b) => b.text ?? "")
          .join("")
          .trim() || "No response generated.";
      return {
        answer,
        model,
        highlightsUsed: highlights.length,
        notesUsed: notes.length,
      };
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
        contents: [
          {
            role: "user",
            parts: [{ text: userContent }],
          },
        ],
        generationConfig: {
          temperature: 0.3,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw appError(
        "INVALID_INPUT",
        formatApiError("Gemini", res.status, errText),
      );
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const answer =
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("")
        .trim() || "No response generated.";

    return {
      answer,
      model,
      highlightsUsed: highlights.length,
      notesUsed: notes.length,
    };
  },
});
