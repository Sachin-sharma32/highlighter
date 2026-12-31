import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
export const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini";
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-20250514";

export type AiProvider = "gemini" | "openai" | "anthropic";

function maskKey(key: string): string {
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

export const getAiConfig = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    const geminiKey = settings?.geminiApiKey?.trim();
    const openaiKey = settings?.openaiApiKey?.trim();
    const anthropicKey = settings?.anthropicApiKey?.trim();
    const provider: AiProvider = settings?.aiProvider ?? "gemini";
    const hasKey =
      provider === "openai"
        ? Boolean(openaiKey)
        : provider === "anthropic"
          ? Boolean(anthropicKey)
          : Boolean(geminiKey);
    return {
      provider,
      hasKey,
      keyPreview:
        provider === "openai"
          ? openaiKey
            ? maskKey(openaiKey)
            : null
          : provider === "anthropic"
            ? anthropicKey
              ? maskKey(anthropicKey)
              : null
            : geminiKey
              ? maskKey(geminiKey)
              : null,
      model: settings?.geminiModel || DEFAULT_GEMINI_MODEL,
      providers: {
        gemini: {
          hasKey: Boolean(geminiKey),
          keyPreview: geminiKey ? maskKey(geminiKey) : null,
          model: settings?.geminiModel || DEFAULT_GEMINI_MODEL,
        },
        openai: {
          hasKey: Boolean(openaiKey),
          keyPreview: openaiKey ? maskKey(openaiKey) : null,
          model: settings?.openaiModel || DEFAULT_OPENAI_MODEL,
        },
        anthropic: {
          hasKey: Boolean(anthropicKey),
          keyPreview: anthropicKey ? maskKey(anthropicKey) : null,
          model: settings?.anthropicModel || DEFAULT_ANTHROPIC_MODEL,
        },
      },
    };
  },
});

export const saveAiConfig = mutation({
  args: {
    provider: v.optional(
      v.union(v.literal("gemini"), v.literal("openai"), v.literal("anthropic")),
    ),
    geminiApiKey: v.optional(v.union(v.string(), v.null())),
    geminiModel: v.optional(v.string()),
    openaiApiKey: v.optional(v.union(v.string(), v.null())),
    openaiModel: v.optional(v.string()),
    anthropicApiKey: v.optional(v.union(v.string(), v.null())),
    anthropicModel: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again to save your settings.",
      );
    }
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const patch: Record<string, unknown> = {};
    if (args.provider !== undefined) patch.aiProvider = args.provider;
    if (args.geminiApiKey === null) patch.geminiApiKey = undefined;
    else if (typeof args.geminiApiKey === "string")
      patch.geminiApiKey = args.geminiApiKey.trim() || undefined;
    if (args.geminiModel !== undefined)
      patch.geminiModel = args.geminiModel.trim() || DEFAULT_GEMINI_MODEL;

    if (args.openaiApiKey === null) patch.openaiApiKey = undefined;
    else if (typeof args.openaiApiKey === "string")
      patch.openaiApiKey = args.openaiApiKey.trim() || undefined;
    if (args.openaiModel !== undefined)
      patch.openaiModel = args.openaiModel.trim() || DEFAULT_OPENAI_MODEL;

    if (args.anthropicApiKey === null) patch.anthropicApiKey = undefined;
    else if (typeof args.anthropicApiKey === "string")
      patch.anthropicApiKey = args.anthropicApiKey.trim() || undefined;
    if (args.anthropicModel !== undefined)
      patch.anthropicModel =
        args.anthropicModel.trim() || DEFAULT_ANTHROPIC_MODEL;

    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("settings", {
        userId,
        highlightColors: null,
        ...patch,
      });
    }
  },
});

export const getAiConfigForUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    return {
      provider: (settings?.aiProvider ?? "gemini") as AiProvider,
      geminiApiKey: settings?.geminiApiKey?.trim() || null,
      geminiModel: settings?.geminiModel || DEFAULT_GEMINI_MODEL,
      openaiApiKey: settings?.openaiApiKey?.trim() || null,
      openaiModel: settings?.openaiModel || DEFAULT_OPENAI_MODEL,
      anthropicApiKey: settings?.anthropicApiKey?.trim() || null,
      anthropicModel: settings?.anthropicModel || DEFAULT_ANTHROPIC_MODEL,
    };
  },
});

export const getColors = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    return settings?.highlightColors ?? null;
  },
});

export const saveColors = mutation({
  args: {
    colors: v.any(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId)
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again to save your settings.",
      );
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (settings) {
      await ctx.db.patch(settings._id, { highlightColors: args.colors });
    } else {
      await ctx.db.insert("settings", { userId, highlightColors: args.colors });
    }
  },
});
