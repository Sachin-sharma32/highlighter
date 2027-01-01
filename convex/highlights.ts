import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { adjustUsageCounter, assertCanCreateHighlight } from "./plan";
import { appError } from "./errors";
import {
  assertOwnsCollections,
  assertSafeHttpUrl,
  assertValidClip,
  highlightMatchesCollection,
  normalizeHighlightCollections,
} from "./validators";

const colorValidator = v.string();
const sourceTypeValidator = v.optional(
  v.union(v.literal("web"), v.literal("youtube")),
);

const NOT_AUTHENTICATED = () =>
  appError(
    "UNAUTHENTICATED",
    "Your session has expired. Please sign in again to continue.",
  );

const HIGHLIGHT_NOT_FOUND = () =>
  appError(
    "NOT_FOUND",
    "We couldn’t find that highlight — it may have already been deleted.",
  );

export const list = query({
  args: {
    collectionId: v.optional(v.id("collections")),
    filter: v.optional(v.literal("notes")),
    search: v.optional(v.string()),
  },
  handler: async (ctx, { collectionId, filter, search }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    let rows = (
      await ctx.db
        .query("highlights")
        .withIndex("by_user_createdAt", (q) => q.eq("userId", userId))
        .order("desc")
        .collect()
    ).filter((h) => h.archivedAt === undefined);

    if (collectionId) {
      rows = rows.filter((h) => highlightMatchesCollection(h, collectionId));
    }

    if (filter === "notes") {
      rows = rows.filter((h) => h.note && h.note.trim().length > 0);
    }

    if (search && search.trim()) {
      const q = search.toLowerCase();
      rows = rows.filter(
        (h) =>
          h.text.toLowerCase().includes(q) ||
          h.title.toLowerCase().includes(q) ||
          (h.note && h.note.toLowerCase().includes(q)) ||
          h.tags.some((t) => t.toLowerCase().includes(q)),
      );
    }

    return rows;
  },
});

export const byUrl = query({
  args: { url: v.string() },
  handler: async (ctx, { url }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db
      .query("highlights")
      .withIndex("by_user_url", (q) => q.eq("userId", userId).eq("url", url))
      .order("desc")
      .collect();
    return rows.filter((h) => h.archivedAt === undefined);
  },
});

export const byId = query({
  args: { id: v.id("highlights") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt !== undefined) return null;
    return h;
  },
});

export const allTags = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db
      .query("highlights")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const counts: Record<string, number> = {};
    for (const h of rows) {
      if (h.archivedAt !== undefined) continue;
      for (const tag of h.tags) {
        counts[tag] = (counts[tag] ?? 0) + 1;
      }
    }
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([tag, count]) => ({ tag, count }));
  },
});

export const create = mutation({
  args: {
    url: v.string(),
    title: v.string(),
    author: v.optional(v.string()),
    text: v.string(),
    textContext: v.optional(v.string()),
    anchorPrefix: v.optional(v.string()),
    anchorSuffix: v.optional(v.string()),
    anchorStart: v.optional(v.number()),
    anchorEnd: v.optional(v.number()),
    color: colorValidator,
    note: v.optional(v.string()),
    collectionId: v.optional(v.id("collections")),
    collectionIds: v.optional(v.array(v.id("collections"))),
    tags: v.array(v.string()),
    sourceType: sourceTypeValidator,
    youtubeVideoId: v.optional(v.string()),
    clipStart: v.optional(v.number()),
    clipEnd: v.optional(v.number()),
    youtubeChannelTitle: v.optional(v.string()),
    transcript: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    await assertCanCreateHighlight(ctx, userId);
    assertValidClip(args);
    const url = assertSafeHttpUrl(args.url, "Highlight URL");
    await assertOwnsCollections(
      ctx,
      userId,
      args.collectionId,
      args.collectionIds,
    );
    const cols = normalizeHighlightCollections(
      args.collectionId,
      args.collectionIds,
    );
    const id = await ctx.db.insert("highlights", {
      ...args,
      url,
      collectionId: cols.collectionId,
      collectionIds: cols.collectionIds,
      userId,
      createdAt: Date.now(),
    });
    await adjustUsageCounter(ctx, userId, { highlights: 1 });
    await ctx.scheduler.runAfter(0, internal.embeddings.embedHighlight, { id });
    return id;
  },
});

export const update = mutation({
  args: {
    id: v.id("highlights"),
    color: v.optional(colorValidator),
    note: v.optional(v.string()),
    collectionId: v.optional(v.union(v.id("collections"), v.null())),
    collectionIds: v.optional(v.array(v.id("collections"))),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { id, collectionId, collectionIds, ...patch }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt !== undefined) {
      throw HIGHLIGHT_NOT_FOUND();
    }
    await assertOwnsCollections(ctx, userId, collectionId, collectionIds);
    const finalPatch: Record<string, unknown> = { ...patch };
    if (collectionId !== undefined || collectionIds !== undefined) {
      const cols = normalizeHighlightCollections(collectionId, collectionIds);
      finalPatch.collectionId = cols.collectionId;
      finalPatch.collectionIds = cols.collectionIds;
    }
    await ctx.db.patch(id, finalPatch);
    if (patch.note !== undefined || patch.tags !== undefined) {
      await ctx.scheduler.runAfter(0, internal.embeddings.embedHighlight, {
        id,
      });
    }
  },
});

export const bulkUpdate = mutation({
  args: {
    ids: v.array(v.id("highlights")),
    color: v.optional(colorValidator),
    collectionId: v.optional(v.union(v.id("collections"), v.null())),
    addTag: v.optional(v.string()),
  },
  handler: async (ctx, { ids, color, collectionId, addTag }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    if (ids.length > 200) {
      throw appError("INVALID_INPUT", "Please select 200 highlights or fewer.");
    }
    await assertOwnsCollections(ctx, userId, collectionId, undefined);
    const cleanTag = addTag?.trim().toLowerCase().replace(/^#/, "") || "";
    const uniqueIds = Array.from(new Set(ids));
    let updatedCount = 0;
    for (const id of uniqueIds) {
      const h = await ctx.db.get(id);
      if (!h || h.userId !== userId || h.archivedAt !== undefined) continue;
      const patch: Record<string, unknown> = {};
      if (color !== undefined) patch.color = color;
      if (collectionId !== undefined) {
        const cols = normalizeHighlightCollections(collectionId, undefined);
        patch.collectionId = cols.collectionId;
        patch.collectionIds = cols.collectionIds;
      }
      if (cleanTag && !h.tags.includes(cleanTag)) {
        patch.tags = [...h.tags, cleanTag];
      }
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(id, patch);
        if (patch.tags !== undefined) {
          await ctx.scheduler.runAfter(0, internal.embeddings.embedHighlight, {
            id,
          });
        }
        updatedCount += 1;
      }
    }
    return { updatedCount };
  },
});

export const setColor = mutation({
  args: { id: v.id("highlights"), color: colorValidator },
  handler: async (ctx, { id, color }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt !== undefined) {
      throw HIGHLIGHT_NOT_FOUND();
    }
    await ctx.db.patch(id, { color });
  },
});

export const setNote = mutation({
  args: { id: v.id("highlights"), note: v.string() },
  handler: async (ctx, { id, note }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt !== undefined) {
      throw HIGHLIGHT_NOT_FOUND();
    }
    await ctx.db.patch(id, { note });
    await ctx.scheduler.runAfter(0, internal.embeddings.embedHighlight, { id });
  },
});

export const remove = mutation({
  args: { id: v.id("highlights") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt !== undefined) {
      throw HIGHLIGHT_NOT_FOUND();
    }
    await ctx.db.patch(id, { archivedAt: Date.now() });
    await adjustUsageCounter(ctx, userId, { highlights: -1 });
    await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
      userId,
      itemType: "highlight",
      itemId: id,
    });
  },
});

export const removeMany = mutation({
  args: { ids: v.array(v.id("highlights")) },
  handler: async (ctx, { ids }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw NOT_AUTHENTICATED();
    const uniqueIds = Array.from(new Set(ids));
    const now = Date.now();
    let deletedCount = 0;
    for (const id of uniqueIds) {
      const h = await ctx.db.get(id);
      if (!h || h.userId !== userId || h.archivedAt !== undefined) continue;
      await ctx.db.patch(id, { archivedAt: now });
      await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
        userId,
        itemType: "highlight",
        itemId: id,
      });
      deletedCount += 1;
    }
    if (deletedCount > 0) {
      await adjustUsageCounter(ctx, userId, { highlights: -deletedCount });
    }
    return { deletedCount };
  },
});

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "with",
  "from",
  "have",
  "your",
  "will",
  "just",
  "more",
  "into",
  "about",
  "when",
  "what",
  "them",
  "they",
  "their",
  "there",
  "which",
  "been",
  "were",
  "also",
  "like",
  "some",
  "than",
  "then",
  "only",
  "over",
  "very",
  "most",
  "make",
  "even",
  "much",
  "many",
  "such",
  "does",
  "need",
  "because",
  "through",
  "being",
  "before",
  "after",
  "while",
  "where",
  "other",
  "should",
  "would",
  "could",
  "these",
  "those",
]);

function extractKeywords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/);
  const out = new Set<string>();
  for (const w of words) {
    if (w.length >= 4 && !STOP_WORDS.has(w)) {
      out.add(w);
    }
  }
  return out;
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export const related = query({
  args: { id: v.id("highlights") },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { highlights: [], notes: [] };

    const target = await ctx.db.get(id);
    if (
      !target ||
      target.userId !== userId ||
      target.archivedAt !== undefined
    ) {
      return { highlights: [], notes: [] };
    }

    const [rawHighlights, rawNotes] = await Promise.all([
      ctx.db
        .query("highlights")
        .withIndex("by_user_createdAt", (q) => q.eq("userId", userId))
        .order("desc")
        .collect(),
      ctx.db
        .query("notes")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    ]);
    const allHighlights = rawHighlights.filter(
      (h) => h.archivedAt === undefined,
    );
    const allNotes = rawNotes.filter((n) => n.archivedAt === undefined);

    const targetTags = new Set(target.tags.map((t) => t.toLowerCase()));
    const targetHost = safeHost(target.url);
    const targetKeywords = extractKeywords(
      `${target.title} ${target.text} ${target.note ?? ""}`,
    );

    const scoredHighlights = allHighlights
      .filter((h) => h._id !== target._id)
      .map((h) => {
        let score = 0;
        const reasons: string[] = [];

        const sharedTags = h.tags.filter((t) =>
          targetTags.has(t.toLowerCase()),
        );
        if (sharedTags.length > 0) {
          score += sharedTags.length * 4;
          reasons.push(`#${sharedTags[0]}`);
        }

        if (h.url === target.url) {
          score += 3;
          reasons.push("Same source");
        } else if (safeHost(h.url) === targetHost) {
          score += 1.5;
          reasons.push(targetHost);
        }

        if (target.collectionId && h.collectionId === target.collectionId) {
          score += 2;
          if (!reasons.includes("Same source")) reasons.push("Same collection");
        }

        const candKeywords = extractKeywords(
          `${h.title} ${h.text} ${h.note ?? ""}`,
        );
        let overlap = 0;
        for (const kw of targetKeywords) {
          if (candKeywords.has(kw)) overlap += 1;
        }
        if (overlap >= 2) {
          score += Math.min(overlap, 6) * 0.85;
          if (reasons.length === 0) reasons.push("Similar topic");
        }

        return {
          _id: h._id,
          title: h.title,
          text: h.text,
          url: h.url,
          color: h.color,
          collectionId: h.collectionId,
          createdAt: h.createdAt,
          score,
          reason: reasons[0] ?? "Related",
        };
      })
      .filter((item) => item.score >= 1.5)
      .sort((a, b) => b.score - a.score || b.createdAt - a.createdAt)
      .slice(0, 4);

    const scoredNotes = allNotes
      .filter((n) => (n.type ?? "note") === "note")
      .map((n) => {
        let score = 0;
        let reason = "Related note";
        if (target.collectionId && n.collectionId === target.collectionId) {
          score += 2.5;
          reason = "Same collection";
        }
        const noteKeywords = extractKeywords(
          `${n.title} ${n.preview ?? n.content}`,
        );
        let overlap = 0;
        for (const kw of targetKeywords) {
          if (noteKeywords.has(kw)) overlap += 1;
        }
        if (overlap >= 2) {
          score += Math.min(overlap, 5) * 0.9;
          if (reason === "Related note") reason = "Mentions topic";
        }
        return {
          _id: n._id,
          title: n.title,
          updatedAt: n.updatedAt,
          score,
          reason,
        };
      })
      .filter((item) => item.score >= 1.8)
      .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt)
      .slice(0, 3);

    return { highlights: scoredHighlights, notes: scoredNotes };
  },
});
