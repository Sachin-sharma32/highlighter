import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  query,
  type QueryCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { getAuthUserId } from "@convex-dev/auth/server";

export const EMBEDDING_DAILY_REFERENCE_LIMIT = 1000;

export const CHAT_DAILY_REFERENCE_LIMITS: Record<string, number | null> = {
  openrouter: 50,
  groq: 1000,
  gemini: 250,
  openai: null,
  anthropic: null,
  custom: null,
};

function currentDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export const recordUsage = internalMutation({
  args: {
    userId: v.id("users"),
    bucket: v.union(v.literal("chat"), v.literal("embeddings")),
    provider: v.string(),
    ok: v.boolean(),
    errorStatus: v.optional(v.number()),
    errorMessage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const dayKey = currentDayKey();
    const now = Date.now();
    // Track usage independently per (userId, bucket, provider) so switching
    // between AI providers never overwrites or resets another provider's count.
    const existing = await ctx.db
      .query("aiUsage")
      .withIndex("by_user_bucket_provider", (q) =>
        q
          .eq("userId", args.userId)
          .eq("bucket", args.bucket)
          .eq("provider", args.provider),
      )
      .first();

    const sameDay = existing && existing.dayKey === dayKey;
    const requestsToday = sameDay ? existing.requestsToday + 1 : 1;

    const patch = {
      provider: args.provider,
      dayKey,
      requestsToday,
      lastRequestAt: now,
      ...(args.ok
        ? {
            lastSuccessAt: now,
            lastErrorStatus: undefined,
            lastErrorMessage: undefined,
            lastErrorAt: undefined,
          }
        : {
            lastErrorStatus: args.errorStatus,
            lastErrorMessage: args.errorMessage?.slice(0, 220),
            lastErrorAt: now,
          }),
    };

    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("aiUsage", {
        userId: args.userId,
        bucket: args.bucket,
        ...patch,
      });
    }
  },
});

async function buildAiStatus(ctx: QueryCtx, userId: Id<"users">) {
  const dayKey = currentDayKey();
  const [settings, embRow, rawHighlights, rawNotes, embDocs] =
    await Promise.all([
      ctx.db
        .query("settings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db
        .query("aiUsage")
        .withIndex("by_user_bucket", (q) =>
          q.eq("userId", userId).eq("bucket", "embeddings"),
        )
        .first(),
      ctx.db
        .query("highlights")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
      ctx.db
        .query("notes")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
      ctx.db
        .query("embeddings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    ]);
  const highlights = rawHighlights.filter((h) => h.archivedAt === undefined);
  const notes = rawNotes.filter((n) => n.archivedAt === undefined);

  const chatProvider = settings?.aiProvider ?? "gemini";
  const chatRow = await ctx.db
    .query("aiUsage")
    .withIndex("by_user_bucket_provider", (q) =>
      q.eq("userId", userId).eq("bucket", "chat").eq("provider", chatProvider),
    )
    .first();

  const hasGeminiKey = Boolean(settings?.geminiApiKey?.trim());
  const chatLimit = CHAT_DAILY_REFERENCE_LIMITS[chatProvider] ?? null;
  const textNotesCount = notes.filter(
    (n) => (n.type ?? "note") === "note",
  ).length;

  const rateLimitedRecently =
    embRow?.lastErrorStatus === 429 &&
    embRow.lastErrorAt !== undefined &&
    Date.now() - embRow.lastErrorAt < 10 * 60 * 1000;

  return {
    embeddings: {
      hasGeminiKey,
      active: hasGeminiKey && !rateLimitedRecently,
      fallbackReason: !hasGeminiKey
        ? ("no_key" as const)
        : rateLimitedRecently
          ? ("rate_limited" as const)
          : null,
      indexedCount: embDocs.length,
      totalItems: highlights.length + textNotesCount,
      requestsToday:
        embRow && embRow.dayKey === dayKey ? embRow.requestsToday : 0,
      dailyLimit: EMBEDDING_DAILY_REFERENCE_LIMIT,
      lastErrorStatus: embRow?.lastErrorStatus,
      lastErrorMessage: embRow?.lastErrorMessage,
      lastErrorAt: embRow?.lastErrorAt,
      lastSuccessAt: embRow?.lastSuccessAt,
    },
    chat: {
      provider: chatProvider,
      requestsToday:
        chatRow && chatRow.dayKey === dayKey ? chatRow.requestsToday : 0,
      dailyLimit: chatLimit,
      lastErrorStatus: chatRow?.lastErrorStatus,
      lastErrorMessage: chatRow?.lastErrorMessage,
    },
  };
}

export const getStatusForUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => buildAiStatus(ctx, userId),
});

export const getStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    return buildAiStatus(ctx, userId);
  },
});
