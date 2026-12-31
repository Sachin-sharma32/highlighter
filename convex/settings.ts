import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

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
    const key = settings?.geminiApiKey?.trim();
    return {
      hasKey: Boolean(key),
      keyPreview: key ? maskKey(key) : null,
      model: settings?.geminiModel || DEFAULT_GEMINI_MODEL,
    };
  },
});

export const saveAiConfig = mutation({
  args: {
    geminiApiKey: v.optional(v.union(v.string(), v.null())),
    geminiModel: v.optional(v.string()),
  },
  handler: async (ctx, { geminiApiKey, geminiModel }) => {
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
    if (geminiApiKey === null) {
      patch.geminiApiKey = undefined;
    } else if (typeof geminiApiKey === "string") {
      patch.geminiApiKey = geminiApiKey.trim() || undefined;
    }
    if (geminiModel !== undefined) {
      patch.geminiModel = geminiModel.trim() || DEFAULT_GEMINI_MODEL;
    }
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
      geminiApiKey: settings?.geminiApiKey?.trim() || null,
      geminiModel: settings?.geminiModel || DEFAULT_GEMINI_MODEL,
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
