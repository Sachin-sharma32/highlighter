/* eslint-disable @typescript-eslint/no-explicit-any */
import { action, mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { createAccount, retrieveAccount } from "@convex-dev/auth/server";
import { appError } from "./errors";
import { isAllowedRasterImageMime, randomHex, sha256Hex } from "./validators";

const runtimeEnv = (
  globalThis as { process?: { env?: Record<string, string | undefined> } }
).process?.env;

const isProduction = runtimeEnv?.NODE_ENV === "production";
const testingEnabled =
  !isProduction && runtimeEnv?.AUTH_ENABLE_PLAYWRIGHT === "1";

function assertTestMode() {
  if (!testingEnabled) {
    throw appError(
      "TESTING_DISABLED",
      "Testing helpers are disabled in this environment.",
    );
  }
}

async function getOrCreatePlaywrightUser(ctx: any, email: string) {
  const normalizedEmail = email.trim().toLowerCase();
  let existing: Awaited<ReturnType<typeof retrieveAccount>> | null = null;
  try {
    existing = await retrieveAccount(ctx, {
      provider: "playwright",
      account: { id: normalizedEmail },
    });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "InvalidAccountId") {
      throw error;
    }
  }

  if (existing) {
    return existing.user;
  }

  const { user } = await createAccount(ctx, {
    provider: "playwright",
    account: { id: normalizedEmail },
    profile: {
      email: normalizedEmail,
      name: normalizedEmail.split("@")[0],
    } as any,
  });
  return user;
}

export const resetUserData = mutation({
  args: { email: v.string() },
  handler: async (ctx: any, { email }: { email: string }) => {
    assertTestMode();

    let existing: Awaited<ReturnType<typeof retrieveAccount>> | null = null;
    try {
      existing = await retrieveAccount(ctx, {
        provider: "playwright",
        account: { id: email.trim().toLowerCase() },
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "InvalidAccountId") {
        throw error;
      }
    }

    if (!existing) {
      return { ok: true };
    }

    const userId = existing.user._id;

    // Delete bookChapters via books (no by_user index on bookChapters)
    const books = await ctx.db
      .query("books")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .collect();
    for (const book of books) {
      const chapters = await ctx.db
        .query("bookChapters")
        .withIndex("by_book", (q: any) => q.eq("bookId", book._id))
        .collect();
      for (const chapter of chapters) {
        await ctx.db.delete(chapter._id);
      }
      await ctx.db.delete(book._id);
    }

    const userTables = [
      "collections",
      "highlights",
      "notes",
      "noteBodies",
      "noteImages",
      "todos",
      "bookHighlights",
      "flashcardRevlogs",
      "flashcards",
      "flashcardNotes",
      "flashcardDecks",
      "flashcardNotetypes",
      "flashcardMedia",
      "settings",
      "usageCounters",
      "mcpTokens",
      "pairingCodes",
      "extensionSessions",
      "pomodoroState",
      "pomodoroSessions",
      "embeddings",
    ] as const;

    for (const table of userTables) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_user", (q: any) => q.eq("userId", userId))
        .collect();
      for (const row of rows) {
        await ctx.db.delete(row._id);
      }
    }

    const aiUsageRows = await ctx.db
      .query("aiUsage")
      .withIndex("by_user_bucket", (q: any) => q.eq("userId", userId))
      .collect();
    for (const row of aiUsageRows) {
      await ctx.db.delete(row._id);
    }

    const ttsUsageRows = await ctx.db
      .query("ttsUsage")
      .withIndex("by_user_provider_month", (q: any) => q.eq("userId", userId))
      .collect();
    for (const row of ttsUsageRows) {
      await ctx.db.delete(row._id);
    }

    return { ok: true };
  },
});

export const seedHighlight = mutation({
  args: {
    email: v.string(),
    url: v.string(),
    title: v.string(),
    text: v.string(),
    color: v.optional(
      v.union(
        v.literal("amber"),
        v.literal("rose"),
        v.literal("sage"),
        v.literal("sky"),
        v.literal("violet"),
      ),
    ),
    note: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sourceType: v.optional(v.union(v.literal("web"), v.literal("youtube"))),
    youtubeVideoId: v.optional(v.string()),
    clipStart: v.optional(v.number()),
    clipEnd: v.optional(v.number()),
    youtubeChannelTitle: v.optional(v.string()),
  },
  handler: async (
    ctx: any,
    args: {
      email: string;
      url: string;
      title: string;
      text: string;
      color?: "amber" | "rose" | "sage" | "sky" | "violet";
      note?: string;
      tags?: string[];
      sourceType?: "web" | "youtube";
      youtubeVideoId?: string;
      clipStart?: number;
      clipEnd?: number;
      youtubeChannelTitle?: string;
    },
  ) => {
    assertTestMode();
    const user = await getOrCreatePlaywrightUser(ctx, args.email);
    return await ctx.db.insert("highlights", {
      userId: user._id,
      url: args.url,
      title: args.title,
      text: args.text,
      color: args.color ?? "amber",
      note: args.note,
      sourceType: args.sourceType,
      youtubeVideoId: args.youtubeVideoId,
      clipStart: args.clipStart,
      clipEnd: args.clipEnd,
      youtubeChannelTitle: args.youtubeChannelTitle,
      tags: args.tags ?? [],
      createdAt: Date.now(),
    });
  },
});

export const seedMcpToken = mutation({
  args: {
    email: v.string(),
    label: v.optional(v.string()),
  },
  handler: async (
    ctx: any,
    { email, label }: { email: string; label?: string },
  ) => {
    assertTestMode();
    const user = await getOrCreatePlaywrightUser(ctx, email);
    const token = `marg_${randomHex(24)}`;
    const tokenHash = await sha256Hex(token);
    await ctx.db.insert("mcpTokens", {
      userId: user._id,
      label: label ?? "Backend Integration Test",
      tokenHash,
      prefix: token.slice(0, 12),
      tokenKind: "pat",
      createdAt: Date.now(),
    });
    return { token, userId: user._id };
  },
});

export const seedExtensionSession = mutation({
  args: {
    email: v.string(),
  },
  handler: async (ctx: any, { email }: { email: string }) => {
    assertTestMode();
    const user = await getOrCreatePlaywrightUser(ctx, email);
    const now = Date.now();
    const token = randomHex(32);
    const tokenHash = await sha256Hex(token);
    await ctx.db.insert("extensionSessions", {
      userId: user._id,
      token: `hashed:${tokenHash.slice(0, 16)}`,
      tokenHash,
      tokenPrefix: `${token.slice(0, 8)}…`,
      deviceLabel: "Integration Test Extension",
      createdAt: now,
      lastUsedAt: now,
      expiresAt: now + 7 * 24 * 60 * 60 * 1000,
    });
    return { token, userId: user._id };
  },
});

export const seedArchivedHighlight = mutation({
  args: {
    email: v.string(),
    text: v.string(),
    archivedDaysAgo: v.number(),
  },
  handler: async (
    ctx: any,
    {
      email,
      text,
      archivedDaysAgo,
    }: { email: string; text: string; archivedDaysAgo: number },
  ) => {
    assertTestMode();
    const user = await getOrCreatePlaywrightUser(ctx, email);
    const now = Date.now();
    const archivedAt = now - archivedDaysAgo * 24 * 60 * 60 * 1000;
    return await ctx.db.insert("highlights", {
      userId: user._id,
      url: "https://example.com/purge-test",
      title: "Purge Test",
      text,
      color: "amber",
      tags: [],
      archivedAt,
      createdAt: archivedAt - 1000,
    });
  },
});

export const runPurgeExpiredArchive = action({
  args: {},
  handler: async (
    ctx: any,
  ): Promise<{ totalPurged: number; continuing: boolean }> => {
    assertTestMode();
    return (await ctx.runMutation(
      internal.archive.purgeExpiredArchive,
      {},
    )) as { totalPurged: number; continuing: boolean };
  },
});

export const getHighlightExists = mutation({
  args: { id: v.id("highlights") },
  handler: async (ctx: any, { id }: { id: any }) => {
    assertTestMode();
    const doc = await ctx.db.get(id);
    return { exists: Boolean(doc) };
  },
});

export const generateTestImageUploadUrl = mutation({
  args: { email: v.string() },
  handler: async (ctx: any, { email }: { email: string }) => {
    assertTestMode();
    await getOrCreatePlaywrightUser(ctx, email);
    return await ctx.storage.generateUploadUrl();
  },
});

export const verifyTestImageUpload = mutation({
  args: {
    email: v.string(),
    storageId: v.id("_storage"),
  },
  handler: async (
    ctx: any,
    { email, storageId }: { email: string; storageId: any },
  ) => {
    assertTestMode();
    const user = await getOrCreatePlaywrightUser(ctx, email);
    const meta = await ctx.db.system.get(storageId);
    if (!meta) {
      throw appError("NOT_FOUND", "Uploaded image not found.");
    }
    if (!isAllowedRasterImageMime(meta.contentType)) {
      await ctx.storage.delete(storageId);
      throw appError("INVALID_INPUT", "Only raster image uploads are allowed.");
    }
    await ctx.db.insert("noteImages", {
      storageId,
      userId: user._id,
      contentType: meta.contentType,
      bytes: meta.size,
      createdAt: Date.now(),
    });
    const url = await ctx.storage.getUrl(storageId);
    return { url, contentType: meta.contentType, bytes: meta.size };
  },
});
