import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { appError } from "./errors";
import {
  adjustUsageCounter,
  assertCanCreateHighlight,
  assertCanCreateNote,
  getUserPlan,
  getUsageBreakdown,
} from "./plan";
import {
  computeNotePreview,
  readNoteContent,
  writeNoteContent,
} from "./noteBodyHelpers";
import {
  appendMarkdownToLexicalJson,
  noteContentToText,
  textToLexicalJson,
} from "./noteFormat";
import {
  assertOwnsCollections,
  assertSafeHttpUrl,
  assertValidClip,
  normalizeHighlightCollections,
  promoteRemainingCollectionIds,
} from "./validators";
import {
  applyShapesToWhiteboard,
  summarizeWhiteboard,
  type WhiteboardShapeInput,
} from "./whiteboardBuilder";

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function parseDueAt(
  dueAt?: number | null,
  dueAtIso?: string | null,
): number | null | undefined {
  if (dueAt === null || dueAtIso === null) return null;
  if (typeof dueAt === "number" && Number.isFinite(dueAt)) return dueAt;
  if (typeof dueAtIso === "string" && dueAtIso.trim()) {
    const parsed = Date.parse(dueAtIso.trim());
    if (!Number.isFinite(parsed)) {
      throw appError(
        "INVALID_INPUT",
        `Could not parse dueAtIso "${dueAtIso}". Use an ISO-8601 date/time string like "2026-12-31T18:00:00Z".`,
      );
    }
    return parsed;
  }
  return undefined;
}

function nextOccurrence(
  baseMs: number,
  recurrence: "daily" | "weekly" | "monthly",
): number {
  const d = new Date(baseMs);
  if (recurrence === "daily") d.setDate(d.getDate() + 1);
  else if (recurrence === "weekly") d.setDate(d.getDate() + 7);
  else d.setMonth(d.getMonth() + 1);
  return d.getTime();
}

/* ===========================
   HIGHLIGHTS & YOUTUBE CLIPS
   =========================== */

export const listHighlights = internalQuery({
  args: {
    userId: v.id("users"),
    search: v.optional(v.string()),
    collectionId: v.optional(v.id("collections")),
    tag: v.optional(v.string()),
    domain: v.optional(v.string()),
    color: v.optional(v.string()),
    sourceType: v.optional(v.union(v.literal("web"), v.literal("youtube"))),
    onlyUncollected: v.optional(v.boolean()),
    hasNote: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    let rows = (
      args.collectionId
        ? await ctx.db
            .query("highlights")
            .withIndex("by_user_collection", (q) =>
              q.eq("userId", args.userId).eq("collectionId", args.collectionId),
            )
            .order("desc")
            .collect()
        : await ctx.db
            .query("highlights")
            .withIndex("by_user_createdAt", (q) => q.eq("userId", args.userId))
            .order("desc")
            .collect()
    ).filter((h) => h.archivedAt === undefined);

    if (args.onlyUncollected) rows = rows.filter((h) => !h.collectionId);
    if (args.hasNote) rows = rows.filter((h) => Boolean(h.note?.trim()));
    if (args.color) {
      const c = args.color.toLowerCase();
      rows = rows.filter((h) => h.color.toLowerCase() === c);
    }
    if (args.sourceType) {
      rows = rows.filter((h) => (h.sourceType ?? "web") === args.sourceType);
    }
    if (args.tag) {
      const needle = args.tag.toLowerCase();
      rows = rows.filter((h) => h.tags.some((t) => t.toLowerCase() === needle));
    }
    if (args.domain) {
      const d = args.domain.toLowerCase();
      rows = rows.filter((h) => hostnameOf(h.url).toLowerCase().includes(d));
    }
    if (args.search?.trim()) {
      const q = args.search.trim().toLowerCase();
      rows = rows.filter(
        (h) =>
          h.text.toLowerCase().includes(q) ||
          h.title.toLowerCase().includes(q) ||
          (h.note?.toLowerCase().includes(q) ?? false) ||
          h.tags.some((t) => t.toLowerCase().includes(q)),
      );
    }

    const cap = Math.min(Math.max(args.limit ?? 50, 1), 200);
    return rows.slice(0, cap).map((h) => ({
      id: h._id,
      url: h.url,
      title: h.title,
      author: h.author,
      text: h.text,
      color: h.color,
      note: h.note,
      tags: h.tags,
      collectionId: h.collectionId,
      collectionIds: h.collectionIds,
      sourceType: h.sourceType ?? "web",
      youtubeVideoId: h.youtubeVideoId,
      clipStart: h.clipStart,
      clipEnd: h.clipEnd,
      youtubeChannelTitle: h.youtubeChannelTitle,
      createdAt: h.createdAt,
    }));
  },
});

export const getHighlight = internalQuery({
  args: { userId: v.id("users"), id: v.id("highlights") },
  handler: async (ctx, { userId, id }) => {
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt !== undefined) return null;
    return {
      id: h._id,
      url: h.url,
      title: h.title,
      author: h.author,
      text: h.text,
      color: h.color,
      note: h.note,
      tags: h.tags,
      collectionId: h.collectionId,
      collectionIds: h.collectionIds,
      sourceType: h.sourceType ?? "web",
      youtubeVideoId: h.youtubeVideoId,
      clipStart: h.clipStart,
      clipEnd: h.clipEnd,
      youtubeChannelTitle: h.youtubeChannelTitle,
      createdAt: h.createdAt,
    };
  },
});

export const createHighlight = internalMutation({
  args: {
    userId: v.id("users"),
    url: v.string(),
    title: v.string(),
    text: v.string(),
    color: v.optional(v.string()),
    note: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    collectionId: v.optional(v.id("collections")),
    collectionIds: v.optional(v.array(v.id("collections"))),
    author: v.optional(v.string()),
    sourceType: v.optional(v.union(v.literal("web"), v.literal("youtube"))),
    youtubeVideoId: v.optional(v.string()),
    clipStart: v.optional(v.number()),
    clipEnd: v.optional(v.number()),
    youtubeChannelTitle: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await assertCanCreateHighlight(ctx, args.userId);
    assertValidClip(args);
    const url = assertSafeHttpUrl(args.url, "Highlight URL");
    await assertOwnsCollections(
      ctx,
      args.userId,
      args.collectionId,
      args.collectionIds,
    );
    const cols = normalizeHighlightCollections(
      args.collectionId,
      args.collectionIds,
    );
    const id = await ctx.db.insert("highlights", {
      userId: args.userId,
      url,
      title: args.title,
      text: args.text,
      color: args.color ?? "amber",
      note: args.note,
      tags: args.tags ?? [],
      collectionId: cols.collectionId,
      collectionIds: cols.collectionIds,
      author: args.author,
      sourceType: args.sourceType ?? "web",
      youtubeVideoId: args.youtubeVideoId,
      clipStart: args.clipStart,
      clipEnd: args.clipEnd,
      youtubeChannelTitle: args.youtubeChannelTitle,
      createdAt: Date.now(),
    });
    await adjustUsageCounter(ctx, args.userId, { highlights: 1 });
    await ctx.scheduler.runAfter(0, internal.embeddings.embedHighlight, { id });
    return { id };
  },
});

export const updateHighlight = internalMutation({
  args: {
    userId: v.id("users"),
    id: v.id("highlights"),
    title: v.optional(v.string()),
    url: v.optional(v.string()),
    text: v.optional(v.string()),
    author: v.optional(v.string()),
    color: v.optional(v.string()),
    note: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    collectionId: v.optional(v.union(v.id("collections"), v.null())),
    collectionIds: v.optional(v.array(v.id("collections"))),
  },
  handler: async (
    ctx,
    { userId, id, collectionId, collectionIds, url, ...rest },
  ) => {
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId) {
      throw appError("NOT_FOUND", "Highlight not found.");
    }
    await assertOwnsCollections(ctx, userId, collectionId, collectionIds);
    const patch: Record<string, unknown> = { ...rest };
    if (url !== undefined) {
      patch.url = assertSafeHttpUrl(url, "Highlight URL");
    }
    if (collectionId !== undefined || collectionIds !== undefined) {
      const cols = normalizeHighlightCollections(collectionId, collectionIds);
      patch.collectionId = cols.collectionId;
      patch.collectionIds = cols.collectionIds;
    }
    await ctx.db.patch(id, patch);
    await ctx.scheduler.runAfter(0, internal.embeddings.embedHighlight, { id });
    return { updated: true, id };
  },
});

export const deleteHighlight = internalMutation({
  args: { userId: v.id("users"), id: v.id("highlights") },
  handler: async (ctx, { userId, id }) => {
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId || h.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "Highlight not found.");
    }
    await ctx.db.patch(id, { archivedAt: Date.now() });
    await adjustUsageCounter(ctx, userId, { highlights: -1 });
    await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
      userId,
      itemType: "highlight",
      itemId: id,
    });
    return { deleted: true, id };
  },
});

export const bulkUpdateHighlights = internalMutation({
  args: {
    userId: v.id("users"),
    ids: v.array(v.id("highlights")),
    color: v.optional(v.string()),
    addTags: v.optional(v.array(v.string())),
    removeTags: v.optional(v.array(v.string())),
    collectionId: v.optional(v.union(v.id("collections"), v.null())),
  },
  handler: async (
    ctx,
    { userId, ids, color, addTags, removeTags, collectionId },
  ) => {
    if (collectionId) {
      const col = await ctx.db.get(collectionId);
      if (!col || col.userId !== userId) {
        throw appError("NOT_FOUND", "Collection not found.");
      }
    }
    let updated = 0;
    for (const id of ids) {
      const h = await ctx.db.get(id);
      if (!h || h.userId !== userId) continue;
      const patch: Record<string, unknown> = {};
      if (color !== undefined) patch.color = color;
      if (collectionId === null) patch.collectionId = undefined;
      else if (collectionId !== undefined) patch.collectionId = collectionId;
      if (addTags?.length || removeTags?.length) {
        const removeSet = new Set(
          (removeTags ?? []).map((t) => t.toLowerCase()),
        );
        const tagSet = new Set(
          h.tags.filter((t) => !removeSet.has(t.toLowerCase())),
        );
        for (const t of addTags ?? []) {
          const clean = t.trim();
          if (clean) tagSet.add(clean);
        }
        patch.tags = Array.from(tagSet);
      }
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(id, patch);
        updated += 1;
      }
    }
    return { updated };
  },
});

export const bulkDeleteHighlights = internalMutation({
  args: {
    userId: v.id("users"),
    ids: v.array(v.id("highlights")),
  },
  handler: async (ctx, { userId, ids }) => {
    const now = Date.now();
    let deleted = 0;
    for (const id of ids) {
      const h = await ctx.db.get(id);
      if (!h || h.userId !== userId || h.archivedAt !== undefined) continue;
      await ctx.db.patch(id, { archivedAt: now });
      await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
        userId,
        itemType: "highlight",
        itemId: id,
      });
      deleted += 1;
    }
    if (deleted > 0) {
      await adjustUsageCounter(ctx, userId, { highlights: -deleted });
    }
    return { deleted };
  },
});

/* ===========================
   TAGS & DOMAINS
   =========================== */

export const listTags = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const rows = (
      await ctx.db
        .query("highlights")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((h) => h.archivedAt === undefined);
    const counts = new Map<string, number>();
    for (const h of rows) {
      for (const tag of h.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tag, count]) => ({ tag, count }));
  },
});

export const renameTag = internalMutation({
  args: {
    userId: v.id("users"),
    oldTag: v.string(),
    newTag: v.string(),
  },
  handler: async (ctx, { userId, oldTag, newTag }) => {
    const from = oldTag.trim().toLowerCase();
    const to = newTag.trim();
    if (!from || !to) {
      throw appError("INVALID_INPUT", "Both oldTag and newTag are required.");
    }
    const rows = await ctx.db
      .query("highlights")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    let updated = 0;
    for (const h of rows) {
      if (!h.tags.some((t) => t.toLowerCase() === from)) continue;
      const next = Array.from(
        new Set(h.tags.map((t) => (t.toLowerCase() === from ? to : t))),
      );
      await ctx.db.patch(h._id, { tags: next });
      updated += 1;
    }
    return { updated, oldTag, newTag: to };
  },
});

export const listDomains = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const rows = (
      await ctx.db
        .query("highlights")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).filter((h) => h.archivedAt === undefined);
    const counts = new Map<string, number>();
    for (const h of rows) {
      const d = hostnameOf(h.url);
      counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([domain, count]) => ({ domain, count }));
  },
});

/* ===========================
   NOTES & WHITEBOARDS
   =========================== */

export const listNotes = internalQuery({
  args: {
    userId: v.id("users"),
    search: v.optional(v.string()),
    collectionId: v.optional(v.id("collections")),
    type: v.optional(v.union(v.literal("note"), v.literal("whiteboard"))),
    starred: v.optional(v.boolean()),
    sort: v.optional(v.union(v.literal("created"), v.literal("updated"))),
    limit: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { userId, search, collectionId, type, starred, sort, limit },
  ) => {
    let notes = (
      collectionId
        ? await ctx.db
            .query("notes")
            .withIndex("by_user_collection", (q) =>
              q.eq("userId", userId).eq("collectionId", collectionId),
            )
            .collect()
        : await ctx.db
            .query("notes")
            .withIndex("by_user", (q) => q.eq("userId", userId))
            .collect()
    ).filter((n) => n.archivedAt === undefined);

    if (type) notes = notes.filter((n) => (n.type ?? "note") === type);
    if (starred !== undefined) {
      notes = notes.filter((n) => Boolean(n.starred) === starred);
    }

    const sortKey = sort === "created" ? "createdAt" : "updatedAt";
    notes.sort((a, b) => b[sortKey] - a[sortKey]);

    let items = notes.map((n) => ({
      id: n._id,
      title: n.title,
      type: n.type ?? "note",
      collectionId: n.collectionId,
      starred: Boolean(n.starred),
      preview:
        n.preview !== undefined
          ? n.preview
          : computeNotePreview(n.content, n.type),
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    }));

    if (search?.trim()) {
      const q = search.trim().toLowerCase();
      items = items.filter(
        (n) =>
          n.title.toLowerCase().includes(q) ||
          n.preview.toLowerCase().includes(q),
      );
    }

    const cap = Math.min(Math.max(limit ?? 50, 1), 200);
    return items.slice(0, cap);
  },
});

export const getNote = internalQuery({
  args: { userId: v.id("users"), id: v.id("notes") },
  handler: async (ctx, { userId, id }) => {
    const n = await ctx.db.get(id);
    if (!n || n.userId !== userId || n.archivedAt !== undefined) return null;
    const content = await readNoteContent(ctx, n);
    return {
      id: n._id,
      title: n.title,
      type: n.type ?? "note",
      text: noteContentToText(content, n.type),
      collectionId: n.collectionId,
      starred: Boolean(n.starred),
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    };
  },
});

export const createNote = internalMutation({
  args: {
    userId: v.id("users"),
    title: v.string(),
    text: v.optional(v.string()),
    type: v.optional(v.union(v.literal("note"), v.literal("whiteboard"))),
    starred: v.optional(v.boolean()),
    collectionId: v.optional(v.id("collections")),
  },
  handler: async (
    ctx,
    { userId, title, text, type, starred, collectionId },
  ) => {
    const noteType = type ?? "note";
    await assertCanCreateNote(ctx, userId, noteType);
    if (collectionId) {
      const col = await ctx.db.get(collectionId);
      if (!col || col.userId !== userId) {
        throw appError("NOT_FOUND", "Collection not found.");
      }
    }
    const now = Date.now();
    const fallbackTitle =
      noteType === "whiteboard" ? "Untitled whiteboard" : "Untitled note";
    const body = noteType === "whiteboard" ? "" : textToLexicalJson(text ?? "");
    const id = await ctx.db.insert("notes", {
      userId,
      title: title.trim() || fallbackTitle,
      content: "",
      preview: computeNotePreview(body, noteType),
      type: noteType,
      starred,
      collectionId,
      createdAt: now,
      updatedAt: now,
    });
    if (body) {
      await writeNoteContent(ctx, userId, id, body, now);
    }
    await adjustUsageCounter(
      ctx,
      userId,
      noteType === "whiteboard" ? { whiteboards: 1 } : { notes: 1 },
    );
    return { id, title: title.trim() || fallbackTitle, type: noteType };
  },
});

export const updateNote = internalMutation({
  args: {
    userId: v.id("users"),
    id: v.id("notes"),
    title: v.optional(v.string()),
    text: v.optional(v.string()),
    appendText: v.optional(v.string()),
    starred: v.optional(v.boolean()),
    collectionId: v.optional(v.union(v.id("collections"), v.null())),
  },
  handler: async (
    ctx,
    { userId, id, title, text, appendText, starred, collectionId },
  ) => {
    const n = await ctx.db.get(id);
    if (!n || n.userId !== userId) {
      throw appError("NOT_FOUND", "Note not found.");
    }
    const now = Date.now();
    const patch: Record<string, unknown> = { updatedAt: now };
    if (title !== undefined) {
      patch.title =
        title.trim() ||
        (n.type === "whiteboard" ? "Untitled whiteboard" : "Untitled note");
    }
    if (text !== undefined && n.type !== "whiteboard") {
      const nextBody = textToLexicalJson(text);
      await writeNoteContent(ctx, userId, id, nextBody, now);
      patch.content = "";
      patch.preview = computeNotePreview(nextBody, "note");
    } else if (appendText !== undefined && n.type !== "whiteboard") {
      // AST append preserves existing images, links, tables, headings, and formatting.
      const existingContent = await readNoteContent(ctx, n);
      const nextBody = appendMarkdownToLexicalJson(existingContent, appendText);
      await writeNoteContent(ctx, userId, id, nextBody, now);
      patch.content = "";
      patch.preview = computeNotePreview(nextBody, "note");
    }
    if (starred !== undefined) patch.starred = starred;
    if (collectionId === null) {
      patch.collectionId = undefined;
    } else if (collectionId !== undefined) {
      await assertOwnsCollections(ctx, userId, collectionId, undefined);
      patch.collectionId = collectionId;
    }
    await ctx.db.patch(id, patch);
    if ((n.type ?? "note") === "note") {
      await ctx.scheduler.runAfter(0, internal.embeddings.embedNote, { id });
    }
    return { updated: true, id };
  },
});

export const deleteNote = internalMutation({
  args: { userId: v.id("users"), id: v.id("notes") },
  handler: async (ctx, { userId, id }) => {
    const n = await ctx.db.get(id);
    if (!n || n.userId !== userId || n.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "Note not found.");
    }
    await ctx.db.patch(id, { archivedAt: Date.now() });
    await adjustUsageCounter(
      ctx,
      userId,
      n.type === "whiteboard" ? { whiteboards: -1 } : { notes: -1 },
    );
    await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
      userId,
      itemType: "note",
      itemId: id,
    });
    return { deleted: true, id };
  },
});

export const bulkDeleteNotes = internalMutation({
  args: {
    userId: v.id("users"),
    ids: v.array(v.id("notes")),
  },
  handler: async (ctx, { userId, ids }) => {
    const now = Date.now();
    let deleted = 0;
    let deletedNotes = 0;
    let deletedWhiteboards = 0;
    for (const id of ids) {
      const n = await ctx.db.get(id);
      if (!n || n.userId !== userId || n.archivedAt !== undefined) continue;
      await ctx.db.patch(id, { archivedAt: now });
      await ctx.scheduler.runAfter(0, internal.embeddingsDb.deleteEmbedding, {
        userId,
        itemType: "note",
        itemId: id,
      });
      if (n.type === "whiteboard") deletedWhiteboards += 1;
      else deletedNotes += 1;
      deleted += 1;
    }
    if (deletedNotes > 0 || deletedWhiteboards > 0) {
      await adjustUsageCounter(ctx, userId, {
        notes: -deletedNotes,
        whiteboards: -deletedWhiteboards,
      });
    }
    return { deleted };
  },
});

export const getWhiteboard = internalQuery({
  args: { userId: v.id("users"), id: v.id("notes") },
  handler: async (ctx, { userId, id }) => {
    const n = await ctx.db.get(id);
    if (!n || n.userId !== userId) return null;
    if (n.type !== "whiteboard") {
      throw appError("INVALID_INPUT", "That item is a note, not a whiteboard.");
    }
    const content = await readNoteContent(ctx, n);
    return {
      id: n._id,
      title: n.title,
      collectionId: n.collectionId,
      starred: Boolean(n.starred),
      updatedAt: n.updatedAt,
      ...summarizeWhiteboard(content),
    };
  },
});

export const drawOnWhiteboard = internalMutation({
  args: {
    userId: v.id("users"),
    id: v.id("notes"),
    shapes: v.any(),
    mode: v.optional(v.union(v.literal("append"), v.literal("replace"))),
    title: v.optional(v.string()),
  },
  handler: async (ctx, { userId, id, shapes, mode = "append", title }) => {
    const n = await ctx.db.get(id);
    if (!n || n.userId !== userId) {
      throw appError("NOT_FOUND", "Whiteboard not found.");
    }
    if (n.type !== "whiteboard") {
      throw appError("INVALID_INPUT", "That item is a note, not a whiteboard.");
    }
    if (!Array.isArray(shapes)) {
      throw appError(
        "INVALID_INPUT",
        "shapes must be an array of shape objects.",
      );
    }
    const now = Date.now();
    const existingContent = await readNoteContent(ctx, n);
    const { serialized, createdIds, totalElements } = applyShapesToWhiteboard(
      existingContent,
      shapes as WhiteboardShapeInput[],
      mode,
    );
    await writeNoteContent(ctx, userId, id, serialized, now);
    const patch: Record<string, unknown> = {
      content: "",
      preview: "",
      updatedAt: now,
    };
    if (title !== undefined) {
      patch.title = title.trim() || "Untitled whiteboard";
    }
    await ctx.db.patch(id, patch);
    return { updated: true, id, createdIds, totalElements };
  },
});

export const clearWhiteboard = internalMutation({
  args: { userId: v.id("users"), id: v.id("notes") },
  handler: async (ctx, { userId, id }) => {
    const n = await ctx.db.get(id);
    if (!n || n.userId !== userId) {
      throw appError("NOT_FOUND", "Whiteboard not found.");
    }
    if (n.type !== "whiteboard") {
      throw appError("INVALID_INPUT", "That item is a note, not a whiteboard.");
    }
    const now = Date.now();
    const emptyScene = JSON.stringify({
      engine: "excalidraw",
      elements: [],
      appState: { viewBackgroundColor: "transparent", gridSize: null },
    });
    await writeNoteContent(ctx, userId, id, emptyScene, now);
    await ctx.db.patch(id, {
      content: "",
      preview: "",
      updatedAt: now,
    });
    return { cleared: true, id };
  },
});

/* ===========================
   COLLECTIONS
   =========================== */

export const listCollections = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const [rawCols, rawHighlights, rawNotes] = await Promise.all([
      ctx.db
        .query("collections")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("asc")
        .collect(),
      ctx.db
        .query("highlights")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
      ctx.db
        .query("notes")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    ]);
    const cols = rawCols.filter((c) => c.archivedAt === undefined);
    const highlights = rawHighlights.filter((h) => h.archivedAt === undefined);
    const notes = rawNotes.filter((n) => n.archivedAt === undefined);
    return cols.map((c) => ({
      id: c._id,
      name: c.name,
      highlightsCount: highlights.filter((h) => h.collectionId === c._id)
        .length,
      notesCount: notes.filter((n) => n.collectionId === c._id).length,
      createdAt: c.createdAt,
    }));
  },
});

export const createCollection = internalMutation({
  args: { userId: v.id("users"), name: v.string() },
  handler: async (ctx, { userId, name }) => {
    const clean = name.trim();
    if (!clean) throw appError("INVALID_INPUT", "Collection name is required.");
    const id = await ctx.db.insert("collections", {
      userId,
      name: clean,
      createdAt: Date.now(),
    });
    return { id, name: clean };
  },
});

export const renameCollection = internalMutation({
  args: {
    userId: v.id("users"),
    id: v.id("collections"),
    name: v.string(),
  },
  handler: async (ctx, { userId, id, name }) => {
    const col = await ctx.db.get(id);
    if (!col || col.userId !== userId) {
      throw appError("NOT_FOUND", "Collection not found.");
    }
    const clean = name.trim();
    if (!clean) throw appError("INVALID_INPUT", "Collection name is required.");
    await ctx.db.patch(id, { name: clean });
    return { updated: true, id, name: clean };
  },
});

export const deleteCollection = internalMutation({
  args: { userId: v.id("users"), id: v.id("collections") },
  handler: async (ctx, { userId, id }) => {
    const col = await ctx.db.get(id);
    if (!col || col.userId !== userId || col.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "Collection not found.");
    }
    const allHighlights = await ctx.db
      .query("highlights")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const archivedHighlightIds = [];
    for (const h of allHighlights) {
      const next = promoteRemainingCollectionIds(
        h.collectionId,
        h.collectionIds,
        id,
      );
      if (next.changed) {
        if (h.archivedAt === undefined) archivedHighlightIds.push(h._id);
        await ctx.db.patch(h._id, {
          collectionId: next.collectionId,
          collectionIds: next.collectionIds,
        });
      }
    }
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_user_collection", (q) =>
        q.eq("userId", userId).eq("collectionId", id),
      )
      .collect();
    const archivedNoteIds = [];
    for (const n of notes) {
      if (n.archivedAt === undefined) archivedNoteIds.push(n._id);
      await ctx.db.patch(n._id, { collectionId: undefined });
    }
    await ctx.db.patch(id, {
      archivedAt: Date.now(),
      archivedHighlightIds:
        archivedHighlightIds.length > 0
          ? archivedHighlightIds.slice(0, 1000)
          : undefined,
      archivedNoteIds:
        archivedNoteIds.length > 0 ? archivedNoteIds.slice(0, 1000) : undefined,
    });
    return { deleted: true, id };
  },
});

/* ===========================
   TO-DO LIST (FULL CRUD + RECURRENCE + REORDER)
   =========================== */

export const listTodos = internalQuery({
  args: {
    userId: v.id("users"),
    includeDone: v.optional(v.boolean()),
    status: v.optional(
      v.union(
        v.literal("open"),
        v.literal("completed"),
        v.literal("overdue"),
        v.literal("all"),
      ),
    ),
  },
  handler: async (ctx, { userId, includeDone, status }) => {
    const todos = (
      await ctx.db
        .query("todos")
        .withIndex("by_user_order", (q) => q.eq("userId", userId))
        .order("asc")
        .collect()
    ).filter((t) => t.archivedAt === undefined);
    const now = Date.now();
    const mode = status ?? (includeDone ? "all" : "open");
    const filtered = todos.filter((t) => {
      if (mode === "all") return true;
      if (mode === "completed") return t.done;
      if (mode === "overdue") {
        return !t.done && typeof t.dueAt === "number" && t.dueAt < now;
      }
      return !t.done;
    });
    return filtered.map((t) => ({
      id: t._id,
      text: t.text,
      done: t.done,
      link: t.link,
      linkTitle: t.linkTitle,
      dueAt: t.dueAt,
      dueAtIso: t.dueAt ? new Date(t.dueAt).toISOString() : undefined,
      isOverdue: !t.done && typeof t.dueAt === "number" && t.dueAt < now,
      recurrence: t.recurrence,
      completedAt: t.completedAt,
      order: t.order,
      createdAt: t.createdAt,
    }));
  },
});

export const createTodo = internalMutation({
  args: {
    userId: v.id("users"),
    text: v.string(),
    link: v.optional(v.string()),
    linkTitle: v.optional(v.string()),
    dueAt: v.optional(v.number()),
    dueAtIso: v.optional(v.string()),
    recurrence: v.optional(
      v.union(v.literal("daily"), v.literal("weekly"), v.literal("monthly")),
    ),
  },
  handler: async (
    ctx,
    { userId, text, link, linkTitle, dueAt, dueAtIso, recurrence },
  ) => {
    const cleanText = text.trim();
    if (!cleanText) {
      throw appError("INVALID_INPUT", "To-do text cannot be empty.");
    }
    const resolvedDue = parseDueAt(dueAt, dueAtIso);
    const first = await ctx.db
      .query("todos")
      .withIndex("by_user_order", (q) => q.eq("userId", userId))
      .order("asc")
      .first();
    const order = (first?.order ?? 0) - 1;
    const id = await ctx.db.insert("todos", {
      userId,
      text: cleanText,
      done: false,
      link: link?.trim() || undefined,
      linkTitle: linkTitle?.trim() || undefined,
      dueAt: typeof resolvedDue === "number" ? resolvedDue : undefined,
      recurrence,
      order,
      createdAt: Date.now(),
    });
    return {
      id,
      text: cleanText,
      dueAt: typeof resolvedDue === "number" ? resolvedDue : undefined,
      dueAtIso:
        typeof resolvedDue === "number"
          ? new Date(resolvedDue).toISOString()
          : undefined,
      recurrence,
    };
  },
});

export const updateTodo = internalMutation({
  args: {
    userId: v.id("users"),
    id: v.id("todos"),
    text: v.optional(v.string()),
    done: v.optional(v.boolean()),
    link: v.optional(v.union(v.string(), v.null())),
    linkTitle: v.optional(v.union(v.string(), v.null())),
    dueAt: v.optional(v.union(v.number(), v.null())),
    dueAtIso: v.optional(v.union(v.string(), v.null())),
    recurrence: v.optional(
      v.union(
        v.literal("daily"),
        v.literal("weekly"),
        v.literal("monthly"),
        v.null(),
      ),
    ),
  },
  handler: async (
    ctx,
    { userId, id, text, done, link, linkTitle, dueAt, dueAtIso, recurrence },
  ) => {
    const todo = await ctx.db.get(id);
    if (!todo || todo.userId !== userId) {
      throw appError("NOT_FOUND", "Todo not found.");
    }
    const patch: Record<string, unknown> = {};
    if (text !== undefined) patch.text = text.trim();
    if (link === null) patch.link = undefined;
    else if (link !== undefined) patch.link = link.trim() || undefined;
    if (linkTitle === null) patch.linkTitle = undefined;
    else if (linkTitle !== undefined)
      patch.linkTitle = linkTitle.trim() || undefined;
    if (recurrence === null) patch.recurrence = undefined;
    else if (recurrence !== undefined) patch.recurrence = recurrence;

    const resolvedDue = parseDueAt(dueAt, dueAtIso);
    if (resolvedDue !== undefined) {
      patch.dueAt = resolvedDue === null ? undefined : resolvedDue;
      if (resolvedDue !== todo.dueAt) patch.notifiedDueAt = undefined;
    }

    let nextRecurringTodoId: Id<"todos"> | undefined;
    if (done !== undefined) {
      patch.done = done;
      patch.completedAt = done ? Date.now() : undefined;

      // Spawn the next recurring occurrence when marking an active recurring task done
      const activeRecurrence =
        recurrence === null ? undefined : (recurrence ?? todo.recurrence);
      if (done && !todo.done && activeRecurrence) {
        const base =
          (resolvedDue && typeof resolvedDue === "number"
            ? resolvedDue
            : todo.dueAt) ?? Date.now();
        const first = await ctx.db
          .query("todos")
          .withIndex("by_user_order", (q) => q.eq("userId", userId))
          .order("asc")
          .first();
        nextRecurringTodoId = await ctx.db.insert("todos", {
          userId,
          text: text !== undefined ? text.trim() : todo.text,
          done: false,
          link:
            link === null
              ? undefined
              : link !== undefined
                ? link.trim() || undefined
                : todo.link,
          linkTitle:
            linkTitle === null
              ? undefined
              : linkTitle !== undefined
                ? linkTitle.trim() || undefined
                : todo.linkTitle,
          dueAt: nextOccurrence(base, activeRecurrence),
          recurrence: activeRecurrence,
          order: (first?.order ?? 0) - 1,
          createdAt: Date.now(),
        });
      }
    }

    await ctx.db.patch(id, patch);
    return { updated: true, id, nextRecurringTodoId };
  },
});

export const deleteTodo = internalMutation({
  args: { userId: v.id("users"), id: v.id("todos") },
  handler: async (ctx, { userId, id }) => {
    const todo = await ctx.db.get(id);
    if (!todo || todo.userId !== userId || todo.archivedAt !== undefined) {
      throw appError("NOT_FOUND", "Todo not found.");
    }
    await ctx.db.patch(id, { archivedAt: Date.now() });
    return { deleted: true, id };
  },
});

export const clearCompletedTodos = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const todos = await ctx.db
      .query("todos")
      .withIndex("by_user_order", (q) => q.eq("userId", userId))
      .collect();
    const now = Date.now();
    let deleted = 0;
    for (const t of todos) {
      if (t.done && t.archivedAt === undefined) {
        await ctx.db.patch(t._id, { archivedAt: now });
        deleted += 1;
      }
    }
    return { deleted };
  },
});

export const reorderTodos = internalMutation({
  args: {
    userId: v.id("users"),
    orderedIds: v.array(v.id("todos")),
  },
  handler: async (ctx, { userId, orderedIds }) => {
    let updated = 0;
    for (let i = 0; i < orderedIds.length; i++) {
      const todo = await ctx.db.get(orderedIds[i]);
      if (!todo || todo.userId !== userId) continue;
      await ctx.db.patch(todo._id, { order: i });
      updated += 1;
    }
    return { updated };
  },
});

/* ===========================
   SETTINGS, PLAN & EXPORT
   =========================== */

export const getSettings = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const [settings, user, plan, usage] = await Promise.all([
      ctx.db
        .query("settings")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first(),
      ctx.db.get(userId),
      getUserPlan(ctx, userId),
      getUsageBreakdown(ctx, userId),
    ]);
    return {
      account: user
        ? { email: user.email, name: user.name }
        : { email: undefined, name: undefined },
      plan,
      usage,
      highlightColors: settings?.highlightColors ?? null,
      todoNotificationsEnabled: settings?.todoNotificationsEnabled ?? true,
      aiProvider: settings?.aiProvider ?? "gemini",
      configuredProviders: {
        openrouter: Boolean(settings?.openrouterApiKey),
        groq: Boolean(settings?.groqApiKey),
        gemini: Boolean(settings?.geminiApiKey),
        openai: Boolean(settings?.openaiApiKey),
        anthropic: Boolean(settings?.anthropicApiKey),
        custom: Boolean(settings?.customAiBaseUrl && settings?.customAiModel),
      },
    };
  },
});

export const updateSettings = internalMutation({
  args: {
    userId: v.id("users"),
    todoNotificationsEnabled: v.optional(v.boolean()),
    highlightColors: v.optional(v.any()),
  },
  handler: async (
    ctx,
    { userId, todoNotificationsEnabled, highlightColors },
  ) => {
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    const patch: Record<string, unknown> = {};
    if (todoNotificationsEnabled !== undefined) {
      patch.todoNotificationsEnabled = todoNotificationsEnabled;
    }
    if (highlightColors !== undefined) {
      patch.highlightColors = highlightColors;
    }
    if (settings) {
      await ctx.db.patch(settings._id, patch);
    } else {
      await ctx.db.insert("settings", {
        userId,
        highlightColors: highlightColors ?? null,
        ...patch,
      });
    }
    return { updated: true };
  },
});

export const getUsageAndPlan = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const [plan, usage] = await Promise.all([
      getUserPlan(ctx, userId),
      getUsageBreakdown(ctx, userId),
    ]);
    return { plan, usage };
  },
});

export const exportLibrary = internalQuery({
  args: {
    userId: v.id("users"),
    format: v.optional(v.union(v.literal("json"), v.literal("markdown"))),
    include: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { userId, format = "json", include }) => {
    const want = new Set(
      (include?.length
        ? include
        : ["highlights", "notes", "collections", "todos"]
      ).map((s) => s.toLowerCase()),
    );
    const [rawHighlights, rawNotes, rawCollections, rawTodos] =
      await Promise.all([
        want.has("highlights")
          ? ctx.db
              .query("highlights")
              .withIndex("by_user_createdAt", (q) => q.eq("userId", userId))
              .order("desc")
              .collect()
          : [],
        want.has("notes")
          ? ctx.db
              .query("notes")
              .withIndex("by_user", (q) => q.eq("userId", userId))
              .collect()
          : [],
        want.has("collections")
          ? ctx.db
              .query("collections")
              .withIndex("by_user", (q) => q.eq("userId", userId))
              .collect()
          : [],
        want.has("todos")
          ? ctx.db
              .query("todos")
              .withIndex("by_user_order", (q) => q.eq("userId", userId))
              .order("asc")
              .collect()
          : [],
      ]);
    const highlights = rawHighlights.filter((h) => h.archivedAt === undefined);
    const notes = rawNotes.filter((n) => n.archivedAt === undefined);
    const collections = rawCollections.filter(
      (c) => c.archivedAt === undefined,
    );
    const todos = rawTodos.filter((t) => t.archivedAt === undefined);

    const notesWithBodies = want.has("notes")
      ? await Promise.all(
          notes.map(async (n) => ({
            ...n,
            fullContent: await readNoteContent(ctx, n),
          })),
        )
      : [];

    if (format === "markdown") {
      const sections: string[] = [];
      if (want.has("notes")) {
        sections.push(
          `# Notes (${notesWithBodies.length})\n\n` +
            notesWithBodies
              .map(
                (n) =>
                  `## ${n.title}${n.starred ? " ★" : ""}\n${noteContentToText(n.fullContent, n.type)}`,
              )
              .join("\n\n"),
        );
      }
      if (want.has("highlights")) {
        sections.push(
          `# Highlights (${highlights.length})\n\n` +
            highlights
              .map(
                (h) =>
                  `- > ${h.text}\n  Source: [${h.title}](${h.url})${h.note ? `\n  Note: ${h.note}` : ""}${h.tags.length ? `\n  Tags: ${h.tags.join(", ")}` : ""}`,
              )
              .join("\n\n"),
        );
      }
      if (want.has("todos")) {
        sections.push(
          `# To-dos (${todos.length})\n\n` +
            todos
              .map(
                (t) =>
                  `- [${t.done ? "x" : " "}] ${t.text}${t.dueAt ? ` (due ${new Date(t.dueAt).toISOString()})` : ""}${t.recurrence ? ` [repeats ${t.recurrence}]` : ""}${t.link ? ` — ${t.link}` : ""}`,
              )
              .join("\n"),
        );
      }
      if (want.has("collections")) {
        sections.push(
          `# Collections (${collections.length})\n\n` +
            collections.map((c) => `- ${c.name}`).join("\n"),
        );
      }
      return { format: "markdown", content: sections.join("\n\n---\n\n") };
    }

    return {
      format: "json",
      exportedAt: new Date().toISOString(),
      collections: collections.map((c) => ({ id: c._id, name: c.name })),
      highlights: highlights.map((h) => ({
        id: h._id,
        title: h.title,
        url: h.url,
        text: h.text,
        note: h.note,
        color: h.color,
        tags: h.tags,
        collectionId: h.collectionId,
        sourceType: h.sourceType ?? "web",
        createdAt: h.createdAt,
      })),
      notes: notesWithBodies.map((n) => ({
        id: n._id,
        title: n.title,
        type: n.type ?? "note",
        starred: Boolean(n.starred),
        collectionId: n.collectionId,
        text: noteContentToText(n.fullContent, n.type),
        updatedAt: n.updatedAt,
      })),
      todos: todos.map((t) => ({
        id: t._id,
        text: t.text,
        done: t.done,
        link: t.link,
        linkTitle: t.linkTitle,
        dueAt: t.dueAt,
        dueAtIso: t.dueAt ? new Date(t.dueAt).toISOString() : undefined,
        recurrence: t.recurrence,
      })),
    };
  },
});

/* ===========================
   SEARCH & SUMMARY
   =========================== */

export const searchLibrary = internalQuery({
  args: {
    userId: v.id("users"),
    query: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, query, limit }) => {
    const q = query.trim().toLowerCase();
    const cap = Math.min(Math.max(limit ?? 15, 1), 50);

    const [rawHighlights, rawNotes, rawCollections, rawTodos] =
      await Promise.all([
        ctx.db
          .query("highlights")
          .withIndex("by_user_createdAt", (b) => b.eq("userId", userId))
          .order("desc")
          .collect(),
        ctx.db
          .query("notes")
          .withIndex("by_user", (b) => b.eq("userId", userId))
          .collect(),
        ctx.db
          .query("collections")
          .withIndex("by_user", (b) => b.eq("userId", userId))
          .collect(),
        ctx.db
          .query("todos")
          .withIndex("by_user_order", (b) => b.eq("userId", userId))
          .collect(),
      ]);
    const highlights = rawHighlights.filter((h) => h.archivedAt === undefined);
    const notes = rawNotes.filter((n) => n.archivedAt === undefined);
    const collections = rawCollections.filter(
      (c) => c.archivedAt === undefined,
    );
    const todos = rawTodos.filter((t) => t.archivedAt === undefined);

    return {
      highlights: highlights
        .filter(
          (h) =>
            h.text.toLowerCase().includes(q) ||
            h.title.toLowerCase().includes(q) ||
            (h.note?.toLowerCase().includes(q) ?? false) ||
            h.tags.some((t) => t.toLowerCase().includes(q)),
        )
        .slice(0, cap)
        .map((h) => ({
          id: h._id,
          title: h.title,
          url: h.url,
          text: h.text,
          note: h.note,
          tags: h.tags,
          collectionId: h.collectionId,
        })),
      notes: notes
        .map((n) => ({
          id: n._id,
          title: n.title,
          type: n.type ?? "note",
          starred: Boolean(n.starred),
          collectionId: n.collectionId,
          text:
            n.preview !== undefined
              ? n.preview
              : computeNotePreview(n.content, n.type),
        }))
        .filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.text.toLowerCase().includes(q),
        )
        .slice(0, cap),
      collections: collections
        .filter((c) => c.name.toLowerCase().includes(q))
        .map((c) => ({ id: c._id, name: c.name })),
      todos: todos
        .filter((t) => t.text.toLowerCase().includes(q))
        .slice(0, cap)
        .map((t) => ({
          id: t._id,
          text: t.text,
          done: t.done,
          dueAtIso: t.dueAt ? new Date(t.dueAt).toISOString() : undefined,
          recurrence: t.recurrence,
        })),
    };
  },
});

export const getLibrarySummary = internalQuery({
  args: {
    userId: v.id("users"),
    collectionId: v.optional(v.id("collections")),
    tag: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, collectionId, tag, limit }) => {
    const [rawHighlights, rawNotes, rawCollections, rawTodos] =
      await Promise.all([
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
          .query("collections")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect(),
        ctx.db
          .query("todos")
          .withIndex("by_user_order", (q) => q.eq("userId", userId))
          .collect(),
      ]);
    const allHighlights = rawHighlights.filter(
      (h) => h.archivedAt === undefined,
    );
    const allNotes = rawNotes.filter((n) => n.archivedAt === undefined);
    const allCollections = rawCollections.filter(
      (c) => c.archivedAt === undefined,
    );
    const allTodos = rawTodos.filter((t) => t.archivedAt === undefined);

    const domainCounts = new Map<string, number>();
    const tagCounts = new Map<string, number>();
    for (const h of allHighlights) {
      const d = hostnameOf(h.url);
      domainCounts.set(d, (domainCounts.get(d) ?? 0) + 1);
      for (const t of h.tags) {
        tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
      }
    }

    let sampleHighlights = allHighlights;
    if (collectionId) {
      sampleHighlights = sampleHighlights.filter(
        (h) => h.collectionId === collectionId,
      );
    }
    if (tag) {
      const needle = tag.toLowerCase();
      sampleHighlights = sampleHighlights.filter((h) =>
        h.tags.some((t) => t.toLowerCase() === needle),
      );
    }

    const now = Date.now();
    const cap = Math.min(Math.max(limit ?? 40, 1), 150);
    const recentNotes = [...allNotes]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 10)
      .map((n) => ({
        id: n._id,
        title: n.title,
        type: n.type ?? "note",
        starred: Boolean(n.starred),
        updatedAt: n.updatedAt,
      }));

    return {
      stats: {
        highlightsTotal: allHighlights.length,
        inboxCount: allHighlights.filter((h) => !h.collectionId).length,
        notesCount: allNotes.filter((n) => (n.type ?? "note") === "note")
          .length,
        whiteboardsCount: allNotes.filter((n) => n.type === "whiteboard")
          .length,
        collectionsCount: allCollections.length,
        openTodosCount: allTodos.filter((t) => !t.done).length,
        overdueTodosCount: allTodos.filter(
          (t) => !t.done && typeof t.dueAt === "number" && t.dueAt < now,
        ).length,
        completedTodosCount: allTodos.filter((t) => t.done).length,
      },
      topDomains: Array.from(domainCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([domain, count]) => ({ domain, count })),
      topTags: Array.from(tagCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([name, count]) => ({ tag: name, count })),
      recentNotes,
      highlights: sampleHighlights.slice(0, cap).map((h) => ({
        id: h._id,
        title: h.title,
        url: h.url,
        text: h.text,
        note: h.note,
        tags: h.tags,
      })),
    };
  },
});

export type McpUserId = Id<"users">;
