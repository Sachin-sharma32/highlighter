import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { noteContentToText } from "./noteFormat";
import { readNoteContent } from "./noteBodyHelpers";

export const EMBEDDING_MODEL_TAG = "gemini-embedding-001:clean:v3";

function cleanTitle(title: string): string {
  return title
    .replace(/^\(\d+\)\s*/, "")
    .replace(/\s*-\s*YouTube\s*$/i, "")
    .trim();
}

function isClipPlaceholder(text: string): boolean {
  return /^YouTube clip\s+\d+:\d+/i.test(text.trim());
}

export function buildHighlightEmbedText(h: {
  title: string;
  text: string;
  transcript?: string;
  textContext?: string;
  note?: string;
  tags: string[];
  author?: string;
  youtubeChannelTitle?: string;
  sourceType?: "web" | "youtube";
}): string {
  const title = cleanTitle(h.title || "");
  const rawText = (h.text ?? "").trim();
  const meaningfulText = isClipPlaceholder(rawText) ? "" : rawText;
  const author = (h.author || h.youtubeChannelTitle || "").trim();
  const authorIsRedundant =
    !author ||
    title.toLowerCase().includes(author.toLowerCase()) ||
    author.toLowerCase() === title.toLowerCase();

  const parts: string[] = [];
  if (title) parts.push(title);
  if (h.transcript?.trim()) parts.push(h.transcript.trim());
  if (meaningfulText) parts.push(meaningfulText);
  // Only include surrounding page context for very short snippets (e.g. a 1-3
  // word highlight) where the quote itself lacks enough topical signal.
  if (
    h.textContext?.trim() &&
    meaningfulText.length > 0 &&
    meaningfulText.length < 40 &&
    !h.transcript?.trim()
  ) {
    parts.push(h.textContext.trim());
  }
  if (h.note?.trim()) parts.push(h.note.trim());
  if (h.tags.length > 0) parts.push(`Tags: ${h.tags.join(", ")}`);
  if (!authorIsRedundant) parts.push(author);

  return parts.join("\n").slice(0, 7500);
}

export function buildNoteEmbedText(n: {
  title: string;
  content: string;
  type?: string;
}): string {
  if (n.type === "whiteboard") return "";
  const body = noteContentToText(n.content, n.type).trim();
  const title = cleanTitle(n.title || "");
  const meaningfulTitle = title.toLowerCase() === "untitled note" ? "" : title;
  if (!meaningfulTitle && !body) return "";
  return [meaningfulTitle, body].filter(Boolean).join("\n\n").slice(0, 7500);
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
    if (!h || h.archivedAt !== undefined) return null;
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
      existingModel: existing?.model ?? null,
    };
  },
});

export const getNoteEmbedInput = internalQuery({
  args: { id: v.id("notes") },
  handler: async (ctx, { id }) => {
    const n = await ctx.db.get(id);
    if (!n || n.type === "whiteboard" || n.archivedAt !== undefined)
      return null;
    const content = await readNoteContent(ctx, n);
    const text = buildNoteEmbedText({ ...n, content });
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
      existingModel: existing?.model ?? null,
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

    const embMap = new Map<string, { textHash: string; model: string }>();
    for (const e of existingEmb) {
      embMap.set(`${e.itemType}:${e.itemId}`, {
        textHash: e.textHash,
        model: e.model,
      });
    }

    const queue: Array<{
      itemType: "highlight" | "note";
      itemId: string;
      text: string;
      textHash: string;
    }> = [];

    for (const h of highlights) {
      if (h.archivedAt !== undefined) continue;
      const text = buildHighlightEmbedText(h);
      if (!text.trim()) continue;
      const hash = simpleHash(text);
      const prev = embMap.get(`highlight:${h._id}`);
      if (
        !prev ||
        prev.textHash !== hash ||
        prev.model !== EMBEDDING_MODEL_TAG
      ) {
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
      if (n.type === "whiteboard" || n.archivedAt !== undefined) continue;
      const content = await readNoteContent(ctx, n);
      const text = buildNoteEmbedText({ ...n, content });
      if (!text.trim()) continue;
      const hash = simpleHash(text);
      const prev = embMap.get(`note:${n._id}`);
      if (
        !prev ||
        prev.textHash !== hash ||
        prev.model !== EMBEDDING_MODEL_TAG
      ) {
        queue.push({ itemType: "note", itemId: n._id, text, textHash: hash });
      }
      if (queue.length >= limit) return queue;
    }

    return queue;
  },
});

export const pruneOrphanEmbeddings = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const embDocs = await ctx.db
      .query("embeddings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    let removed = 0;
    for (const emb of embDocs) {
      if (emb.itemType === "highlight") {
        const h = await ctx.db.get(emb.itemId as Id<"highlights">);
        if (!h || h.userId !== userId || h.archivedAt !== undefined) {
          await ctx.db.delete(emb._id);
          removed += 1;
        }
      } else {
        const n = await ctx.db.get(emb.itemId as Id<"notes">);
        if (
          !n ||
          n.userId !== userId ||
          n.type === "whiteboard" ||
          n.archivedAt !== undefined
        ) {
          await ctx.db.delete(emb._id);
          removed += 1;
        }
      }
    }
    return { removed };
  },
});

function formatMatchLabel(score: number): string {
  if (score >= 0.74) return "Very close";
  if (score >= 0.64) return "Strong match";
  return "Related";
}

export const hydrateRelatedItems = internalQuery({
  args: {
    userId: v.id("users"),
    excludeHighlightId: v.id("highlights"),
    requiredModel: v.optional(v.string()),
    matches: v.array(
      v.object({
        embeddingId: v.id("embeddings"),
        score: v.number(),
      }),
    ),
  },
  handler: async (
    ctx,
    { userId, excludeHighlightId, requiredModel, matches },
  ) => {
    type CandidateHighlight = {
      _id: Id<"highlights">;
      title: string;
      text: string;
      url: string;
      color: string;
      collectionId?: Id<"collections">;
      createdAt: number;
      score: number;
      reason: string;
    };
    const candidateHighlights: CandidateHighlight[] = [];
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
      if (requiredModel && emb.model !== requiredModel) continue;
      const reason = formatMatchLabel(m.score);
      if (emb.itemType === "highlight") {
        if (emb.itemId === excludeHighlightId) continue;
        const h = await ctx.db.get(emb.itemId as Id<"highlights">);
        if (!h || h.userId !== userId || h.archivedAt !== undefined) continue;
        candidateHighlights.push({
          _id: h._id,
          title: cleanTitle(h.title) || h.title,
          text: h.transcript ? h.transcript : h.text,
          url: h.url,
          color: h.color,
          collectionId: h.collectionId,
          createdAt: h.createdAt,
          score: m.score,
          reason,
        });
      } else {
        const n = await ctx.db.get(emb.itemId as Id<"notes">);
        if (
          !n ||
          n.userId !== userId ||
          n.type === "whiteboard" ||
          n.archivedAt !== undefined
        ) {
          continue;
        }
        notes.push({
          _id: n._id,
          title: n.title,
          updatedAt: n.updatedAt,
          score: m.score,
          reason,
        });
      }
    }

    // Source-diversified selection: prefer 1 best match per unique URL first so
    // multiple highlights from a single article don't crowd out related YouTube
    // clips or other sources, then fill remaining slots by score.
    const MAX_HIGHLIGHTS = 6;
    const perUrlCount = new Map<string, number>();
    const picked: CandidateHighlight[] = [];
    const deferred: CandidateHighlight[] = [];

    for (const item of candidateHighlights) {
      const key = item.url.split("#")[0];
      const count = perUrlCount.get(key) ?? 0;
      if (count === 0 && picked.length < MAX_HIGHLIGHTS) {
        picked.push(item);
        perUrlCount.set(key, 1);
      } else {
        deferred.push(item);
      }
    }
    for (const item of deferred) {
      if (picked.length >= MAX_HIGHLIGHTS) break;
      const key = item.url.split("#")[0];
      const count = perUrlCount.get(key) ?? 0;
      if (count < 2) {
        picked.push(item);
        perUrlCount.set(key, count + 1);
      }
    }

    picked.sort((a, b) => b.score - a.score);

    return {
      highlights: picked,
      notes: notes.slice(0, 4),
    };
  },
});
