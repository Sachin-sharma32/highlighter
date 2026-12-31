import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { appError } from "./errors";
import { assertCanCreateHighlight, assertCanCreateNote } from "./plan";
import { noteContentToText, textToLexicalJson } from "./noteFormat";

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export const listHighlights = internalQuery({
  args: {
    userId: v.id("users"),
    search: v.optional(v.string()),
    collectionId: v.optional(v.id("collections")),
    tag: v.optional(v.string()),
    domain: v.optional(v.string()),
    onlyUncollected: v.optional(v.boolean()),
    hasNote: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    let rows = args.collectionId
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
          .collect();

    if (args.onlyUncollected) rows = rows.filter((h) => !h.collectionId);
    if (args.hasNote) rows = rows.filter((h) => Boolean(h.note?.trim()));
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
      sourceType: h.sourceType ?? "web",
      createdAt: h.createdAt,
    }));
  },
});

export const getHighlight = internalQuery({
  args: { userId: v.id("users"), id: v.id("highlights") },
  handler: async (ctx, { userId, id }) => {
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId) return null;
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
      sourceType: h.sourceType ?? "web",
      youtubeVideoId: h.youtubeVideoId,
      clipStart: h.clipStart,
      clipEnd: h.clipEnd,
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
    author: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await assertCanCreateHighlight(ctx, args.userId);
    if (args.collectionId) {
      const col = await ctx.db.get(args.collectionId);
      if (!col || col.userId !== args.userId) {
        throw appError("NOT_FOUND", "Collection not found.");
      }
    }
    const id = await ctx.db.insert("highlights", {
      userId: args.userId,
      url: args.url,
      title: args.title,
      text: args.text,
      color: args.color ?? "amber",
      note: args.note,
      tags: args.tags ?? [],
      collectionId: args.collectionId,
      author: args.author,
      sourceType: "web",
      createdAt: Date.now(),
    });
    return { id };
  },
});

export const updateHighlight = internalMutation({
  args: {
    userId: v.id("users"),
    id: v.id("highlights"),
    color: v.optional(v.string()),
    note: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    collectionId: v.optional(v.union(v.id("collections"), v.null())),
  },
  handler: async (ctx, { userId, id, collectionId, ...rest }) => {
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId) {
      throw appError("NOT_FOUND", "Highlight not found.");
    }
    const patch: Record<string, unknown> = { ...rest };
    if (collectionId === null) {
      patch.collectionId = undefined;
    } else if (collectionId !== undefined) {
      const col = await ctx.db.get(collectionId);
      if (!col || col.userId !== userId) {
        throw appError("NOT_FOUND", "Collection not found.");
      }
      patch.collectionId = collectionId;
    }
    await ctx.db.patch(id, patch);
    return { updated: true, id };
  },
});

export const deleteHighlight = internalMutation({
  args: { userId: v.id("users"), id: v.id("highlights") },
  handler: async (ctx, { userId, id }) => {
    const h = await ctx.db.get(id);
    if (!h || h.userId !== userId) {
      throw appError("NOT_FOUND", "Highlight not found.");
    }
    await ctx.db.delete(id);
    return { deleted: true, id };
  },
});

export const listNotes = internalQuery({
  args: {
    userId: v.id("users"),
    search: v.optional(v.string()),
    collectionId: v.optional(v.id("collections")),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, search, collectionId, limit }) => {
    const notes = collectionId
      ? await ctx.db
          .query("notes")
          .withIndex("by_user_collection", (q) =>
            q.eq("userId", userId).eq("collectionId", collectionId),
          )
          .collect()
      : await ctx.db
          .query("notes")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect();
    notes.sort((a, b) => b.updatedAt - a.updatedAt);

    let items = notes.map((n) => ({
      id: n._id,
      title: n.title,
      type: n.type ?? "note",
      collectionId: n.collectionId,
      starred: Boolean(n.starred),
      preview: noteContentToText(n.content, n.type).slice(0, 240),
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
    if (!n || n.userId !== userId) return null;
    return {
      id: n._id,
      title: n.title,
      type: n.type ?? "note",
      text: noteContentToText(n.content, n.type),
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
    collectionId: v.optional(v.id("collections")),
  },
  handler: async (ctx, { userId, title, text, collectionId }) => {
    await assertCanCreateNote(ctx, userId, "note");
    if (collectionId) {
      const col = await ctx.db.get(collectionId);
      if (!col || col.userId !== userId) {
        throw appError("NOT_FOUND", "Collection not found.");
      }
    }
    const now = Date.now();
    const id = await ctx.db.insert("notes", {
      userId,
      title: title.trim() || "Untitled note",
      content: textToLexicalJson(text ?? ""),
      type: "note",
      collectionId,
      createdAt: now,
      updatedAt: now,
    });
    return { id, title: title.trim() || "Untitled note" };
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
    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (title !== undefined) patch.title = title.trim() || "Untitled note";
    if (text !== undefined) {
      patch.content = textToLexicalJson(text);
    } else if (appendText !== undefined && n.type !== "whiteboard") {
      const existing = noteContentToText(n.content, n.type);
      const merged = existing ? `${existing}\n\n${appendText}` : appendText;
      patch.content = textToLexicalJson(merged);
    }
    if (starred !== undefined) patch.starred = starred;
    if (collectionId === null) {
      patch.collectionId = undefined;
    } else if (collectionId !== undefined) {
      const col = await ctx.db.get(collectionId);
      if (!col || col.userId !== userId) {
        throw appError("NOT_FOUND", "Collection not found.");
      }
      patch.collectionId = collectionId;
    }
    await ctx.db.patch(id, patch);
    return { updated: true, id };
  },
});

export const deleteNote = internalMutation({
  args: { userId: v.id("users"), id: v.id("notes") },
  handler: async (ctx, { userId, id }) => {
    const n = await ctx.db.get(id);
    if (!n || n.userId !== userId) {
      throw appError("NOT_FOUND", "Note not found.");
    }
    await ctx.db.delete(id);
    return { deleted: true, id };
  },
});

export const listCollections = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const cols = await ctx.db
      .query("collections")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("asc")
      .collect();
    return cols.map((c) => ({
      id: c._id,
      name: c.name,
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

export const deleteCollection = internalMutation({
  args: { userId: v.id("users"), id: v.id("collections") },
  handler: async (ctx, { userId, id }) => {
    const col = await ctx.db.get(id);
    if (!col || col.userId !== userId) {
      throw appError("NOT_FOUND", "Collection not found.");
    }
    const highlights = await ctx.db
      .query("highlights")
      .withIndex("by_user_collection", (q) =>
        q.eq("userId", userId).eq("collectionId", id),
      )
      .collect();
    for (const h of highlights) {
      await ctx.db.patch(h._id, { collectionId: undefined });
    }
    const notes = await ctx.db
      .query("notes")
      .withIndex("by_user_collection", (q) =>
        q.eq("userId", userId).eq("collectionId", id),
      )
      .collect();
    for (const n of notes) {
      await ctx.db.patch(n._id, { collectionId: undefined });
    }
    await ctx.db.delete(id);
    return { deleted: true, id };
  },
});

export const listTodos = internalQuery({
  args: {
    userId: v.id("users"),
    includeDone: v.optional(v.boolean()),
  },
  handler: async (ctx, { userId, includeDone }) => {
    const todos = await ctx.db
      .query("todos")
      .withIndex("by_user_order", (q) => q.eq("userId", userId))
      .order("asc")
      .collect();
    const filtered = includeDone ? todos : todos.filter((t) => !t.done);
    return filtered.map((t) => ({
      id: t._id,
      text: t.text,
      done: t.done,
      link: t.link,
      dueAt: t.dueAt,
      recurrence: t.recurrence,
      createdAt: t.createdAt,
    }));
  },
});

export const createTodo = internalMutation({
  args: {
    userId: v.id("users"),
    text: v.string(),
    link: v.optional(v.string()),
    dueAt: v.optional(v.number()),
  },
  handler: async (ctx, { userId, text, link, dueAt }) => {
    const first = await ctx.db
      .query("todos")
      .withIndex("by_user_order", (q) => q.eq("userId", userId))
      .order("asc")
      .first();
    const order = (first?.order ?? 0) - 1;
    const id = await ctx.db.insert("todos", {
      userId,
      text: text.trim(),
      done: false,
      link,
      dueAt,
      order,
      createdAt: Date.now(),
    });
    return { id, text: text.trim() };
  },
});

export const updateTodo = internalMutation({
  args: {
    userId: v.id("users"),
    id: v.id("todos"),
    text: v.optional(v.string()),
    done: v.optional(v.boolean()),
    dueAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, { userId, id, text, done, dueAt }) => {
    const todo = await ctx.db.get(id);
    if (!todo || todo.userId !== userId) {
      throw appError("NOT_FOUND", "Todo not found.");
    }
    const patch: Record<string, unknown> = {};
    if (text !== undefined) patch.text = text.trim();
    if (done !== undefined) {
      patch.done = done;
      patch.completedAt = done ? Date.now() : undefined;
    }
    if (dueAt !== undefined) {
      patch.dueAt = dueAt ?? undefined;
      if (dueAt !== todo.dueAt) patch.notifiedDueAt = undefined;
    }
    await ctx.db.patch(id, patch);
    return { updated: true, id };
  },
});

export const deleteTodo = internalMutation({
  args: { userId: v.id("users"), id: v.id("todos") },
  handler: async (ctx, { userId, id }) => {
    const todo = await ctx.db.get(id);
    if (!todo || todo.userId !== userId) {
      throw appError("NOT_FOUND", "Todo not found.");
    }
    await ctx.db.delete(id);
    return { deleted: true, id };
  },
});

export const searchLibrary = internalQuery({
  args: {
    userId: v.id("users"),
    query: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { userId, query, limit }) => {
    const q = query.trim().toLowerCase();
    const cap = Math.min(Math.max(limit ?? 15, 1), 50);

    const [highlights, notes, collections, todos] = await Promise.all([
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
        })),
      notes: notes
        .map((n) => ({
          id: n._id,
          title: n.title,
          type: n.type ?? "note",
          text: noteContentToText(n.content, n.type),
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
        .map((t) => ({ id: t._id, text: t.text, done: t.done })),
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
    const [allHighlights, allNotes, allCollections, allTodos] =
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

    const cap = Math.min(Math.max(limit ?? 40, 1), 150);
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
      },
      topDomains: Array.from(domainCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([domain, count]) => ({ domain, count })),
      topTags: Array.from(tagCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([name, count]) => ({ tag: name, count })),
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
