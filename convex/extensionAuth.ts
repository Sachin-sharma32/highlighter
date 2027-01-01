import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";
import { randomHex, sha256Hex } from "./validators";

const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

function randomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = "MARG-";
  for (let i = 0; i < 4; i++) out += chars[bytes[i] % chars.length];
  out += "-";
  for (let i = 4; i < 8; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export const createPairingCode = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId)
      throw appError(
        "UNAUTHENTICATED",
        "Please sign in before generating a pairing code.",
      );

    const existing = await ctx.db
      .query("pairingCodes")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const c of existing) await ctx.db.delete(c._id);

    const code = randomCode();
    await ctx.db.insert("pairingCodes", {
      userId,
      code,
      expiresAt: Date.now() + CODE_TTL_MS,
    });
    return code;
  },
});

export const exchangePairingCode = mutation({
  args: {
    code: v.string(),
    deviceLabel: v.optional(v.string()),
  },
  handler: async (ctx, { code, deviceLabel }) => {
    const normalized = code.trim().toUpperCase();
    const entry = await ctx.db
      .query("pairingCodes")
      .withIndex("by_code", (q) => q.eq("code", normalized))
      .unique();
    if (!entry)
      throw appError(
        "PAIRING_CODE_INVALID",
        "That pairing code didn’t match. Generate a fresh one from your dashboard and try again.",
      );
    if (Date.now() > entry.expiresAt) {
      await ctx.db.delete(entry._id);
      throw appError(
        "PAIRING_CODE_EXPIRED",
        "This pairing code has expired. Open the dashboard and generate a new one.",
      );
    }

    const userId = entry.userId;
    await ctx.db.delete(entry._id);

    const now = Date.now();
    const token = randomHex(32);
    const tokenHash = await sha256Hex(token);
    await ctx.db.insert("extensionSessions", {
      userId,
      // Store only a non-secret placeholder in legacy `token`; lookup uses `tokenHash`.
      token: `hashed:${tokenHash.slice(0, 16)}`,
      tokenHash,
      tokenPrefix: `${token.slice(0, 8)}…`,
      deviceLabel: deviceLabel?.trim().slice(0, 80) || "Browser extension",
      createdAt: now,
      lastUsedAt: now,
      expiresAt: now + SESSION_TTL_MS,
    });
    return { token, userId };
  },
});

export const listSessions = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const sessions = await ctx.db
      .query("extensionSessions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    sessions.sort(
      (a, b) => (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt),
    );
    return sessions.map((s) => ({
      _id: s._id,
      prefix: s.tokenPrefix ?? `${s.token.slice(0, 8)}…`,
      deviceLabel: s.deviceLabel ?? "Browser extension",
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      expiresAt: s.expiresAt,
    }));
  },
});

export const revokeSession = mutation({
  args: { id: v.id("extensionSessions") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw appError("UNAUTHENTICATED", "Please sign in first.");
    const session = await ctx.db.get(id);
    if (!session || session.userId !== userId) {
      throw appError("NOT_FOUND", "Extension session not found.");
    }
    await ctx.db.delete(id);
  },
});
