import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

function envVar(name: string): string | undefined {
  return (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env?.[name];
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
      "Cite sources inline using the highlight/note labels (e.g. [H1], [N2]) and article titles when referencing them.",
      "If the library doesn't contain enough information to answer, say so clearly instead of inventing facts.",
      "Respond in clear, structured Markdown.",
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

    if (provider === "openai") {
      const apiKey = config.openaiApiKey || envVar("OPENAI_API_KEY");
      const model = config.openaiModel || "gpt-4.1-mini";
      if (!apiKey) {
        throw appError(
          "INVALID_INPUT",
          "Add your OpenAI API key in Settings → AI & MCP (or use your ChatGPT subscription via MCP).",
        );
      }
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: userContent },
          ],
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw appError(
          "INVALID_INPUT",
          `OpenAI API returned ${res.status}: ${errText.slice(0, 200)}`,
        );
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const answer =
        data.choices?.[0]?.message?.content?.trim() || "No response generated.";
      return {
        answer,
        model,
        highlightsUsed: highlights.length,
        notesUsed: notes.length,
      };
    }

    if (provider === "anthropic") {
      const apiKey = config.anthropicApiKey || envVar("ANTHROPIC_API_KEY");
      const model = config.anthropicModel || "claude-sonnet-4-20250514";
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
          `Anthropic API returned ${res.status}: ${errText.slice(0, 200)}`,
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
    const model = config.geminiModel || "gemini-2.5-flash";
    if (!apiKey) {
      throw appError(
        "INVALID_INPUT",
        "Add your Gemini API key in Settings → AI & MCP (or use your Gemini subscription via MCP).",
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
        `Gemini API returned ${res.status}: ${errText.slice(0, 200)}`,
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
