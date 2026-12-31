import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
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
    const existing = await ctx.db
      .query("aiUsage")
      .withIndex("by_user_bucket", (q) =>
        q.eq("userId", args.userId).eq("bucket", args.bucket),
      )
      .unique();

    const sameDay =
      existing &&
      existing.dayKey === dayKey &&
      existing.provider === args.provider;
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

export const getStatusForUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const dayKey = currentDayKey();
    const [chatRow, embRow, settings, highlights, notes, embDocs] =
      await Promise.all([
        ctx.db
          .query("aiUsage")
          .withIndex("by_user_bucket", (q) =>
            q.eq("userId", userId).eq("bucket", "chat"),
          )
          .unique(),
        ctx.db
          .query("aiUsage")
          .withIndex("by_user_bucket", (q) =>
            q.eq("userId", userId).eq("bucket", "embeddings"),
          )
          .unique(),
        ctx.db
          .query("settings")
          .withIndex("by_user", (q) => q.eq("userId", userId))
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

    const hasGeminiKey = Boolean(settings?.geminiApiKey?.trim());
    const chatProvider = settings?.aiProvider ?? "gemini";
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
          ? "no_key"
          : rateLimitedRecently
            ? "rate_limited"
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
          chatRow &&
          chatRow.dayKey === dayKey &&
          chatRow.provider === chatProvider
            ? chatRow.requestsToday
            : 0,
        dailyLimit: chatLimit,
        lastErrorStatus:
          chatRow?.provider === chatProvider
            ? chatRow.lastErrorStatus
            : undefined,
        lastErrorMessage:
          chatRow?.provider === chatProvider
            ? chatRow.lastErrorMessage
            : undefined,
      },
    };
  },
});

export const getStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const dayKey = currentDayKey();
    const [chatRow, embRow, settings, highlights, notes, embDocs] =
      await Promise.all([
        ctx.db
          .query("aiUsage")
          .withIndex("by_user_bucket", (q) =>
            q.eq("userId", userId).eq("bucket", "chat"),
          )
          .unique(),
        ctx.db
          .query("aiUsage")
          .withIndex("by_user_bucket", (q) =>
            q.eq("userId", userId).eq("bucket", "embeddings"),
          )
          .unique(),
        ctx.db
          .query("settings")
          .withIndex("by_user", (q) => q.eq("userId", userId))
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

    const hasGeminiKey = Boolean(settings?.geminiApiKey?.trim());
    const chatProvider = settings?.aiProvider ?? "gemini";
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
          chatRow &&
          chatRow.dayKey === dayKey &&
          chatRow.provider === chatProvider
            ? chatRow.requestsToday
            : 0,
        dailyLimit: chatLimit,
        lastErrorStatus:
          chatRow?.provider === chatProvider
            ? chatRow.lastErrorStatus
            : undefined,
        lastErrorMessage:
          chatRow?.provider === chatProvider
            ? chatRow.lastErrorMessage
            : undefined,
      },
    };
  },
});
