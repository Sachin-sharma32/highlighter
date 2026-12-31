import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { noteContentToText } from "./noteFormat";

export function buildHighlightEmbedText(h: {
  title: string;
  text: string;
  transcript?: string;
  textContext?: string;
  note?: string;
  tags: string[];
  author?: string;
  youtubeChannelTitle?: string;
}): string {
  const parts = [
    h.title ? `Title: ${h.title}` : "",
    h.author || h.youtubeChannelTitle
      ? `Author: ${h.author || h.youtubeChannelTitle}`
      : "",
    h.transcript ? `Transcript: ${h.transcript}` : "",
    h.text ? `Highlight: ${h.text}` : "",
    h.textContext ? `Context: ${h.textContext}` : "",
    h.note ? `Note: ${h.note}` : "",
    h.tags.length > 0 ? `Tags: ${h.tags.join(", ")}` : "",
  ].filter(Boolean);
  return parts.join("\n").slice(0, 7500);
}

export function buildNoteEmbedText(n: {
  title: string;
  content: string;
  type?: string;
}): string {
  if (n.type === "whiteboard") return "";
  const body = noteContentToText(n.content, n.type);
  const parts = [n.title ? `Title: ${n.title}` : "", body].filter(Boolean);
  return parts.join("\n\n").slice(0, 7500);
}

export function simpleHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (
    (h2 >>> 0).toString(16).padStart(8, "0") +
    (h1 >>> 0).toString(16).padStart(8, "0")
  );
}

export const getHighlightEmbedInput = internalQuery({
  args: { id: v.id("highlights") },
  handler: async (ctx, { id }) => {
    const h = await ctx.db.get(id);
    if (!h) return null;
    const text = buildHighlightEmbedText(h);
    const existing = await ctx.db
      .query("embeddings")
      .withIndex("by_user_item", (q) =>
        q
          .eq("userId", h.userId)
          .eq("itemType", "highlight")
          .eq("itemId", h._id),
      )
      .unique();
    return {
      userId: h.userId,
      itemId: h._id,
      text,
      textHash: simpleHash(text),
      existingHash: existing?.textHash ?? null,
    };
  },
});

export const getNoteEmbedInput = internalQuery({
  args: { id: v.id("notes") },
  handler: async (ctx, { id }) => {
    const n = await ctx.db.get(id);
    if (!n || n.type === "whiteboard") return null;
    const text = buildNoteEmbedText(n);
    if (!text.trim()) return null;
    const existing = await ctx.db
      .query("embeddings")
      .withIndex("by_user_item", (q) =>
        q.eq("userId", n.userId).eq("itemType", "note").eq("itemId", n._id),
      )
      .unique();
    return {
      userId: n.userId,
      itemId: n._id,
      text,
      textHash: simpleHash(text),
      existingHash: existing?.textHash ?? null,
    };
  },
});

export const getExistingEmbedding = internalQuery({
  args: {
    userId: v.id("users"),
    itemType: v.union(v.literal("highlight"), v.literal("note")),
    itemId: v.string(),
  },
  handler: async (ctx, { userId, itemType, itemId }) => {
    const row = await ctx.db
      .query("embeddings")
      .withIndex("by_user_item", (q) =>
        q.eq("userId", userId).eq("itemType", itemType).eq("itemId", itemId),
      )
      .unique();
    return row ? { embedding: row.embedding, model: row.model } : null;
  },
});

export const upsertEmbedding = internalMutation({
  args: {
    userId: v.id("users"),
    itemType: v.union(v.literal("highlight"), v.literal("note")),
    itemId: v.string(),
    textHash: v.string(),
    model: v.string(),
    embedding: v.array(v.float64()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("embeddings")
      .withIndex("by_user_item", (q) =>
        q
          .eq("userId", args.userId)
          .eq("itemType", args.itemType)
          .eq("itemId", args.itemId),
      )
      .unique();
    const doc = {
      textHash: args.textHash,
      model: args.model,
      embedding: args.embedding,
      updatedAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, doc);
    } else {
      await ctx.db.insert("embeddings", {
        userId: args.userId,
        itemType: args.itemType,
        itemId: args.itemId,
        ...doc,
      });
    }
  },
});

export const deleteEmbedding = internalMutation({
  args: {
    userId: v.id("users"),
    itemType: v.union(v.literal("highlight"), v.literal("note")),
    itemId: v.string(),
  },
  handler: async (ctx, { userId, itemType, itemId }) => {
    const existing = await ctx.db
      .query("embeddings")
      .withIndex("by_user_item", (q) =>
        q.eq("userId", userId).eq("itemType", itemType).eq("itemId", itemId),
      )
      .unique();
    if (existing) await ctx.db.delete(existing._id);
  },
});

export const listUsersWithGeminiKey = internalQuery({
  args: {},
  handler: async (ctx) => {
    const allSettings = await ctx.db.query("settings").collect();
    return allSettings
      .filter((s) => Boolean(s.geminiApiKey?.trim()))
      .map((s) => s.userId);
  },
});

export const listStaleItems = internalQuery({
  args: {
    userId: v.id("users"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, limit = 25 }) => {
    const [highlights, notes, existingEmb] = await Promise.all([
      ctx.db
        .query("highlights")
        .withIndex("by_user_createdAt", (q) => q.eq("userId", userId))
        .order("desc")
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

    const hashMap = new Map<string, string>();
    for (const e of existingEmb) {
      hashMap.set(`${e.itemType}:${e.itemId}`, e.textHash);
    }

    const queue: Array<{
      itemType: "highlight" | "note";
      itemId: string;
      text: string;
      textHash: string;
    }> = [];

    for (const h of highlights) {
      const text = buildHighlightEmbedText(h);
      if (!text.trim()) continue;
      const hash = simpleHash(text);
      if (hashMap.get(`highlight:${h._id}`) !== hash) {
        queue.push({
          itemType: "highlight",
          itemId: h._id,
          text,
          textHash: hash,
        });
      }
      if (queue.length >= limit) return queue;
    }

    for (const n of notes) {
      if (n.type === "whiteboard") continue;
      const text = buildNoteEmbedText(n);
      if (!text.trim()) continue;
      const hash = simpleHash(text);
      if (hashMap.get(`note:${n._id}`) !== hash) {
        queue.push({ itemType: "note", itemId: n._id, text, textHash: hash });
      }
      if (queue.length >= limit) return queue;
    }

    return queue;
  },
});

export const hydrateRelatedItems = internalQuery({
  args: {
    userId: v.id("users"),
    excludeHighlightId: v.id("highlights"),
    matches: v.array(
      v.object({
        embeddingId: v.id("embeddings"),
        score: v.number(),
      }),
    ),
  },
  handler: async (ctx, { userId, excludeHighlightId, matches }) => {
    const highlights: Array<{
      _id: Id<"highlights">;
      title: string;
      text: string;
      url: string;
      color: string;
      collectionId?: Id<"collections">;
      createdAt: number;
      score: number;
      reason: string;
    }> = [];
    const notes: Array<{
      _id: Id<"notes">;
      title: string;
      updatedAt: number;
      score: number;
      reason: string;
    }> = [];

    for (const m of matches) {
      const emb = await ctx.db.get(m.embeddingId);
      if (!emb || emb.userId !== userId) continue;
      const pct = Math.round(m.score * 100);
      if (emb.itemType === "highlight") {
        if (emb.itemId === excludeHighlightId) continue;
        const h = await ctx.db.get(emb.itemId as Id<"highlights">);
        if (!h || h.userId !== userId) continue;
        highlights.push({
          _id: h._id,
          title: h.title,
          text: h.transcript ? `${h.transcript}` : h.text,
          url: h.url,
          color: h.color,
          collectionId: h.collectionId,
          createdAt: h.createdAt,
          score: m.score,
          reason: `${pct}% match`,
        });
      } else {
        const n = await ctx.db.get(emb.itemId as Id<"notes">);
        if (!n || n.userId !== userId || n.type === "whiteboard") continue;
        notes.push({
          _id: n._id,
          title: n.title,
          updatedAt: n.updatedAt,
          score: m.score,
          reason: `${pct}% match`,
        });
      }
    }

    return {
      highlights: highlights.slice(0, 4),
      notes: notes.slice(0, 3),
    };
  },
});
