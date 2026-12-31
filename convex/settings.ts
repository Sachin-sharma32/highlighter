import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
export const DEFAULT_OPENAI_MODEL = "gpt-6.2-sol";
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-6";
export const DEFAULT_OPENROUTER_MODEL = "openrouter/free";
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
export const DEFAULT_CUSTOM_AI_MODEL = "";

export type AiProvider =
  | "gemini"
  | "openai"
  | "anthropic"
  | "openrouter"
  | "groq"
  | "custom";

function maskKey(key: string): string {
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (!/^https?:\/\//i.test(trimmed)) {
    throw appError(
      "INVALID_INPUT",
      "Custom API Base URL must start with https:// or http://",
    );
  }
  return trimmed;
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
    const openrouterKey = settings?.openrouterApiKey?.trim();
    const groqKey = settings?.groqApiKey?.trim();
    const customBaseUrl = settings?.customAiBaseUrl?.trim() || "";
    const customKey = settings?.customAiApiKey?.trim();
    const customModel = settings?.customAiModel?.trim() || "";

    const provider: AiProvider = settings?.aiProvider ?? "gemini";

    const providers = {
      openrouter: {
        hasKey: Boolean(openrouterKey),
        keyPreview: openrouterKey ? maskKey(openrouterKey) : null,
        model: settings?.openrouterModel || DEFAULT_OPENROUTER_MODEL,
      },
      groq: {
        hasKey: Boolean(groqKey),
        keyPreview: groqKey ? maskKey(groqKey) : null,
        model: settings?.groqModel || DEFAULT_GROQ_MODEL,
      },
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
      custom: {
        hasKey: Boolean(customBaseUrl && customModel),
        keyPreview: customKey ? maskKey(customKey) : null,
        model: customModel || DEFAULT_CUSTOM_AI_MODEL,
        baseUrl: customBaseUrl,
      },
    };

    const active = providers[provider];

    return {
      provider,
      hasKey: active.hasKey,
      keyPreview: active.keyPreview,
      model: active.model,
      providers,
    };
  },
});

export const saveAiConfig = mutation({
  args: {
    provider: v.optional(
      v.union(
        v.literal("gemini"),
        v.literal("openai"),
        v.literal("anthropic"),
        v.literal("openrouter"),
        v.literal("groq"),
        v.literal("custom"),
      ),
    ),
    geminiApiKey: v.optional(v.union(v.string(), v.null())),
    geminiModel: v.optional(v.string()),
    openaiApiKey: v.optional(v.union(v.string(), v.null())),
    openaiModel: v.optional(v.string()),
    anthropicApiKey: v.optional(v.union(v.string(), v.null())),
    anthropicModel: v.optional(v.string()),
    openrouterApiKey: v.optional(v.union(v.string(), v.null())),
    openrouterModel: v.optional(v.string()),
    groqApiKey: v.optional(v.union(v.string(), v.null())),
    groqModel: v.optional(v.string()),
    customAiBaseUrl: v.optional(v.union(v.string(), v.null())),
    customAiApiKey: v.optional(v.union(v.string(), v.null())),
    customAiModel: v.optional(v.string()),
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

    if (args.openrouterApiKey === null) patch.openrouterApiKey = undefined;
    else if (typeof args.openrouterApiKey === "string")
      patch.openrouterApiKey = args.openrouterApiKey.trim() || undefined;
    if (args.openrouterModel !== undefined)
      patch.openrouterModel =
        args.openrouterModel.trim() || DEFAULT_OPENROUTER_MODEL;

    if (args.groqApiKey === null) patch.groqApiKey = undefined;
    else if (typeof args.groqApiKey === "string")
      patch.groqApiKey = args.groqApiKey.trim() || undefined;
    if (args.groqModel !== undefined)
      patch.groqModel = args.groqModel.trim() || DEFAULT_GROQ_MODEL;

    if (args.customAiBaseUrl === null) patch.customAiBaseUrl = undefined;
    else if (typeof args.customAiBaseUrl === "string") {
      const normalized = normalizeBaseUrl(args.customAiBaseUrl);
      patch.customAiBaseUrl = normalized || undefined;
    }
    if (args.customAiApiKey === null) patch.customAiApiKey = undefined;
    else if (typeof args.customAiApiKey === "string")
      patch.customAiApiKey = args.customAiApiKey.trim() || undefined;
    if (args.customAiModel !== undefined)
      patch.customAiModel = args.customAiModel.trim() || undefined;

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
      openrouterApiKey: settings?.openrouterApiKey?.trim() || null,
      openrouterModel: settings?.openrouterModel || DEFAULT_OPENROUTER_MODEL,
      groqApiKey: settings?.groqApiKey?.trim() || null,
      groqModel: settings?.groqModel || DEFAULT_GROQ_MODEL,
      customAiBaseUrl: settings?.customAiBaseUrl?.trim() || null,
      customAiApiKey: settings?.customAiApiKey?.trim() || null,
      customAiModel: settings?.customAiModel?.trim() || null,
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
