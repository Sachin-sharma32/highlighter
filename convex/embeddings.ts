import { v } from "convex/values";
import { action, internalAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import type { Id } from "./_generated/dataModel";
import { EMBEDDING_MODEL_TAG } from "./embeddingsDb";

const EMBEDDING_MODEL = "gemini-embedding-001";
const EMBEDDING_DIMS = 768;
// Calibrated against live gemini-embedding-001 clean-text scores (no taskType):
// unrelated cross-topic pairs sit at ~0.43–0.48 while true matches start ~0.56+.
const MIN_SEMANTIC_SCORE = 0.56;

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

async function fetchGeminiEmbedding(
  apiKey: string,
  text: string,
): Promise<
  | { ok: true; values: number[] }
  | { ok: false; status: number; message: string }
> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:embedContent?key=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: `models/${EMBEDDING_MODEL}`,
        content: { parts: [{ text }] },
        outputDimensionality: EMBEDDING_DIMS,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      return {
        ok: false,
        status: res.status,
        message: body.slice(0, 200),
      };
    }
    const json = (await res.json()) as {
      embedding?: { values?: number[] };
    };
    const values = json.embedding?.values;
    if (!Array.isArray(values) || values.length !== EMBEDDING_DIMS) {
      return {
        ok: false,
        status: 500,
        message: "Unexpected embedding dimension returned.",
      };
    }
    return { ok: true, values: l2Normalize(values) };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      message: err instanceof Error ? err.message : "Network error",
    };
  }
}

export const embedHighlight = internalAction({
  args: { id: v.id("highlights") },
  handler: async (ctx, { id }) => {
    const item = await ctx.runQuery(
      internal.embeddingsDb.getHighlightEmbedInput,
      { id },
    );
    if (!item || !item.text.trim()) return;
    if (
      item.existingHash === item.textHash &&
      item.existingModel === EMBEDDING_MODEL_TAG
    ) {
      return;
    }

    const config = await ctx.runQuery(internal.settings.getAiConfigForUser, {
      userId: item.userId,
    });
    if (!config.geminiApiKey) return;

    const result = await fetchGeminiEmbedding(config.geminiApiKey, item.text);
    await ctx.runMutation(internal.aiUsage.recordUsage, {
      userId: item.userId,
      bucket: "embeddings",
      provider: "gemini",
      ok: result.ok,
      errorStatus: result.ok ? undefined : result.status,
      errorMessage: result.ok ? undefined : result.message,
    });
    if (!result.ok) return;

    await ctx.runMutation(internal.embeddingsDb.upsertEmbedding, {
      userId: item.userId,
      itemType: "highlight",
      itemId: item.itemId,
      textHash: item.textHash,
      model: EMBEDDING_MODEL_TAG,
      embedding: result.values,
    });
  },
});

export const embedNote = internalAction({
  args: { id: v.id("notes") },
  handler: async (ctx, { id }) => {
    const item = await ctx.runQuery(internal.embeddingsDb.getNoteEmbedInput, {
      id,
    });
    if (!item || !item.text.trim()) return;
    if (
      item.existingHash === item.textHash &&
      item.existingModel === EMBEDDING_MODEL_TAG
    ) {
      return;
    }

    const config = await ctx.runQuery(internal.settings.getAiConfigForUser, {
      userId: item.userId,
    });
    if (!config.geminiApiKey) return;

    const result = await fetchGeminiEmbedding(config.geminiApiKey, item.text);
    await ctx.runMutation(internal.aiUsage.recordUsage, {
      userId: item.userId,
      bucket: "embeddings",
      provider: "gemini",
      ok: result.ok,
      errorStatus: result.ok ? undefined : result.status,
      errorMessage: result.ok ? undefined : result.message,
    });
    if (!result.ok) return;

    await ctx.runMutation(internal.embeddingsDb.upsertEmbedding, {
      userId: item.userId,
      itemType: "note",
      itemId: item.itemId,
      textHash: item.textHash,
      model: EMBEDDING_MODEL_TAG,
      embedding: result.values,
    });
  },
});

async function runBackfillForUser(
  ctx: ActionCtx,
  userId: Id<"users">,
  limit = 50,
): Promise<{ embedded: number; failed: number; rateLimited: boolean }> {
  await ctx.runMutation(internal.embeddingsDb.pruneOrphanEmbeddings, {
    userId,
  });

  const config = await ctx.runQuery(internal.settings.getAiConfigForUser, {
    userId,
  });
  if (!config.geminiApiKey) {
    return { embedded: 0, failed: 0, rateLimited: false };
  }

  const stale = await ctx.runQuery(internal.embeddingsDb.listStaleItems, {
    userId,
    limit,
  });
  let embedded = 0;
  let failed = 0;
  let rateLimited = false;

  for (const item of stale) {
    const result = await fetchGeminiEmbedding(config.geminiApiKey, item.text);
    await ctx.runMutation(internal.aiUsage.recordUsage, {
      userId,
      bucket: "embeddings",
      provider: "gemini",
      ok: result.ok,
      errorStatus: result.ok ? undefined : result.status,
      errorMessage: result.ok ? undefined : result.message,
    });
    if (!result.ok) {
      failed += 1;
      if (result.status === 429) {
        rateLimited = true;
        break; // Stop immediately so we don't hammer a rate-limited key
      }
      continue;
    }
    await ctx.runMutation(internal.embeddingsDb.upsertEmbedding, {
      userId,
      itemType: item.itemType,
      itemId: item.itemId,
      textHash: item.textHash,
      model: EMBEDDING_MODEL_TAG,
      embedding: result.values,
    });
    embedded += 1;
  }

  return { embedded, failed, rateLimited };
}

export const backfillForUser = action({
  args: {},
  handler: async (
    ctx,
  ): Promise<{ embedded: number; failed: number; rateLimited: boolean }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { embedded: 0, failed: 0, rateLimited: false };
    return await runBackfillForUser(ctx, userId, 60);
  },
});

export const cronBackfillAll = internalAction({
  args: {},
  handler: async (ctx) => {
    const users = await ctx.runQuery(
      internal.embeddingsDb.listUsersWithGeminiKey,
      {},
    );
    for (const userId of users) {
      await runBackfillForUser(ctx, userId, 50);
    }
  },
});

export const findRelatedSemantic = action({
  args: { id: v.id("highlights") },
  handler: async (
    ctx,
    { id },
  ): Promise<{
    mode: "semantic" | "fallback";
    fallbackReason: "no_key" | "rate_limited" | "unindexed" | null;
    highlights: Array<{
      _id: Id<"highlights">;
      title: string;
      text: string;
      url: string;
      color: string;
      collectionId?: Id<"collections">;
      createdAt: number;
      score: number;
      reason: string;
    }>;
    notes: Array<{
      _id: Id<"notes">;
      title: string;
      updatedAt: number;
      score: number;
      reason: string;
    }>;
  }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        mode: "fallback",
        fallbackReason: "no_key",
        highlights: [],
        notes: [],
      };
    }

    const config = await ctx.runQuery(internal.settings.getAiConfigForUser, {
      userId,
    });
    if (!config.geminiApiKey) {
      return {
        mode: "fallback",
        fallbackReason: "no_key",
        highlights: [],
        notes: [],
      };
    }

    let vector: number[] | null = null;
    const stored = await ctx.runQuery(
      internal.embeddingsDb.getExistingEmbedding,
      {
        userId,
        itemType: "highlight",
        itemId: id,
      },
    );
    if (stored && stored.model === EMBEDDING_MODEL_TAG) {
      vector = stored.embedding;
    } else {
      // Embed (or upgrade from v1) on-demand so newly saved highlights get v2
      // SEMANTIC_SIMILARITY matches immediately.
      const input = await ctx.runQuery(
        internal.embeddingsDb.getHighlightEmbedInput,
        { id },
      );
      if (input && input.userId === userId && input.text.trim()) {
        const res = await fetchGeminiEmbedding(config.geminiApiKey, input.text);
        await ctx.runMutation(internal.aiUsage.recordUsage, {
          userId,
          bucket: "embeddings",
          provider: "gemini",
          ok: res.ok,
          errorStatus: res.ok ? undefined : res.status,
          errorMessage: res.ok ? undefined : res.message,
        });
        if (!res.ok) {
          return {
            mode: "fallback",
            fallbackReason: res.status === 429 ? "rate_limited" : "unindexed",
            highlights: [],
            notes: [],
          };
        }
        vector = res.values;
        await ctx.runMutation(internal.embeddingsDb.upsertEmbedding, {
          userId,
          itemType: "highlight",
          itemId: id,
          textHash: input.textHash,
          model: EMBEDDING_MODEL_TAG,
          embedding: res.values,
        });
      }
    }

    if (!vector) {
      return {
        mode: "fallback",
        fallbackReason: "unindexed",
        highlights: [],
        notes: [],
      };
    }

    const results = await ctx.vectorSearch("embeddings", "by_embedding", {
      vector,
      limit: 40,
      filter: (q) => q.eq("userId", userId),
    });

    const filtered = results
      .filter((r) => r._score >= MIN_SEMANTIC_SCORE)
      .map((r) => ({ embeddingId: r._id, score: r._score }));

    const hydrated = await ctx.runQuery(
      internal.embeddingsDb.hydrateRelatedItems,
      {
        userId,
        excludeHighlightId: id,
        requiredModel: EMBEDDING_MODEL_TAG,
        matches: filtered,
      },
    );

    return {
      mode: "semantic",
      fallbackReason: null,
      highlights: hydrated.highlights,
      notes: hydrated.notes,
    };
  },
});
