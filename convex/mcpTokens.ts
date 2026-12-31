import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `marg_mcp_${hex}`;
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const tokens = await ctx.db
      .query("mcpTokens")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    tokens.sort((a, b) => b.createdAt - a.createdAt);
    return tokens.map((t) => ({
      _id: t._id,
      label: t.label,
      prefix: t.prefix,
      createdAt: t.createdAt,
      lastUsedAt: t.lastUsedAt,
    }));
  },
});

export const create = mutation({
  args: { label: v.string() },
  handler: async (ctx, { label }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again.",
      );
    }
    const cleanLabel = label.trim() || "MCP Client";
    const token = randomToken();
    const tokenHash = await sha256Hex(token);
    const prefix = `${token.slice(0, 14)}…`;
    const id = await ctx.db.insert("mcpTokens", {
      userId,
      label: cleanLabel,
      tokenHash,
      prefix,
      createdAt: Date.now(),
    });
    // Return the raw token ONCE — only the SHA-256 hash is stored.
    return { id, label: cleanLabel, prefix, token };
  },
});

export const revoke = mutation({
  args: { id: v.id("mcpTokens") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError(
        "UNAUTHENTICATED",
        "Your session has expired. Please sign in again.",
      );
    }
    const existing = await ctx.db.get(id);
    if (!existing || existing.userId !== userId) {
      throw appError("NOT_FOUND", "Token not found.");
    }
    await ctx.db.delete(id);
  },
});

export const resolveUserByToken = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const trimmed = token.trim();
    if (!trimmed) return null;

    // 1. Check dedicated MCP personal access tokens (stored hashed)
    const tokenHash = await sha256Hex(trimmed);
    const mcpToken = await ctx.db
      .query("mcpTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (mcpToken) {
      if (mcpToken.expiresAt && mcpToken.expiresAt < Date.now()) {
        return null;
      }
      await ctx.db.patch(mcpToken._id, { lastUsedAt: Date.now() });
      return mcpToken.userId;
    }

    return null;
  },
});
